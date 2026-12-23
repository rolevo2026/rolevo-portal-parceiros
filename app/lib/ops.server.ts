// Operações da Fase 2: pedidos de entrega, entrega, devolução e inspeção.
// Regras:
//  - Cada operação corre numa transação, com bloqueio das linhas envolvidas (FOR UPDATE).
//  - A escolha de kit usa SKIP LOCKED + colunas únicas de ligação ativa: dois pedidos concorrentes
//    nunca cativam o mesmo kit.
//  - Operações de parceiro têm chave de idempotência (duplo clique / refresh / retry = 1 operação).
//  - Todo o contexto (loja, parceiro) vem do servidor; nada do browser autoriza.
//  - Devolução no canal da entrega: só o parceiro que entregou recebe o kit de volta.
//  - Sem movimentação financeira.
import { Prisma, type ActorType, type KitStatus, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { parseKitRef } from "./kit-id";
import { canTransition } from "./kit-state";
import { OpError } from "./op-error";
import { deliveryCancelledText, deliveryRequestedText, enqueuePartnerNotification } from "./notify.server";

type Tx = Prisma.TransactionClient;

export interface OpActor {
  shopId: string;
  actorType: ActorType;
  actorRef: string; // "staff:<id>", "partner_user:<uuid>", "webhook:<topic>"
  correlationId: string;
}
export interface PartnerActor extends OpActor {
  actorType: "PARTNER_USER";
  partnerId: string;
}

const isUniqueViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/** Violação de unicidade de uma chave de idempotência específica (não de outra constraint). */
const isKeyViolation = (e: unknown, field: string) => {
  if (!isUniqueViolation(e)) return false;
  const meta = (e as Prisma.PrismaClientKnownRequestError).meta as Record<string, unknown> | undefined;
  const target = JSON.stringify(meta ?? {});
  return target.includes(field);
};

const idemKey = z.string().uuid();

/** Nome a apresentar ao parceiro: texto simples, até 200 caracteres; vazio => null. */
export function cleanName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
  return t.length ? t : null;
}

// --- primitivas ------------------------------------------------------------------------------

async function lockKitBySerial(tx: Tx, shopId: string, serial: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Kit" WHERE "shopId" = ${shopId}::uuid AND "serial" = ${serial} FOR UPDATE`;
  return rows[0] ? tx.kit.findUniqueOrThrow({ where: { id: rows[0].id } }) : null;
}

async function lockKitById(tx: Tx, shopId: string, kitId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Kit" WHERE "shopId" = ${shopId}::uuid AND "id" = ${kitId}::uuid FOR UPDATE`;
  return rows[0] ? tx.kit.findUniqueOrThrow({ where: { id: rows[0].id } }) : null;
}

async function lockReservation(tx: Tx, shopId: string, id: string, partnerId?: string) {
  const rows = partnerId
    ? await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Reservation" WHERE "shopId" = ${shopId}::uuid AND "id" = ${id}::uuid
          AND "partnerId" = ${partnerId}::uuid FOR UPDATE`
    : await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Reservation" WHERE "shopId" = ${shopId}::uuid AND "id" = ${id}::uuid FOR UPDATE`;
  return rows[0] ? tx.reservation.findUniqueOrThrow({ where: { id: rows[0].id } }) : null;
}

/** Única forma de mudar o estado de um kit: valida a transição e regista o movimento. */
async function moveKit(
  tx: Tx,
  actor: OpActor,
  kit: { id: string; status: KitStatus; partnerId: string | null },
  to: KitStatus,
  reason: string,
  extra: { reservationId?: string; toPartnerId?: string | null } = {},
) {
  if (!canTransition(kit.status, to)) throw new OpError("INVALID_STATE", `${kit.status} -> ${to}`);
  const toPartnerId = extra.toPartnerId === undefined ? kit.partnerId : extra.toPartnerId;
  await tx.kit.update({ where: { id: kit.id }, data: { status: to, partnerId: toPartnerId } });
  await tx.stockMovement.create({
    data: {
      shopId: actor.shopId,
      kitId: kit.id,
      fromStatus: kit.status,
      toStatus: to,
      fromPartnerId: kit.partnerId,
      toPartnerId,
      reservationId: extra.reservationId,
      reason,
      actorType: actor.actorType,
      actorRef: actor.actorRef,
      correlationId: actor.correlationId,
    },
  });
}

