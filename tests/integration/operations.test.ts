// Fase 2 — operações sobre PostgreSQL real: concorrência, idempotência, transições, canal de devolução.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importKitsCsv } from "../../app/lib/kit-import.server";
import { dispatchPendingEmails, type Mailer } from "../../app/lib/notify.server";
import { OpError } from "../../app/lib/op-error";
import {
  assignReservationPartner, cancelReservation, confirmHandover, createReservation, inspectKit, receiveReturn, startValidation,
  repairKit, type OpActor, type PartnerActor,
} from "../../app/lib/ops.server";
import { testDb, uniqueShop } from "../helpers/db";

const db = testDb();
const SHOP = uniqueShop("ops");
const MODEL = "Balance Assistant Pro";
let shopId = "";
let rol = "";
let dct = "";
let spz = "";
let admin: OpActor;
const partnerActor = (partnerId: string): PartnerActor => ({
  shopId, partnerId, actorType: "PARTNER_USER", actorRef: `partner_user:${partnerId}`, correlationId: "t",
});

const CSV = `id_visivel,url_qr,pais_cliente,num_serie,lote,fecho,roda,molas,ficheiro
PT-ROL-00001,https://www.rolevo.eu/kit/PT-ROL-00001,PT-ROL,00001,001,A,A,A,PT-ROL-00001.png
PT-ROL-00003,https://www.rolevo.eu/kit/PT-ROL-00003,PT-ROL,00003,001,A,A,A,PT-ROL-00003.png
PT-DCT-00004,https://www.rolevo.eu/kit/PT-DCT-00004,PT-DCT,00004,001,A,A,A,PT-DCT-00004.png
PT-SPZ-00005,https://www.rolevo.eu/kit/PT-SPZ-00005,PT-SPZ,00005,002,A,B,C,PT-SPZ-00005.png
PT-DCT-00008,https://www.rolevo.eu/kit/PT-DCT-00008,PT-DCT,00008,002,A,B,C,PT-DCT-00008.png
ES-SPZ-00006,https://www.rolevo.eu/kit/ES-SPZ-00006,ES-SPZ,00006,002,A,B,C,ES-SPZ-00006.png
PT-DCT-00009,https://www.rolevo.eu/kit/PT-DCT-00009,PT-XXX,00009,002,A,B,C,x.png
`;

async function kit(serial: string) {
  return db.kit.findUniqueOrThrow({ where: { shopId_serial: { shopId, serial } } });
}
async function newReservation(partnerCode: string | null, key = randomUUID()) {
  const { reservation } = await createReservation(db, admin, {
    idempotencyKey: `t:${key}`, orderName: "#1001", kitModel: MODEL, partnerCode, source: "MANUAL",
  });
  return reservation;
}

beforeAll(async () => {
  const shop = await db.shop.create({ data: { domain: SHOP } });
  shopId = shop.id;
  admin = { shopId, actorType: "ADMIN", actorRef: "staff:1", correlationId: "t" };
  const mk = (code: string, email: string | null, own = false) =>
    db.partner.create({
      data: { shopId, code, publicName: code, addressLine1: "x", postalCode: "0000-000", city: "x", countryCode: code.slice(0, 2), contactEmail: email, operatedByRolevo: own },
    });
  rol = (await mk("PT-ROL", "stock@rolevo.test", true)).id;
  dct = (await mk("PT-DCT", "dct@parceiro.test")).id;
  spz = (await mk("PT-SPZ", null)).id;
});
afterAll(() => db.$disconnect());

