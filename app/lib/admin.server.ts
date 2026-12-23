// Administração ROLEVO: autorização própria (AdminGrant) e operações auditadas.
// A sessão do admin Shopify só prova que é staff da loja; a permissão vem da tabela AdminGrant.
// Nunca se concede administração por email, parâmetro ou conta de cliente.
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { CODE_RE, PARTNER_METAFIELD } from "./partner-auth.server";

export class AdminDenied extends Error {}
export class AdminInputError extends Error {
  constructor(readonly issues: string[]) {
    super("invalid input");
  }
}

export interface AdminActor {
  shopId: string;
  staffUserId: string;
  correlationId: string;
}

export async function authorizeAdmin(
  db: PrismaClient,
  shopDomain: string,
  staffUserId: string | undefined,
  allowedShopDomain: string,
  correlationId: string,
): Promise<AdminActor> {
  if (shopDomain !== allowedShopDomain) throw new AdminDenied("shop");
  if (!staffUserId || !/^[0-9]{1,20}$/.test(staffUserId)) throw new AdminDenied("staff");
  const shop = await db.shop.findUnique({ where: { domain: shopDomain } });
  if (!shop || shop.uninstalledAt) throw new AdminDenied("shop");
  const grant = await db.adminGrant.findUnique({
    where: { shopId_staffUserId: { shopId: shop.id, staffUserId } },
  });
  if (!grant || grant.status !== "ACTIVE") throw new AdminDenied("grant");
  return { shopId: shop.id, staffUserId, correlationId };
}

function audit(
  tx: Prisma.TransactionClient,
  actor: AdminActor,
  action: string,
  resourceType: string,
  resourceId: string,
  before: unknown,
  after: unknown,
  reason?: string,
) {
  return tx.auditLog.create({
    data: {
      shopId: actor.shopId,
      actorType: "ADMIN",
      actorRef: `staff:${actor.staffUserId}`,
      action,
      resourceType,
      resourceId,
      before: before === null ? undefined : (before as Prisma.InputJsonValue),
      after: after === null ? undefined : (after as Prisma.InputJsonValue),
      reason,
      correlationId: actor.correlationId,
    },
  });
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw new AdminInputError(r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  return r.data;
}

const optText = (max: number) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(max).optional());
const optCoord = (min: number, max: number) =>
  z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : Number(String(v).replace(",", "."))),
    z.number().min(min).max(max).optional(),
  );

export const partnerInputSchema = z.object({
  code: z.string().trim().toUpperCase().regex(CODE_RE, "código: A-Z, 0-9 e hífen (3-40)"),
  publicName: z.string().trim().min(2).max(120),
  addressLine1: z.string().trim().min(3).max(200),
  addressLine2: optText(200),
  postalCode: z.string().trim().min(3).max(16),
  city: z.string().trim().min(2).max(80),
  countryCode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
  latitude: optCoord(-90, 90),
  longitude: optCoord(-180, 180),
  publicPhone: optText(40),
  pickupInstructions: optText(1000),
  internalNotes: optText(2000),
  contactEmail: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().toLowerCase().email("email de contacto inválido").max(200).optional(),
  ),
  operatedByRolevo: z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean()).optional(),
  /** Ponto de levantamento visível no seletor do carrinho (isPublic + acceptsReservations). */
  pickupPoint: z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean()).optional(),
});

const updatePartnerSchema = partnerInputSchema.omit({ code: true }).extend({ partnerId: z.string().uuid(), reason: z.string().trim().min(3).max(500) });

/** Edição de dados do parceiro (o código não muda: está nos metacampos dos clientes e nos QR). */
export async function updatePartner(db: PrismaClient, actor: AdminActor, input: unknown) {
  const { partnerId, reason, ...data } = parse(updatePartnerSchema, input);
  if ((data.latitude === undefined) !== (data.longitude === undefined)) {
    throw new AdminInputError(["coordenadas: indicar latitude e longitude, ou nenhuma"]);
  }
  return db.$transaction(async (tx) => {
    const p = await tx.partner.findFirst({ where: { id: partnerId, shopId: actor.shopId } });
    if (!p) throw new AdminInputError(["parceiro inexistente"]);
    const { pickupPoint, ...rest } = data;
    const normalized = {
      ...rest,
      addressLine2: data.addressLine2 ?? null,
      latitude: data.latitude ?? null,
      longitude: data.longitude ?? null,
      publicPhone: data.publicPhone ?? null,
      pickupInstructions: data.pickupInstructions ?? null,
      internalNotes: data.internalNotes ?? null,
      contactEmail: data.contactEmail ?? null,
      operatedByRolevo: data.operatedByRolevo ?? false,
      isPublic: pickupPoint ?? false,
      acceptsReservations: pickupPoint ?? false,
    };
    const updated = await tx.partner.update({ where: { id: p.id }, data: normalized });
    await audit(tx, actor, "partner.updated", "Partner", p.id, null, { fields: Object.keys(data) }, reason);
    return updated;
  });
}