async function audit(tx: Tx, actor: OpActor, action: string, resourceType: string, resourceId: string, after?: unknown, reason?: string) {
  await tx.auditLog.create({
    data: {
      shopId: actor.shopId,
      actorType: actor.actorType,
      actorRef: actor.actorRef,
      action,
      resourceType,
      resourceId,
      after: after === undefined ? undefined : (after as Prisma.InputJsonValue),
      reason,
      correlationId: actor.correlationId,
    },
  });
}

/** Tenta cativar um kit disponível do modelo no parceiro. Devolve o kit ou null (sem stock). */
async function bindAvailableKit(tx: Tx, actor: OpActor, reservation: { id: string; kitModel: string }, partnerId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Kit"
    WHERE "shopId" = ${actor.shopId}::uuid AND "partnerId" = ${partnerId}::uuid
      AND "status" = 'AVAILABLE' AND "model" = ${reservation.kitModel}
    ORDER BY "serial" LIMIT 1 FOR UPDATE SKIP LOCKED`;
  if (!rows[0]) return null;
  const kit = await tx.kit.findUniqueOrThrow({ where: { id: rows[0].id } });
  await moveKit(tx, actor, kit, "RESERVED", "Cativado para pedido de entrega", { reservationId: reservation.id });
  await tx.reservationKit.create({
    data: { shopId: actor.shopId, reservationId: reservation.id, kitId: kit.id, activeKitId: kit.id, activeReservationId: reservation.id },
  });
  return kit;
}

async function releaseBinding(tx: Tx, bindingId: string) {
  await tx.reservationKit.update({
    where: { id: bindingId },
    data: { active: false, activeKitId: null, activeReservationId: null, releasedAt: new Date() },
  });
}

async function activeBindingOfReservation(tx: Tx, reservationId: string) {
  return tx.reservationKit.findUnique({ where: { activeReservationId: reservationId } });
}

/** Atribui parceiro + kit. Sem parceiro ativo ou sem stock => fica em exceção. */
async function assignAndNotify(tx: Tx, actor: OpActor, reservationId: string, partnerId: string | null, noPartnerReason: string) {
  const reservation = await tx.reservation.findUniqueOrThrow({ where: { id: reservationId } });
  const partner = partnerId
    ? await tx.partner.findFirst({ where: { id: partnerId, shopId: actor.shopId } })
    : null;
  if (!partner || partner.status !== "ACTIVE") {
    return tx.reservation.update({
      where: { id: reservationId },
      data: { status: "PENDING_ASSIGNMENT", partnerId: null, exceptionReason: partner ? "Parceiro suspenso" : noPartnerReason },
    });
  }
  const kit = await bindAvailableKit(tx, actor, reservation, partner.id);
  if (!kit) {
    return tx.reservation.update({
      where: { id: reservationId },
      data: { status: "PENDING_ASSIGNMENT", partnerId: null, exceptionReason: `Sem kits disponíveis em ${partner.code}` },
    });
  }
  const updated = await tx.reservation.update({
    where: { id: reservationId },
    data: { status: "READY_FOR_HANDOVER", partnerId: partner.id, exceptionReason: null },
  });
  const t = deliveryRequestedText(updated);
  await enqueuePartnerNotification(tx, {
    shopId: actor.shopId,
    partner,
    reservationId,
    ...t,
    dedupeBase: `delivery:${reservationId}:${partner.id}`,
  });
  return updated;
}

// --- criação de pedidos -------------------------------------------------------------------------

export interface CreateReservationInput {
  idempotencyKey: string;
  orderName: string;
  kitModel: string;
  partnerCode?: string | null;
  customerName?: string | null;
  shopifyOrderGid?: string | null;
  lineItemRef?: string | null;
  source: "WEBHOOK" | "MANUAL";
  noPartnerReason?: string;
}

/** Idempotente pela chave: repetir (webhook duplicado, retry) devolve o mesmo pedido. */
export async function createReservation(db: PrismaClient, actor: OpActor, input: CreateReservationInput) {
  const existing = await db.reservation.findUnique({
    where: { shopId_idempotencyKey: { shopId: actor.shopId, idempotencyKey: input.idempotencyKey } },
  });
  if (existing) return { reservation: existing, created: false };
  try {
    const reservation = await db.$transaction(async (tx) => {
      const partner = input.partnerCode
        ? await tx.partner.findUnique({ where: { shopId_code: { shopId: actor.shopId, code: input.partnerCode } } })
        : null;
      const r = await tx.reservation.create({
        data: {
          shopId: actor.shopId,
          status: "PENDING_ASSIGNMENT",
          source: input.source,
          idempotencyKey: input.idempotencyKey,
          orderName: input.orderName,
          customerName: cleanName(input.customerName),
          shopifyOrderGid: input.shopifyOrderGid ?? null,
          lineItemRef: input.lineItemRef ?? null,
          kitModel: input.kitModel,
          createdBy: actor.actorRef,
        },
      });
      await audit(tx, actor, "reservation.created", "Reservation", r.id, { orderName: r.orderName, partnerCode: input.partnerCode ?? null });
      const reason =
        input.partnerCode && !partner
          ? `Código de parceiro desconhecido: ${input.partnerCode}`
          : input.noPartnerReason ?? "Encomenda sem parceiro identificado";
      return assignAndNotify(tx, actor, r.id, partner?.id ?? null, reason);
    });
    return { reservation, created: true };
  } catch (e) {
    if (isKeyViolation(e, "idempotencyKey")) {
      const r = await db.reservation.findUniqueOrThrow({
        where: { shopId_idempotencyKey: { shopId: actor.shopId, idempotencyKey: input.idempotencyKey } },
      });
      return { reservation: r, created: false };
    }
    throw e;
  }
}

// --- administração ----------------------------------------------------------------------------

const assignSchema = z.object({ reservationId: z.string().uuid(), partnerId: z.string().uuid(), reason: z.string().trim().min(3).max(500) });

export async function assignReservationPartner(db: PrismaClient, actor: OpActor, input: unknown) {
  const p = assignSchema.safeParse(input);
  if (!p.success) throw new OpError("VALIDATION");
  return db.$transaction(async (tx) => {
    const r = await lockReservation(tx, actor.shopId, p.data.reservationId);
    if (!r) throw new OpError("NOT_FOUND");
    if (r.status !== "PENDING_ASSIGNMENT" && r.status !== "READY_FOR_HANDOVER") throw new OpError("INVALID_STATE");
    if (r.status === "READY_FOR_HANDOVER") {
      // Reatribuição: liberta o kit no parceiro anterior e avisa-o. Se o novo parceiro não tiver
      // stock, o erro abaixo anula toda a transação e o pedido fica como estava.
      if (r.partnerId === p.data.partnerId) throw new OpError("VALIDATION", "mesmo parceiro");
      const b = await activeBindingOfReservation(tx, r.id);
      if (b) {
        const kit = await lockKitById(tx, actor.shopId, b.kitId);
        await releaseBinding(tx, b.id);
        if (kit) await moveKit(tx, actor, kit, "AVAILABLE", `Pedido reatribuído: ${p.data.reason}`, { reservationId: r.id });
      }
      const previous = await tx.partner.findUniqueOrThrow({ where: { id: r.partnerId! } });
      await enqueuePartnerNotification(tx, {
        shopId: actor.shopId,
        partner: previous,
        reservationId: r.id,
        ...deliveryCancelledText(r),
        dedupeBase: `reassign:${r.id}:${previous.id}:${actor.correlationId}`,
      });
    }
    const updated = await assignAndNotify(tx, actor, r.id, p.data.partnerId, "Parceiro inválido");
    await audit(tx, actor, r.status === "READY_FOR_HANDOVER" ? "reservation.partner_reassigned" : "reservation.partner_assigned", "Reservation", r.id, { partnerId: p.data.partnerId, status: updated.status, previousPartnerId: r.partnerId }, p.data.reason);
    if (updated.status !== "READY_FOR_HANDOVER") throw new OpError("NO_STOCK", updated.exceptionReason ?? undefined);
    return updated;
  });
}

const cancelSchema = z.object({ reservationId: z.string().uuid(), reason: z.string().trim().min(3).max(500) });

export async function cancelReservation(db: PrismaClient, actor: OpActor, input: unknown) {
  const p = cancelSchema.safeParse(input);
  if (!p.success) throw new OpError("VALIDATION");
  return db.$transaction(async (tx) => {
    const r = await lockReservation(tx, actor.shopId, p.data.reservationId);
    if (!r) throw new OpError("NOT_FOUND");
    if (r.status === "CANCELLED") return r; // idempotente
    if (r.status !== "PENDING_ASSIGNMENT" && r.status !== "READY_FOR_HANDOVER") throw new OpError("INVALID_STATE");
    if (r.status === "READY_FOR_HANDOVER") {
      const b = await activeBindingOfReservation(tx, r.id);
      if (b) {
        const kit = await lockKitById(tx, actor.shopId, b.kitId);
        await releaseBinding(tx, b.id);
        if (kit) await moveKit(tx, actor, kit, "AVAILABLE", `Pedido cancelado: ${p.data.reason}`, { reservationId: r.id });
      }
      const partner = await tx.partner.findUniqueOrThrow({ where: { id: r.partnerId! } });
      await enqueuePartnerNotification(tx, {
        shopId: actor.shopId,
        partner,
        reservationId: r.id,
        ...deliveryCancelledText(r),
        dedupeBase: `cancel:${r.id}`,
      });
    }
    const updated = await tx.reservation.update({
      where: { id: r.id },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: p.data.reason },
    });
    await audit(tx, actor, "reservation.cancelled", "Reservation", r.id, { from: r.status }, p.data.reason);
    return updated;
  });
}

const kitAdminSchema = z.object({ kitId: z.string().uuid(), reason: z.string().trim().min(3).max(500) });

/** Reparação: UNAVAILABLE -> AVAILABLE (com motivo). */
export async function repairKit(db: PrismaClient, actor: OpActor, input: unknown) {
  const p = kitAdminSchema.safeParse(input);
  if (!p.success) throw new OpError("VALIDATION");
  return db.$transaction(async (tx) => {
    const kit = await lockKitById(tx, actor.shopId, p.data.kitId);
    if (!kit) throw new OpError("NOT_FOUND");
    if (kit.status !== "UNAVAILABLE") throw new OpError("INVALID_STATE");
    await moveKit(tx, actor, kit, "AVAILABLE", `Reparado: ${p.data.reason}`);
    await audit(tx, actor, "kit.repaired", "Kit", kit.id, { serial: kit.serial }, p.data.reason);
  });
}

/** Abate: AVAILABLE | UNAVAILABLE -> RETIRED (com motivo). */
export async function retireKit(db: PrismaClient, actor: OpActor, input: unknown) {
  const p = kitAdminSchema.safeParse(input);
  if (!p.success) throw new OpError("VALIDATION");
  return db.$transaction(async (tx) => {
    const kit = await lockKitById(tx, actor.shopId, p.data.kitId);
    if (!kit) throw new OpError("NOT_FOUND");
    await moveKit(tx, actor, kit, "RETIRED", `Abatido: ${p.data.reason}`);
    await audit(tx, actor, "kit.retired", "Kit", kit.id, { serial: kit.serial }, p.data.reason);
  });
}

// --- operações do parceiro ----------------------------------------------------------------------

export type OpOutcome = { status: "done" | "duplicate"; serial: string };

async function priorOperation(db: PrismaClient | Tx, shopId: string, key: string) {
  return db.partnerOperation.findUnique({ where: { shopId_idempotencyKey: { shopId, idempotencyKey: key } } });
}

function requireKey(key: unknown): string {
  const k = idemKey.safeParse(key);
  if (!k.success) throw new OpError("VALIDATION", "idempotency key");
  return k.data;
}

/**
 * Entrega ao cliente. Sem kit indicado, entrega o kit cativo do pedido (1 clique).
 * Com kit indicado (QR), aceita o cativo ou outro kit disponível do mesmo modelo no ponto (troca).
 */
export async function confirmHandover(
  db: PrismaClient,
  actor: PartnerActor,
  input: { reservationId: string; kitRef: unknown; idempotencyKey: unknown },
): Promise<OpOutcome> {
  const key = requireKey(input.idempotencyKey);
  const given = typeof input.kitRef === "string" && input.kitRef.trim() !== "";
  const parsedRef = given ? parseKitRef(input.kitRef) : null;
  if (given && !parsedRef) throw new OpError("INVALID_KIT_ID");
  if (!z.string().uuid().safeParse(input.reservationId).success) throw new OpError("NOT_FOUND");
  const prior = await priorOperation(db, actor.shopId, key);
  if (prior) {
    const k = await db.kit.findUnique({ where: { id: prior.kitId }, select: { serial: true } });
    return { status: "duplicate", serial: k?.serial ?? parsedRef?.serial ?? "" };
  }
  let parsed = parsedRef;
  try {
    return await db.$transaction(async (tx) => {
      const r = await lockReservation(tx, actor.shopId, input.reservationId, actor.partnerId);
      if (!r) throw new OpError("NOT_FOUND");
      if (r.status === "HANDED_OVER") {
        // Repetição com outra chave (ex.: formulário reaberto) = já feito, se for o mesmo kit
        // ou se não foi indicado kit.
        const op = await tx.partnerOperation.findFirst({ where: { shopId: actor.shopId, reservationId: r.id, kind: "HANDOVER" } });
        const done = op ? await tx.kit.findUnique({ where: { id: op.kitId }, select: { serial: true } }) : null;
        if (done && (!parsed || done.serial === parsed.serial)) return { status: "duplicate", serial: done.serial } as OpOutcome;
        throw new OpError("INVALID_STATE");
      }
      if (r.status !== "READY_FOR_HANDOVER") throw new OpError("INVALID_STATE");
      const binding = await activeBindingOfReservation(tx, r.id);
      if (!binding) throw new OpError("INVALID_STATE");
      if (!parsed) {
        const bound = await tx.kit.findUniqueOrThrow({ where: { id: binding.kitId }, select: { serial: true } });
        parsed = { serial: bound.serial } as NonNullable<typeof parsed>;
      }
      const scanned = await lockKitBySerial(tx, actor.shopId, parsed.serial);
      if (!scanned || scanned.partnerId !== actor.partnerId || scanned.model !== r.kitModel) throw new OpError("KIT_NOT_AVAILABLE");

      let kit = scanned;
      if (scanned.id !== binding.kitId) {
        // Troca: o parceiro entregou outro kit disponível do mesmo modelo. Liberta o cativo.
        if (scanned.status !== "AVAILABLE") throw new OpError("KIT_NOT_AVAILABLE");
        const reserved = await lockKitById(tx, actor.shopId, binding.kitId);
        await releaseBinding(tx, binding.id);
        if (reserved) await moveKit(tx, actor, reserved, "AVAILABLE", "Troca de kit na entrega", { reservationId: r.id });
        await tx.reservationKit.create({
          data: { shopId: actor.shopId, reservationId: r.id, kitId: scanned.id, activeKitId: scanned.id, activeReservationId: r.id },
        });
      } else if (scanned.status !== "RESERVED") {
        throw new OpError("KIT_NOT_AVAILABLE");
      }
      await moveKit(tx, actor, kit, "HANDED_OVER", `Entregue ao cliente (encomenda ${r.orderName})`, { reservationId: r.id });
      await tx.reservation.update({ where: { id: r.id }, data: { status: "HANDED_OVER", handedOverAt: new Date() } });
      await tx.partnerOperation.create({
        data: { shopId: actor.shopId, partnerId: actor.partnerId, kind: "HANDOVER", idempotencyKey: key, reservationId: r.id, kitId: kit.id, actorRef: actor.actorRef },
      });
      return { status: "done", serial: kit.serial } as OpOutcome;
    });
  } catch (e) {
    if (isKeyViolation(e, "idempotencyKey")) return { status: "duplicate", serial: parsed?.serial ?? "" };
    if (isUniqueViolation(e)) throw new OpError("KIT_NOT_AVAILABLE"); // corrida noutro recurso (ex.: kit)
    throw e;
  }
}

/** Passo 1 da devolução: kit recebido no ponto que o entregou. Fica "Devolução recebida" (nunca disponível já). */
export async function receiveReturn(
  db: PrismaClient,
  actor: PartnerActor,
  input: { kitRef: unknown; idempotencyKey: unknown },
): Promise<OpOutcome> {
  const key = requireKey(input.idempotencyKey);
  const parsed = parseKitRef(input.kitRef);
  if (!parsed) throw new OpError("INVALID_KIT_ID");
  if (await priorOperation(db, actor.shopId, key)) return { status: "duplicate", serial: parsed.serial };
  try {
    return await db.$transaction(async (tx) => {
      const kit = await lockKitBySerial(tx, actor.shopId, parsed.serial);
      if (!kit || kit.partnerId !== actor.partnerId) throw new OpError("KIT_NOT_AVAILABLE");
      if (kit.status !== "HANDED_OVER") throw new OpError("KIT_NOT_AVAILABLE");
      const binding = await tx.reservationKit.findUnique({ where: { activeKitId: kit.id } });
      if (!binding) throw new OpError("INVALID_STATE");
      const r = await lockReservation(tx, actor.shopId, binding.reservationId, actor.partnerId);
      if (!r || r.status !== "HANDED_OVER") throw new OpError("INVALID_STATE");
      await releaseBinding(tx, binding.id);
      await moveKit(tx, actor, kit, "RETURN_RECEIVED", `Devolvido pelo cliente (encomenda ${r.orderName})`, { reservationId: r.id });
      await tx.reservation.update({ where: { id: r.id }, data: { status: "RETURNED", returnedAt: new Date() } });
      await tx.partnerOperation.create({
        data: { shopId: actor.shopId, partnerId: actor.partnerId, kind: "RETURN_RECEIVED", idempotencyKey: key, reservationId: r.id, kitId: kit.id, actorRef: actor.actorRef },
      });
      return { status: "done", serial: kit.serial } as OpOutcome;
    });
  } catch (e) {
    if (isKeyViolation(e, "idempotencyKey")) return { status: "duplicate", serial: parsed.serial };
    if (isUniqueViolation(e)) throw new OpError("KIT_NOT_AVAILABLE"); // corrida noutro recurso (ex.: kit)
    throw e;
  }
}

/** Passo 2 da devolução: o parceiro começa a validar o kit recebido ("Em validação"). */
export async function startValidation(
  db: PrismaClient,
  actor: PartnerActor,
  input: { kitRef: unknown; idempotencyKey: unknown },
): Promise<OpOutcome> {
  const key = requireKey(input.idempotencyKey);
  const parsed = parseKitRef(input.kitRef);
  if (!parsed) throw new OpError("INVALID_KIT_ID");
  if (await priorOperation(db, actor.shopId, key)) return { status: "duplicate", serial: parsed.serial };
  try {
    return await db.$transaction(async (tx) => {
      const kit = await lockKitBySerial(tx, actor.shopId, parsed.serial);
      if (!kit || kit.partnerId !== actor.partnerId) throw new OpError("KIT_NOT_AVAILABLE");
      if (kit.status === "RETURNED_PENDING_INSPECTION") return { status: "duplicate", serial: kit.serial } as OpOutcome;
      if (kit.status !== "RETURN_RECEIVED") throw new OpError("KIT_NOT_AVAILABLE");
      await moveKit(tx, actor, kit, "RETURNED_PENDING_INSPECTION", "Validação iniciada");
      await tx.partnerOperation.create({
        data: { shopId: actor.shopId, partnerId: actor.partnerId, kind: "VALIDATION_STARTED", idempotencyKey: key, kitId: kit.id, actorRef: actor.actorRef },
      });
      return { status: "done", serial: kit.serial } as OpOutcome;
    });
  } catch (e) {
    if (isKeyViolation(e, "idempotencyKey")) return { status: "duplicate", serial: parsed.serial };
    if (isUniqueViolation(e)) throw new OpError("KIT_NOT_AVAILABLE");
    throw e;
  }
}

/** Passo 3 da devolução: validado -> disponível no stock; não conforme -> indisponível (motivo obrigatório). */
export async function inspectKit(
  db: PrismaClient,
  actor: PartnerActor,
  input: { kitRef: unknown; result: unknown; reason?: unknown; idempotencyKey: unknown },
): Promise<OpOutcome> {
  const key = requireKey(input.idempotencyKey);
  const parsed = parseKitRef(input.kitRef);
  if (!parsed) throw new OpError("INVALID_KIT_ID");
  const result = input.result === "OK" ? "OK" : input.result === "NOK" ? "NOK" : null;
  if (!result) throw new OpError("VALIDATION");
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  if (result === "NOK" && reason.length < 3) throw new OpError("VALIDATION", "motivo obrigatório");
  if (await priorOperation(db, actor.shopId, key)) return { status: "duplicate", serial: parsed.serial };
  try {
    return await db.$transaction(async (tx) => {
      const kit = await lockKitBySerial(tx, actor.shopId, parsed.serial);
      if (!kit || kit.partnerId !== actor.partnerId || kit.status !== "RETURNED_PENDING_INSPECTION") throw new OpError("KIT_NOT_AVAILABLE");
      await moveKit(
        tx,
        actor,
        kit,
        result === "OK" ? "AVAILABLE" : "UNAVAILABLE",
        result === "OK" ? "Validado: reposto em stock" : `Não conforme: ${reason}`,
      );
      if (result === "NOK") await tx.kit.update({ where: { id: kit.id }, data: { condition: "DAMAGED" } });
      await tx.partnerOperation.create({
        data: {
          shopId: actor.shopId,
          partnerId: actor.partnerId,
          kind: result === "OK" ? "INSPECTION_OK" : "INSPECTION_NOK",
          idempotencyKey: key,
          kitId: kit.id,
          actorRef: actor.actorRef,
          reason: reason || null,
        },
      });
      return { status: "done", serial: kit.serial } as OpOutcome;
    });
  } catch (e) {
    if (isKeyViolation(e, "idempotencyKey")) return { status: "duplicate", serial: parsed.serial };
    if (isUniqueViolation(e)) throw new OpError("KIT_NOT_AVAILABLE"); // corrida noutro recurso (ex.: kit)
    throw e;
  }
}