describe("importação de kits (formato indice-url.csv)", () => {
  it("cria kits no parceiro do prefixo e rejeita linhas inválidas sem adivinhar", async () => {
    const r = await importKitsCsv(db, { shopId, actorRef: "staff:1", correlationId: "t" }, CSV, MODEL);
    expect(r.created).toBe(5);
    expect(r.errors).toBe(2); // ES-SPZ não existe no BO; PT-XXX não coincide com o id
    const k = await kit("PT-DCT-00004");
    expect(k).toMatchObject({ partnerId: dct, serialNumber: 4, status: "AVAILABLE", batch: "001", isTest: false });
    expect(k.componentRevisions).toEqual({ fecho: "A", roda: "A", molas: "A" });
  });
  it("é idempotente: reimportar não altera nem duplica", async () => {
    const before = await db.stockMovement.count({ where: { shopId } });
    const r = await importKitsCsv(db, { shopId, actorRef: "staff:1", correlationId: "t" }, CSV, MODEL);
    expect(r.created).toBe(0);
    expect(r.existing).toBe(5);
    expect(await db.stockMovement.count({ where: { shopId } })).toBe(before);
  });
  it("a BD rejeita série real fora do formato ou com número incoerente", async () => {
    await expect(db.kit.create({ data: { shopId, model: MODEL, serial: "PT-ROL-1", serialNumber: 1 } })).rejects.toThrow();
    await expect(db.kit.create({ data: { shopId, model: MODEL, serial: "PT-ROL-00010", serialNumber: 11 } })).rejects.toThrow();
    await expect(db.kit.create({ data: { shopId, model: MODEL, serial: "PT-DCT-00001", serialNumber: 1 } })).rejects.toThrow(); // número já usado
  });
});