const mappingSchema = z.object({
  variantId: z.preprocess(
    (v) => (typeof v === "string" && /^[0-9]+$/.test(v.trim()) ? `gid://shopify/ProductVariant/${v.trim()}` : v),
    z.string().trim().regex(/^gid:\/\/shopify\/ProductVariant\/[1-9][0-9]{0,19}$/, "ID de variante inválido"),
  ),
  productId: z.preprocess(
    (v) => (typeof v === "string" && /^[0-9]+$/.test(v.trim()) ? `gid://shopify/Product/${v.trim()}` : v),
    z.string().trim().regex(/^gid:\/\/shopify\/Product\/[1-9][0-9]{0,19}$/, "ID de produto inválido"),
  ),
  kitModel: z.string().trim().min(2).max(80),
});

/** Associa uma variante Shopify a um modelo de kit (só estas linhas geram pedidos de entrega). */
export async function upsertProductMapping(db: PrismaClient, actor: AdminActor, input: unknown) {
  const d = parse(mappingSchema, input);
  return db.$transaction(async (tx) => {
    const m = await tx.productMapping.upsert({
      where: { shopId_variantGid: { shopId: actor.shopId, variantGid: d.variantId } },
      create: { shopId: actor.shopId, variantGid: d.variantId, productGid: d.productId, kitModel: d.kitModel },
      update: { productGid: d.productId, kitModel: d.kitModel, active: true },
    });
    await audit(tx, actor, "product_mapping.upserted", "ProductMapping", m.id, null, d);
    return m;
  });
}

export async function deactivateProductMapping(db: PrismaClient, actor: AdminActor, mappingId: unknown) {
  const id = z.string().uuid().safeParse(mappingId);
  if (!id.success) throw new AdminInputError(["mapeamento inválido"]);
  return db.$transaction(async (tx) => {
    const m = await tx.productMapping.findFirst({ where: { id: id.data, shopId: actor.shopId } });
    if (!m) throw new AdminInputError(["mapeamento inexistente"]);
    await tx.productMapping.update({ where: { id: m.id }, data: { active: false } });
    await audit(tx, actor, "product_mapping.deactivated", "ProductMapping", m.id, null, null);
  });
}

/** Ator para as operações de stock/pedidos a partir da administração. */
export function adminOpActor(actor: AdminActor) {
  return { shopId: actor.shopId, actorType: "ADMIN" as const, actorRef: `staff:${actor.staffUserId}`, correlationId: actor.correlationId };
}

export async function createPartner(db: PrismaClient, actor: AdminActor, input: unknown) {
  const data = parse(partnerInputSchema, input);
  if ((data.latitude === undefined) !== (data.longitude === undefined)) {
    throw new AdminInputError(["coordenadas: indicar latitude e longitude, ou nenhuma"]);
  }
  return db.$transaction(async (tx) => {
    const { pickupPoint, ...fields } = data;
    const p = await tx.partner.create({
      data: { ...fields, isPublic: pickupPoint ?? false, acceptsReservations: pickupPoint ?? false, shopId: actor.shopId, status: "ACTIVE" },
    });
    await audit(tx, actor, "partner.created", "Partner", p.id, null, { code: p.code, publicName: p.publicName });
    return p;
  });
}

const statusSchema = z.object({
  partnerId: z.string().uuid(),
  status: z.enum(["ACTIVE", "SUSPENDED"]),
  reason: z.string().trim().min(3).max(500),
});

export async function setPartnerStatus(db: PrismaClient, actor: AdminActor, input: unknown) {
  const { partnerId, status, reason } = parse(statusSchema, input);
  return db.$transaction(async (tx) => {
    const p = await tx.partner.findFirst({ where: { id: partnerId, shopId: actor.shopId } });
    if (!p) throw new AdminInputError(["parceiro inexistente"]);
    if (p.status === status) return p;
    const updated = await tx.partner.update({ where: { id: p.id }, data: { status } });
    await audit(tx, actor, "partner.status_changed", "Partner", p.id, { status: p.status }, { status }, reason);
    return updated;
  });
}

const customerGidSchema = z.preprocess(
  (v) => (typeof v === "string" && /^[0-9]+$/.test(v.trim()) ? `gid://shopify/Customer/${v.trim()}` : v),
  z.string().trim().regex(/^gid:\/\/shopify\/Customer\/[1-9][0-9]{0,19}$/, "ID de cliente Shopify inválido"),
);

