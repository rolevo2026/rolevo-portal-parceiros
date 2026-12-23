// Fase 2 — portal ponta a ponta: pedido assinado (biblioteca oficial) -> guarda -> CSRF ->
// operação -> PostgreSQL real -> redirect 303 / página Liquid. Só a Admin API é simulada.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { csrfToken } from "../../app/lib/csrf.server";
import { createReservation } from "../../app/lib/ops.server";
import { handoverAction, returnsAction } from "../../app/portal/actions.server";
import { renderOrderDetail, renderOrders, renderReturns } from "../../app/portal/pages.server";
import { handlePortal, type PortalDeps } from "../../app/portal/portal.server";
import { processFulfillmentWebhook } from "../../app/lib/fulfillment.server";
import { listPublicPoints } from "../../app/lib/public-points.server";
import { testDb, uniqueShop } from "../helpers/db";
import { authenticateWith, installSession, signedProxyRequest } from "../helpers/proxy";

const db = testDb();
const SHOP = uniqueShop("portalops");
const SECRET = "test-form-secret";
const gid = (n: string) => `gid://shopify/Customer/${n}`;
const C1 = "3001"; // PT-DCT
const C2 = "3002"; // PT-SPZ
const state: { metafields: Record<string, string | null>; mode?: "ok" } = { metafields: { [gid(C1)]: "PT-DCT", [gid(C2)]: "PT-SPZ" } };
let shopId = "";
let dctUser = "";
let spzUser = "";
const deps = (): PortalDeps => ({ db, allowedShopDomain: SHOP, authenticateProxy: authenticateWith(state), formSecret: SECRET });

async function seedKit(partnerId: string, serial: string) {
  return db.kit.create({ data: { shopId, partnerId, model: "M", serial, serialNumber: Number(serial.slice(7)), status: "AVAILABLE" } });
}
async function reservationFor(code: string) {
  const { reservation } = await createReservation(
    db,
    { shopId, actorType: "ADMIN", actorRef: "staff:1", correlationId: "t" },
    { idempotencyKey: randomUUID(), orderName: "#2001", kitModel: "M", partnerCode: code, source: "MANUAL" },
  );
  return reservation;
}
function post(path: string, customerId: string, form: Record<string, string>) {
  return signedProxyRequest(path, { shop: SHOP, customerId, form });
}

beforeAll(async () => {
  const shop = await db.shop.create({ data: { domain: SHOP } });
  shopId = shop.id;
  const mk = (code: string) =>
    db.partner.create({ data: { shopId, code, publicName: `Ponto ${code}`, addressLine1: "x", postalCode: "0", city: "x", countryCode: "PT" } });
  const dct = await mk("PT-DCT");
  const spz = await mk("PT-SPZ");
  dctUser = (await db.partnerUser.create({ data: { shopId, partnerId: dct.id, customerGid: gid(C1), createdBy: "t" } })).id;
  spzUser = (await db.partnerUser.create({ data: { shopId, partnerId: spz.id, customerGid: gid(C2), createdBy: "t" } })).id;
  await seedKit(dct.id, "PT-DCT-00101");
  await seedKit(spz.id, "PT-SPZ-00102");
  await installSession(SHOP);
  process.env.ALLOWED_SHOP_DOMAIN = SHOP;
});
afterAll(() => db.$disconnect());
beforeEach(() => {
  state.metafields = { [gid(C1)]: "PT-DCT", [gid(C2)]: "PT-SPZ" };
});