describe("pedidos de entrega", () => {
  it("pedido com parceiro válido cativa um kit e notifica (portal + email)", async () => {
    const r = await newReservation("PT-DCT");
    expect(r.status).toBe("READY_FOR_HANDOVER");
    const b = await db.reservationKit.findUniqueOrThrow({ where: { activeReservationId: r.id } });
    expect((await db.kit.findUniqueOrThrow({ where: { id: b.kitId } })).status).toBe("RESERVED");
    const n = await db.notification.findMany({ where: { reservationId: r.id } });
    expect(n.map((x) => `${x.channel}:${x.status}`).sort()).toEqual(["EMAIL:PENDING", "PORTAL:SENT"]);
    await cancelReservation(db, admin, { reservationId: r.id, reason: "limpeza do teste" });
    expect((await db.kit.findUniqueOrThrow({ where: { id: b.kitId } })).status).toBe("AVAILABLE");
  });

  it("sem parceiro, parceiro desconhecido ou sem stock => exceção (nunca atribuição aleatória)", async () => {
    expect((await newReservation(null)).status).toBe("PENDING_ASSIGNMENT");
    const unknown = await newReservation("PT-ZZZ");
    expect(unknown).toMatchObject({ status: "PENDING_ASSIGNMENT", partnerId: null });
    expect(unknown.exceptionReason).toContain("PT-ZZZ");
  });

  it("idempotente pela chave (webhook duplicado): um só pedido, um só movimento", async () => {
    const key = randomUUID();
    const a = await newReservation("PT-ROL", key);
    const b = await newReservation("PT-ROL", key);
    expect(b.id).toBe(a.id);
    expect(await db.stockMovement.count({ where: { reservationId: a.id } })).toBe(1);
    await cancelReservation(db, admin, { reservationId: a.id, reason: "limpeza do teste" });
  });

  it("CONCORRÊNCIA: o mesmo webhook entregue 4 vezes em simultâneo => um só pedido", async () => {
    const key = randomUUID();
    const all = await Promise.all(Array.from({ length: 4 }, () => newReservation("PT-ROL", key)));
    expect(new Set(all.map((r) => r.id)).size).toBe(1);
    expect(await db.reservation.count({ where: { shopId, idempotencyKey: `t:${key}` } })).toBe(1);
    await cancelReservation(db, admin, { reservationId: all[0].id, reason: "limpeza do teste" });
  });

  it("CONCORRÊNCIA: 5 pedidos em paralelo para 1 kit disponível => só 1 cativa", async () => {
    // PT-SPZ tem 1 kit
    const results = await Promise.all(Array.from({ length: 5 }, () => newReservation("PT-SPZ")));
    const ready = results.filter((r) => r.status === "READY_FOR_HANDOVER");
    expect(ready).toHaveLength(1);
    expect(results.filter((r) => r.status === "PENDING_ASSIGNMENT")).toHaveLength(4);
    expect(await db.reservationKit.count({ where: { kitId: (await kit("PT-SPZ-00005")).id, active: true } })).toBe(1);
    for (const r of results) await cancelReservation(db, admin, { reservationId: r.id, reason: "limpeza do teste" });
  });

  it("a BD impede duas ligações ativas ao mesmo kit, mesmo contornando o código", async () => {
    const k = await kit("PT-ROL-00001");
    const r1 = await db.reservation.create({ data: { shopId, status: "PENDING_ASSIGNMENT", source: "MANUAL", idempotencyKey: randomUUID(), orderName: "#x", kitModel: MODEL, createdBy: "t" } });
    const r2 = await db.reservation.create({ data: { shopId, status: "PENDING_ASSIGNMENT", source: "MANUAL", idempotencyKey: randomUUID(), orderName: "#y", kitModel: MODEL, createdBy: "t" } });
    await db.reservationKit.create({ data: { shopId, reservationId: r1.id, kitId: k.id, activeKitId: k.id, activeReservationId: r1.id } });
    await expect(
      db.reservationKit.create({ data: { shopId, reservationId: r2.id, kitId: k.id, activeKitId: k.id, activeReservationId: r2.id } }),
    ).rejects.toThrow();
    await expect(
      db.reservationKit.create({ data: { shopId, reservationId: r2.id, kitId: k.id, activeKitId: null, activeReservationId: r2.id } }),
    ).rejects.toThrow(); // CHECK: ativa exige as duas colunas
    const b = await db.reservationKit.findFirstOrThrow({ where: { reservationId: r1.id } });
    await db.reservationKit.update({ where: { id: b.id }, data: { active: false, activeKitId: null, activeReservationId: null, releasedAt: new Date() } });
  });

  it("atribuição de exceção pela ROLEVO: cativa e notifica; sem stock mantém exceção", async () => {
    const r = await newReservation(null);
    const done = await assignReservationPartner(db, admin, { reservationId: r.id, partnerId: rol, reason: "cliente escolheu ROL" });
    expect(done.status).toBe("READY_FOR_HANDOVER");
    await cancelReservation(db, admin, { reservationId: r.id, reason: "limpeza do teste" });
    const r2 = await newReservation(null);
    await db.kit.updateMany({ where: { shopId, partnerId: spz }, data: { status: "UNAVAILABLE" } });
    await expect(assignReservationPartner(db, admin, { reservationId: r2.id, partnerId: spz, reason: "teste" })).rejects.toMatchObject({ code: "NO_STOCK" });
    await db.kit.updateMany({ where: { shopId, partnerId: spz }, data: { status: "AVAILABLE" } });
  });
});