const addUserSchema = z.object({
  partnerId: z.string().uuid(),
  customerGid: customerGidSchema,
  role: z.enum(["OPERATOR", "MANAGER"]).default("OPERATOR"),
  reason: z.string().trim().min(3).max(500),
});

/** Associa um cliente Shopify a um parceiro. Reativa se existir revogada para o MESMO parceiro. */
export async function addPartnerUser(db: PrismaClient, actor: AdminActor, input: unknown) {
  const { partnerId, customerGid, role, reason } = parse(addUserSchema, input);
  return db.$transaction(async (tx) => {
    const partner = await tx.partner.findFirst({ where: { id: partnerId, shopId: actor.shopId } });
    if (!partner) throw new AdminInputError(["parceiro inexistente"]);
    const existing = await tx.partnerUser.findUnique({
      where: { shopId_customerGid: { shopId: actor.shopId, customerGid } },
    });
    if (existing && existing.partnerId !== partnerId) {
      throw new AdminInputError(["este cliente já está associado a outro parceiro; revogue e trate essa associação primeiro"]);
    }
    if (existing && existing.status === "ACTIVE") throw new AdminInputError(["associação já ativa"]);
    const pu = existing
      ? await tx.partnerUser.update({ where: { id: existing.id }, data: { status: "ACTIVE", role, revokedAt: null } })
      : await tx.partnerUser.create({
          data: { shopId: actor.shopId, partnerId, customerGid, role, createdBy: `staff:${actor.staffUserId}` },
        });
    await audit(tx, actor, existing ? "partner_user.reactivated" : "partner_user.created", "PartnerUser", pu.id,
      existing ? { status: existing.status } : null, { partnerId, customerGid, role, status: "ACTIVE" }, reason);
    return pu;
  });
}

const revokeSchema = z.object({ partnerUserId: z.string().uuid(), reason: z.string().trim().min(3).max(500) });

export async function revokePartnerUser(db: PrismaClient, actor: AdminActor, input: unknown) {
  const { partnerUserId, reason } = parse(revokeSchema, input);
  return db.$transaction(async (tx) => {
    const pu = await tx.partnerUser.findFirst({ where: { id: partnerUserId, shopId: actor.shopId } });
    if (!pu) throw new AdminInputError(["associação inexistente"]);
    if (pu.status === "REVOKED") return pu;
    const updated = await tx.partnerUser.update({
      where: { id: pu.id },
      data: { status: "REVOKED", revokedAt: new Date() },
    });
    await audit(tx, actor, "partner_user.revoked", "PartnerUser", pu.id, { status: "ACTIVE" }, { status: "REVOKED" }, reason);
    return updated;
  });
}

export type MetafieldCheck = "OK" | "MISSING" | "MISMATCH" | "INVALID" | "CUSTOMER_NOT_FOUND" | "ERROR";

/** Leitura apenas: compara o metacampo rolevo.partner_id de cada cliente com a associação no BO. */
export async function checkMetafields(
  graphql: (q: string, o?: { variables?: Record<string, unknown> }) => Promise<Response>,
  users: { id: string; customerGid: string; partnerCode: string }[],
): Promise<Record<string, MetafieldCheck>> {
  const out: Record<string, MetafieldCheck> = {};
  if (users.length === 0) return out;
  try {
    const res = await graphql(
      `#graphql
      query RolevoCheckPartnerMetafields($ids: [ID!]!) {
        nodes(ids: $ids) { ... on Customer { id metafield(namespace: "${PARTNER_METAFIELD.namespace}", key: "${PARTNER_METAFIELD.key}") { value } } }
      }`,
      { variables: { ids: users.map((u) => u.customerGid) } },
    );
    const body: any = await res.json();
    if (!res.ok || body?.errors?.length) throw new Error("graphql");
    const byId = new Map<string, any>((body.data?.nodes ?? []).filter(Boolean).map((n: any) => [n.id, n]));
    for (const u of users) {
      const node = byId.get(u.customerGid);
      const v = node?.metafield?.value;
      out[u.id] = !node ? "CUSTOMER_NOT_FOUND" : v == null || v === "" ? "MISSING" : !CODE_RE.test(v) ? "INVALID" : v === u.partnerCode ? "OK" : "MISMATCH";
    }
  } catch {
    for (const u of users) out[u.id] = "ERROR";
  }
  return out;
}

export async function networkStock(db: PrismaClient, shopId: string) {
  const rows = await db.kit.groupBy({ by: ["partnerId", "status"], where: { shopId }, _count: { _all: true } });
  return rows.map((r) => ({ partnerId: r.partnerId, status: r.status, count: r._count._all }));
}