describe("entrega pelo portal (POST)", () => {
  it("fluxo: página com formulário -> POST com CSRF -> 303 -> kit entregue; refresh não repete", async () => {
    const r = await reservationFor("PT-DCT");
    const page = await handlePortal(signedProxyRequest(`/proxy/parceiros/pedidos/${r.id}`, { shop: SHOP, customerId: C1 }), deps(), async (ctx, url) =>
      (await renderOrderDetail(db, ctx, url, r.id, deps()))!,
    );
    const html = await page.text();
    const csrf = /name="_csrf" value="([^"]+)"/.exec(html)![1];
    const idem = /name="_idem" value="([^"]+)"/.exec(html)![1];
    expect(html).toContain("Confirmar entrega");
    expect(html).toContain("/apps/parceiros/assets/qr.js");

    const form = { _csrf: csrf, _idem: idem, kit: "https://www.rolevo.eu/kit/PT-DCT-00101" };
    const res = await handoverAction(post(`/proxy/parceiros/pedidos/${r.id}`, C1, form), deps(), r.id);
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe(`/apps/parceiros/pedidos/${r.id}?ok=entregue`);
    const again = await handoverAction(post(`/proxy/parceiros/pedidos/${r.id}`, C1, form), deps(), r.id);
    expect(again.headers.get("Location")).toContain("ok=duplicado");
    expect(await db.partnerOperation.count({ where: { reservationId: r.id } })).toBe(1);
    expect((await db.kit.findUniqueOrThrow({ where: { shopId_serial: { shopId, serial: "PT-DCT-00101" } } })).status).toBe("HANDED_OVER");
  });

  it("CSRF: sem token, token de outro pedido ou de outro utilizador => nada acontece", async () => {
    const r = await reservationFor("PT-SPZ");
    const base = { _idem: randomUUID(), kit: "PT-SPZ-00102" };
    const tries: Record<string, string>[] = [
      {},
      { _csrf: csrfToken(SECRET, { shopId, partnerUserId: spzUser, action: `entrega:${randomUUID()}` }) },
      { _csrf: csrfToken(SECRET, { shopId, partnerUserId: dctUser, action: `entrega:${r.id}` }) },
      { _csrf: csrfToken("outro-segredo", { shopId, partnerUserId: spzUser, action: `entrega:${r.id}` }) },
    ];
    for (const t of tries) {
      const res = await handoverAction(post(`/proxy/parceiros/pedidos/${r.id}`, C2, { ...base, ...t }), deps(), r.id);
      expect(res.headers.get("Location")).toContain("erro=SESSAO");
    }
    expect((await db.reservation.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("READY_FOR_HANDOVER");
  });

  it("isolamento: cliente 01 com token válido para si não entrega pedido do parceiro 02", async () => {
    const r = (await db.reservation.findFirstOrThrow({ where: { shopId, status: "READY_FOR_HANDOVER", partner: { code: "PT-SPZ" } } }));
    const form = { _csrf: csrfToken(SECRET, { shopId, partnerUserId: dctUser, action: `entrega:${r.id}` }), _idem: randomUUID(), kit: "PT-SPZ-00102" };
    const res = await handoverAction(post(`/proxy/parceiros/pedidos/${r.id}`, C1, form), deps(), r.id);
    expect(res.headers.get("Location")).toContain("erro=NOT_FOUND");
    // nem a página do pedido nem a lista o mostram
    const page = await handlePortal(signedProxyRequest(`/proxy/parceiros/pedidos/${r.id}`, { shop: SHOP, customerId: C1 }), deps(), async (ctx, url) =>
      (await renderOrderDetail(db, ctx, url, r.id, deps())) ?? new Response("404", { status: 404 }),
    );
    expect(page.status).toBe(404);
    const list = await (await handlePortal(signedProxyRequest("/proxy/parceiros/pedidos", { shop: SHOP, customerId: C1 }), deps(), (ctx, url) => renderOrders(db, ctx, url))).text();
    expect(list).not.toContain("PT-SPZ");
  });

  it("POST de visitante ou sem assinatura válida é recusado antes de ler o formulário", async () => {
    const r = await db.reservation.findFirstOrThrow({ where: { shopId, status: "READY_FOR_HANDOVER" } });
    const visitor = await handoverAction(post(`/proxy/parceiros/pedidos/${r.id}`, "", { kit: "x" }), deps(), r.id);
    expect(visitor.status).toBe(401);
    const forged = signedProxyRequest(`/proxy/parceiros/pedidos/${r.id}`, { shop: SHOP, customerId: C2, form: { kit: "x" }, secret: "forjado" });
    expect((await handoverAction(forged, deps(), r.id)).status).toBe(400);
  });
});