describe("entrega, devolução e inspeção", () => {
  it("fluxo completo com idempotência, canal de devolução e inspeção", async () => {
    const r = await newReservation("PT-DCT");
    const reserved = (await db.reservationKit.findUniqueOrThrow({ where: { activeReservationId: r.id }, include: { kit: true } })).kit;
    const dctActor = partnerActor(dct);
    const key = randomUUID();

    // Outro parceiro não vê nem entrega o pedido
    await expect(confirmHandover(db, partnerActor(rol), { reservationId: r.id, kitRef: reserved.serial, idempotencyKey: randomUUID() }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    // Kit de outro parceiro: recusado
    await expect(confirmHandover(db, dctActor, { reservationId: r.id, kitRef: "PT-ROL-00001", idempotencyKey: randomUUID() }))
      .rejects.toMatchObject({ code: "KIT_NOT_AVAILABLE" });

    // Entrega com o URL do QR; duplo clique (mesma chave) => uma só operação
    const url = `https://www.rolevo.eu/kit/${reserved.serial}`;
    const [a, b] = await Promise.all([
      confirmHandover(db, dctActor, { reservationId: r.id, kitRef: url, idempotencyKey: key }),
      confirmHandover(db, dctActor, { reservationId: r.id, kitRef: url, idempotencyKey: key }),
    ]);
    expect([a.status, b.status].sort()).toEqual(["done", "duplicate"]);
    expect(await db.partnerOperation.count({ where: { reservationId: r.id, kind: "HANDOVER" } })).toBe(1);
    // Refresh com nova chave para o mesmo kit => reconhecido como já feito
    expect((await confirmHandover(db, dctActor, { reservationId: r.id, kitRef: reserved.serial, idempotencyKey: randomUUID() })).status).toBe("duplicate");
    expect((await kit(reserved.serial)).status).toBe("HANDED_OVER");

    // Devolução noutro canal (ROL) => recusada; no canal de entrega (DCT) => aguarda inspeção
    await expect(receiveReturn(db, partnerActor(rol), { kitRef: reserved.serial, idempotencyKey: randomUUID() })).rejects.toMatchObject({ code: "KIT_NOT_AVAILABLE" });
    expect((await receiveReturn(db, dctActor, { kitRef: reserved.serial, idempotencyKey: randomUUID() })).status).toBe("done");
    expect((await kit(reserved.serial)).status).toBe("RETURN_RECEIVED");
    expect((await db.reservation.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("RETURNED");
    // Passo 3 não pode saltar o passo 2
    await expect(inspectKit(db, dctActor, { kitRef: reserved.serial, result: "OK", idempotencyKey: randomUUID() })).rejects.toMatchObject({ code: "KIT_NOT_AVAILABLE" });
    // Passo 2: validação só pelo próprio ponto; repetição = duplicado
    await expect(startValidation(db, partnerActor(rol), { kitRef: reserved.serial, idempotencyKey: randomUUID() })).rejects.toMatchObject({ code: "KIT_NOT_AVAILABLE" });
    expect((await startValidation(db, dctActor, { kitRef: reserved.serial, idempotencyKey: randomUUID() })).status).toBe("done");
    expect((await startValidation(db, dctActor, { kitRef: reserved.serial, idempotencyKey: randomUUID() })).status).toBe("duplicate");
    expect((await kit(reserved.serial)).status).toBe("RETURNED_PENDING_INSPECTION");

    // Não pode ser cativado nem entregue antes da inspeção
    const blocked = await newReservation("PT-DCT");
    const other = (await db.reservationKit.findUnique({ where: { activeReservationId: blocked.id }, include: { kit: true } }))?.kit;
    expect(other?.serial).not.toBe(reserved.serial);
    await cancelReservation(db, admin, { reservationId: blocked.id, reason: "limpeza do teste" });

    // Inspeção: NOK exige motivo; OK repõe disponível
    await expect(inspectKit(db, dctActor, { kitRef: reserved.serial, result: "NOK", reason: "", idempotencyKey: randomUUID() })).rejects.toBeInstanceOf(OpError);
    expect((await inspectKit(db, dctActor, { kitRef: reserved.serial, result: "OK", idempotencyKey: randomUUID() })).status).toBe("done");
    expect((await kit(reserved.serial)).status).toBe("AVAILABLE");

    const moves = await db.stockMovement.findMany({ where: { kitId: reserved.id, reservationId: r.id }, orderBy: { id: "asc" } });
    expect(moves.map((m) => m.toStatus)).toEqual(["RESERVED", "HANDED_OVER", "RETURN_RECEIVED"]);
    const last = await db.stockMovement.findFirstOrThrow({ where: { kitId: reserved.id }, orderBy: { id: "desc" } });
    expect(last).toMatchObject({ fromStatus: "RETURNED_PENDING_INSPECTION", toStatus: "AVAILABLE", reason: "Validado: reposto em stock" });
  });

  it("troca na entrega: o parceiro entrega outro kit disponível; o cativo é libertado", async () => {
    const r = await newReservation("PT-DCT");
    const reserved = (await db.reservationKit.findUniqueOrThrow({ where: { activeReservationId: r.id }, include: { kit: true } })).kit;
    const otherSerial = reserved.serial === "PT-DCT-00004" ? "PT-DCT-00008" : "PT-DCT-00004";
    await confirmHandover(db, partnerActor(dct), { reservationId: r.id, kitRef: otherSerial, idempotencyKey: randomUUID() });
    expect((await kit(otherSerial)).status).toBe("HANDED_OVER");
    expect((await kit(reserved.serial)).status).toBe("AVAILABLE");
    await receiveReturn(db, partnerActor(dct), { kitRef: otherSerial, idempotencyKey: randomUUID() });
    await startValidation(db, partnerActor(dct), { kitRef: otherSerial, idempotencyKey: randomUUID() });
    await inspectKit(db, partnerActor(dct), { kitRef: otherSerial, result: "NOK", reason: "roda partida", idempotencyKey: randomUUID() });
    expect(await kit(otherSerial)).toMatchObject({ status: "UNAVAILABLE", condition: "DAMAGED" });
    await repairKit(db, admin, { kitId: (await kit(otherSerial)).id, reason: "roda substituída" });
    expect((await kit(otherSerial)).status).toBe("AVAILABLE");
  });

  it("entrega com 1 clique (sem QR) entrega o kit cativo; nome do cliente fica no pedido", async () => {
    const { reservation: r } = await createReservation(db, admin, {
      idempotencyKey: randomUUID(), orderName: "#5001", kitModel: MODEL, partnerCode: "PT-DCT", customerName: "  Ana\u0007  Silva ", source: "MANUAL",
    });
    expect(r.customerName).toBe("Ana Silva");
    const reserved = (await db.reservationKit.findUniqueOrThrow({ where: { activeReservationId: r.id }, include: { kit: true } })).kit;
    const out = await confirmHandover(db, partnerActor(dct), { reservationId: r.id, kitRef: "", idempotencyKey: randomUUID() });
    expect(out).toEqual({ status: "done", serial: reserved.serial });
    expect((await kit(reserved.serial)).status).toBe("HANDED_OVER");
    // Novo clique (formulário reaberto) => já feito, sem nova operação
    expect((await confirmHandover(db, partnerActor(dct), { reservationId: r.id, kitRef: null, idempotencyKey: randomUUID() })).status).toBe("duplicate");
    expect(await db.partnerOperation.count({ where: { reservationId: r.id, kind: "HANDOVER" } })).toBe(1);
    // Código inválido continua a ser recusado
    const r2 = await newReservation("PT-DCT");
    await expect(confirmHandover(db, partnerActor(dct), { reservationId: r2.id, kitRef: "lixo", idempotencyKey: randomUUID() })).rejects.toMatchObject({ code: "INVALID_KIT_ID" });
    await cancelReservation(db, admin, { reservationId: r2.id, reason: "limpeza do teste" });
  });

  it("reatribuição pela ROLEVO: liberta o kit no parceiro anterior; sem stock no novo não muda nada", async () => {
    const r = await newReservation("PT-DCT");
    const oldKit = (await db.reservationKit.findUniqueOrThrow({ where: { activeReservationId: r.id }, include: { kit: true } })).kit;
    const moved = await assignReservationPartner(db, admin, { reservationId: r.id, partnerId: rol, reason: "cliente mudou de ponto" });
    expect(moved).toMatchObject({ status: "READY_FOR_HANDOVER", partnerId: rol });
    expect((await kit(oldKit.serial)).status).toBe("AVAILABLE");
    const newKit = (await db.reservationKit.findUniqueOrThrow({ where: { activeReservationId: r.id }, include: { kit: true } })).kit;
    expect(newKit.partnerId).toBe(rol);
    // O parceiro anterior deixa de ver/entregar o pedido
    await expect(confirmHandover(db, partnerActor(dct), { reservationId: r.id, kitRef: "", idempotencyKey: randomUUID() })).rejects.toMatchObject({ code: "NOT_FOUND" });
    // Mesmo parceiro: recusado
    await expect(assignReservationPartner(db, admin, { reservationId: r.id, partnerId: rol, reason: "repetido" })).rejects.toMatchObject({ code: "VALIDATION" });
    // Sem stock no destino: transação anulada, pedido continua no ROL com o mesmo kit
    await db.kit.updateMany({ where: { shopId, partnerId: spz }, data: { status: "UNAVAILABLE" } });
    await expect(assignReservationPartner(db, admin, { reservationId: r.id, partnerId: spz, reason: "teste" })).rejects.toMatchObject({ code: "NO_STOCK" });
    await db.kit.updateMany({ where: { shopId, partnerId: spz }, data: { status: "AVAILABLE" } });
    expect(await db.reservation.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ partnerId: rol, status: "READY_FOR_HANDOVER" });
    expect((await kit(newKit.serial)).status).toBe("RESERVED");
    await cancelReservation(db, admin, { reservationId: r.id, reason: "limpeza do teste" });
  });

  it("pedido entregue não pode ser cancelado; movimentos são append-only", async () => {
    const r = await newReservation("PT-ROL");
    const k = (await db.reservationKit.findUniqueOrThrow({ where: { activeReservationId: r.id }, include: { kit: true } })).kit;
    await confirmHandover(db, partnerActor(rol), { reservationId: r.id, kitRef: k.serial, idempotencyKey: randomUUID() });
    await expect(cancelReservation(db, admin, { reservationId: r.id, reason: "teste" })).rejects.toMatchObject({ code: "INVALID_STATE" });
    const m = await db.stockMovement.findFirstOrThrow({ where: { kitId: k.id } });
    await expect(db.stockMovement.update({ where: { id: m.id }, data: { reason: "x" } })).rejects.toThrow();
    await expect(db.stockMovement.delete({ where: { id: m.id } })).rejects.toThrow();
  });
});

describe("envio de emails", () => {
  it("envia pendentes, ignora parceiro sem email, reenvia com backoff e não duplica", async () => {
    const sent: string[] = [];
    let fail = true;
    const mailer: Mailer = { driver: "test", async send(m) { if (fail) throw new Error("smtp down"); sent.push(m.to); } };
    const pending = await db.notification.count({ where: { shopId, channel: "EMAIL", status: "PENDING" } });
    expect(pending).toBeGreaterThan(0);
    const r1 = await dispatchPendingEmails(db, mailer, { limit: 500 });
    expect(r1.sent).toBe(0);
    expect(r1.failed).toBe(pending);
    // ainda em backoff: nada é reenviado já
    fail = false;
    expect((await dispatchPendingEmails(db, mailer, { limit: 500 })).sent).toBe(0);
    const r3 = await dispatchPendingEmails(db, mailer, { limit: 500, now: new Date(Date.now() + 10 * 60_000) });
    expect(r3.sent).toBe(pending);
    expect(new Set(sent)).toEqual(new Set(["dct@parceiro.test", "stock@rolevo.test"]));
    expect((await dispatchPendingEmails(db, mailer, { limit: 500, now: new Date(Date.now() + 60 * 60_000) })).sent).toBe(0);
    expect(await db.notification.count({ where: { shopId, channel: "EMAIL", partnerId: spz, status: "PENDING" } })).toBe(0);
  });
});
