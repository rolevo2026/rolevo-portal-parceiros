// Consultas do portal. TODAS filtram por shopId + partnerId vindos do PartnerContext
// autenticado; nenhum identificador do browser é usado como autorização.
import type { KitStatus, PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { PartnerContext } from "./partner-auth.server";

import { KIT_STATUSES } from "./labels";
export { KIT_STATUSES };

type Scope = Pick<PartnerContext, "shopId" | "partnerId">;

export async function partnerSummary(db: PrismaClient, ctx: Scope) {
  const rows = await db.kit.groupBy({
    by: ["status"],
    where: { shopId: ctx.shopId, partnerId: ctx.partnerId },
    _count: { _all: true },
  });
  const counts = Object.fromEntries(KIT_STATUSES.map((s) => [s, 0])) as Record<KitStatus, number>;
  for (const r of rows) counts[r.status] = r._count._all;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return { counts, total };
}

export const kitQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .toUpperCase()
    .max(40)
    .regex(/^[A-Z0-9-]*$/)
    .optional()
    .catch(undefined),
  status: z.enum(KIT_STATUSES as [KitStatus, ...KitStatus[]]).optional().catch(undefined),
});
export type KitQuery = z.infer<typeof kitQuerySchema>;

export const KIT_PAGE_SIZE = 100;

export async function partnerKits(db: PrismaClient, ctx: Scope, query: KitQuery) {
  return db.kit.findMany({
    where: {
      shopId: ctx.shopId,
      partnerId: ctx.partnerId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.q ? { OR: [{ serial: { contains: query.q } }, { label: { contains: query.q } }] } : {}),
    },
    orderBy: { serial: "asc" },
    take: KIT_PAGE_SIZE,
    select: { serial: true, label: true, model: true, status: true, condition: true, isTest: true, updatedAt: true },
  });
}

// --- Fase 2 ---------------------------------------------------------------------------------

export async function partnerOrders(db: PrismaClient, ctx: Scope) {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const [ready, delivered] = await Promise.all([
    db.reservation.findMany({
      where: { shopId: ctx.shopId, partnerId: ctx.partnerId, status: "READY_FOR_HANDOVER" },
      orderBy: { createdAt: "asc" },
      take: 200,
      include: { bindings: { where: { active: true }, include: { kit: { select: { serial: true } } } } },
    }),
    db.reservation.findMany({
      where: { shopId: ctx.shopId, partnerId: ctx.partnerId, status: { in: ["HANDED_OVER", "RETURNED"] }, handedOverAt: { gte: since } },
      orderBy: { handedOverAt: "desc" },
      take: 100,
    }),
  ]);
  return { ready, delivered };
}

export async function partnerOrder(db: PrismaClient, ctx: Scope, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  return db.reservation.findFirst({
    where: { id, shopId: ctx.shopId, partnerId: ctx.partnerId },
    include: { bindings: { where: { active: true }, include: { kit: { select: { serial: true, status: true } } } } },
  });
}

export async function partnerReturnsQueue(db: PrismaClient, ctx: Scope) {
  const [withCustomer, kits] = await Promise.all([
    // Kits com clientes: pedidos entregues por ESTE ponto (a devolução é feita no mesmo canal)
    db.reservation.findMany({
      where: { shopId: ctx.shopId, partnerId: ctx.partnerId, status: "HANDED_OVER" },
      orderBy: [{ expectedReturnAt: "asc" }, { handedOverAt: "asc" }],
      take: 300,
      include: { bindings: { where: { active: true }, include: { kit: { select: { serial: true } } } } },
    }),
    db.kit.findMany({
      where: { shopId: ctx.shopId, partnerId: ctx.partnerId, status: { in: ["RETURN_RECEIVED", "RETURNED_PENDING_INSPECTION"] } },
      orderBy: { updatedAt: "asc" },
      take: 300,
      select: { serial: true, model: true, status: true, updatedAt: true },
    }),
  ]);
  return {
    withCustomer,
    received: kits.filter((k) => k.status === "RETURN_RECEIVED"),
    validating: kits.filter((k) => k.status === "RETURNED_PENDING_INSPECTION"),
  };
}

export async function partnerHistory(db: PrismaClient, ctx: Scope) {
  const rows = await db.stockMovement.findMany({
    where: { shopId: ctx.shopId, OR: [{ toPartnerId: ctx.partnerId }, { fromPartnerId: ctx.partnerId }] },
    orderBy: { occurredAt: "desc" },
    take: 100,
  });
  const kits = await db.kit.findMany({
    where: { shopId: ctx.shopId, id: { in: [...new Set(rows.map((r) => r.kitId))] } },
    select: { id: true, serial: true },
  });
  const serial = new Map(kits.map((k) => [k.id, k.serial]));
  return rows.map((r) => ({ ...r, serial: serial.get(r.kitId) ?? "—" }));
}

export async function partnerAlerts(db: PrismaClient, ctx: Scope) {
  const [unread, recent] = await Promise.all([
    db.notification.count({ where: { shopId: ctx.shopId, partnerId: ctx.partnerId, channel: "PORTAL", readAt: null } }),
    db.notification.findMany({
      where: { shopId: ctx.shopId, partnerId: ctx.partnerId, channel: "PORTAL" },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, title: true, createdAt: true, readAt: true, reservationId: true },
    }),
  ]);
  return { unread, recent };
}

export async function markAlertsRead(db: PrismaClient, ctx: Scope) {
  await db.notification.updateMany({
    where: { shopId: ctx.shopId, partnerId: ctx.partnerId, channel: "PORTAL", readAt: null },
    data: { readAt: new Date() },
  });
}

/** Contadores da navegação: pedidos por entregar e devoluções por tratar (recebidas + em validação). */
export async function partnerNavCounts(db: PrismaClient, ctx: Scope) {
  const [pedidos, devolucoes, comClientes] = await Promise.all([
    db.reservation.count({ where: { shopId: ctx.shopId, partnerId: ctx.partnerId, status: "READY_FOR_HANDOVER" } }),
    db.kit.count({ where: { shopId: ctx.shopId, partnerId: ctx.partnerId, status: { in: ["RETURN_RECEIVED", "RETURNED_PENDING_INSPECTION"] } } }),
    db.reservation.count({ where: { shopId: ctx.shopId, partnerId: ctx.partnerId, status: "HANDED_OVER" } }),
  ]);
  return { pedidos, devolucoes, comClientes };
}