describe("devolução e inspeção pelo portal", () => {
  it("só o ponto de entrega recebe; inspeção repõe disponibilidade", async () => {
    const tok = (user: string) => csrfToken(SECRET, { shopId, partnerUserId: user, action: "devolucoes" });
    const wrong = await returnsAction(post("/proxy/parceiros/devolucoes", C2, { _csrf: tok(spzUser), _idem: randomUUID(), intent: "devolucao", kit: "PT-DCT-00101" }), deps());
    expect(wrong.headers.get("Location")).toContain("erro=KIT_NOT_AVAILABLE");
    const ok = await returnsAction(post("/proxy/parceiros/devolucoes", C1, { _csrf: tok(dctUser), _idem: randomUUID(), intent: "devolucao", kit: "PT-DCT-00101" }), deps());
    expect(ok.headers.get("Location")).toBe("/apps/parceiros/devolucoes?ok=recebido");
    const page = await (await handlePortal(signedProxyRequest("/proxy/parceiros/devolucoes", { shop: SHOP, customerId: C1 }), deps(), (ctx, url) => renderReturns(db, ctx, url, deps()))).text();
    expect(page).toContain("PT-DCT-00101");
    expect(page).toContain("Iniciar validação");
    const val = await returnsAction(post("/proxy/parceiros/devolucoes", C1, { _csrf: tok(dctUser), _idem: randomUUID(), intent: "validar", kit: "PT-DCT-00101" }), deps());
    expect(val.headers.get("Location")).toContain("ok=validacao");
    const insp = await returnsAction(post("/proxy/parceiros/devolucoes", C1, { _csrf: tok(dctUser), _idem: randomUUID(), intent: "inspecao", kit: "PT-DCT-00101", resultado: "OK" }), deps());
    expect(insp.headers.get("Location")).toContain("ok=inspecao_ok");
    expect((await db.kit.findUniqueOrThrow({ where: { shopId_serial: { shopId, serial: "PT-DCT-00101" } } })).status).toBe("AVAILABLE");
  });
});

describe("webhook fulfillments/create", () => {
  const gql = (attrs: { key: string; value: string }[]) => async () =>
    Response.json({ data: { order: { id: "gid://shopify/Order/77", name: "#3001", customAttributes: attrs, customer: { displayName: "Maria Teste" } } } });

  beforeAll(async () => {
    await db.productMapping.create({ data: { shopId, productGid: "gid://shopify/Product/1", variantGid: "gid://shopify/ProductVariant/500", kitModel: "M" } });
  });

  it("cria um pedido por unidade de kit no parceiro do atributo; duplicado não repete; outras linhas ignoradas", async () => {
    const payload = { id: 9001, order_id: 77, status: "success", line_items: [{ id: 1, variant_id: 500, quantity: 1 }, { id: 2, variant_id: 999, quantity: 3 }] };
    const args = { shopDomain: SHOP, webhookId: "wh-1", topic: "FULFILLMENTS_CREATE", payload, graphql: gql([{ key: "rolevo_parceiro", value: "pt-dct" }]) };
    expect(await processFulfillmentWebhook(db, args)).toBe("processed");
    expect(await processFulfillmentWebhook(db, args)).toBe("duplicate");
    const rs = await db.reservation.findMany({ where: { shopId, orderName: "#3001" } });
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ status: "READY_FOR_HANDOVER", source: "WEBHOOK", shopifyOrderGid: "gid://shopify/Order/77", customerName: "Maria Teste" });
    // novo webhookId para o mesmo fulfillment (reentrega) também não duplica
    expect(await processFulfillmentWebhook(db, { ...args, webhookId: "wh-1b" })).toBe("processed");
    expect(await db.reservation.count({ where: { shopId, orderName: "#3001" } })).toBe(1);
  });

  it("sem atributo de parceiro => exceção; falha da Shopify => erro (para nova tentativa) sem criar nada", async () => {
    const payload = { id: 9002, order_id: 78, line_items: [{ id: 5, variant_id: 500, quantity: 1 }] };
    expect(await processFulfillmentWebhook(db, { shopDomain: SHOP, webhookId: "wh-2", topic: "t", payload, graphql: gql([]) })).toBe("processed");
    const r = await db.reservation.findFirstOrThrow({ where: { shopId, idempotencyKey: "fulfillment:9002:5:1" } });
    expect(r).toMatchObject({ status: "PENDING_ASSIGNMENT", exceptionReason: "Encomenda sem parceiro escolhido no mapa" });

    const down = async () => new Response("err", { status: 502 });
    const p3 = { id: 9003, order_id: 79, line_items: [{ id: 6, variant_id: 500, quantity: 1 }] };
    await expect(processFulfillmentWebhook(db, { shopDomain: SHOP, webhookId: "wh-3", topic: "t", payload: p3, graphql: down })).rejects.toThrow();
    expect((await db.webhookReceipt.findUniqueOrThrow({ where: { webhookId: "wh-3" } })).status).toBe("FAILED");
    expect(await db.reservation.count({ where: { shopId, idempotencyKey: { startsWith: "fulfillment:9003" } } })).toBe(0);
  });

  it("entrega DPD escolhida no carrinho => não cria pedido de parceiro", async () => {
    const payload = { id: 9010, order_id: 80, line_items: [{ id: 7, variant_id: 500, quantity: 1 }] };
    const r = await processFulfillmentWebhook(db, { shopDomain: SHOP, webhookId: "wh-dpd", topic: "t", payload, graphql: gql([{ key: "rolevo_entrega", value: "dpd" }]) });
    expect(r).toBe("ignored");
    expect(await db.reservation.count({ where: { shopId, idempotencyKey: { startsWith: "fulfillment:9010" } } })).toBe(0);
  });

  it("loja não autorizada é ignorada", async () => {
    const r = await processFulfillmentWebhook(db, { shopDomain: "outra.myshopify.com", webhookId: "wh-4", topic: "t", payload: {}, graphql: undefined });
    expect(r).toBe("ignored");
  });
});

describe("pontos públicos do seletor de entrega", () => {
  it("só parceiros ativos, públicos e que aceitam pedidos; sem dados internos; indica stock", async () => {
    const base = { shopId, addressLine1: "Rua X", postalCode: "1000-001", city: "Lisboa", countryCode: "PT" };
    const pub = await db.partner.create({ data: { ...base, code: "PT-PUB-0001", publicName: "Ponto Público", isPublic: true, acceptsReservations: true, internalNotes: "segredo", contactEmail: "p@x.pt" } });
    await db.partner.create({ data: { ...base, code: "PT-PRV-0001", publicName: "Privado", isPublic: false, acceptsReservations: true } });
    await db.partner.create({ data: { ...base, code: "PT-SUS-0001", publicName: "Suspenso", isPublic: true, acceptsReservations: true, status: "SUSPENDED" } });
    let pts = await listPublicPoints(db, shopId);
    expect(pts.map((p) => p.code)).toEqual(["PT-PUB-0001"]);
    expect(pts[0].hasStock).toBe(false);
    const text = JSON.stringify(pts);
    expect(text).not.toContain("segredo");
    expect(text).not.toContain("p@x.pt");
    await db.kit.create({ data: { shopId, serial: "PT-PUB-99901", serialNumber: 99901, model: "M", partnerId: pub.id } });
    pts = await listPublicPoints(db, shopId);
    expect(pts[0].hasStock).toBe(true);
  });
});
