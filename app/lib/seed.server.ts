// Seeds de DESENVOLVIMENTO, idempotentes. Séries fictícias TEST-* (CHECK na BD impede
// que sejam marcadas como equipamento real). Os GID de clientes vêm de configuração privada.
import type { PrismaClient } from "@prisma/client";
import { newCorrelationId } from "./logger.server";

export interface SeedOptions {
  shopDomain: string;
  partner01CustomerGid?: string;
  partner02CustomerGid?: string;
  productGid?: string;
  variantGid?: string;
}

const PARTNERS = [
  { code: "PT-TESTE-01", publicName: "Parceiro Teste 01", n: "01", customerKey: "partner01CustomerGid" as const },
  { code: "PT-TESTE-02", publicName: "Parceiro Teste 02", n: "02", customerKey: "partner02CustomerGid" as const },
];

const GID_RE = /^gid:\/\/shopify\/Customer\/[1-9][0-9]{0,19}$/;

export async function seedDev(db: PrismaClient, opts: SeedOptions) {
  const correlationId = newCorrelationId();
  const shop = await db.shop.upsert({ where: { domain: opts.shopDomain }, create: { domain: opts.shopDomain }, update: {} });
  const summary = { partners: 0, kits: 0, users: 0, mappings: 0 };

  for (const def of PARTNERS) {
    const partner = await db.partner.upsert({
      where: { shopId_code: { shopId: shop.id, code: def.code } },
      create: {
        shopId: shop.id,
        code: def.code,
        publicName: def.publicName,
        addressLine1: "Morada de teste",
        postalCode: "0000-000",
        city: "Teste",
        countryCode: "PT",
        internalNotes: "Criado por seed de desenvolvimento",
      },
      update: {},
    });
    summary.partners++;
    for (let i = 1; i <= 3; i++) {
      const serial = `TEST-P${def.n}-${String(i).padStart(3, "0")}`;
      const existing = await db.kit.findUnique({ where: { shopId_serial: { shopId: shop.id, serial } } });
      if (!existing) {
        await db.$transaction([
          db.kit.create({
            data: { shopId: shop.id, partnerId: partner.id, model: "Balance Assistant Pro", serial, isTest: true, label: serial },
          }),
          db.auditLog.create({
            data: { shopId: shop.id, actorType: "SYSTEM", actorRef: "seed:dev", action: "kit.seeded",
              resourceType: "Kit", resourceId: serial, after: { partner: def.code }, correlationId },
          }),
        ]);
      }
      summary.kits++;
    }
    const gid = opts[def.customerKey];
    if (gid) {
      if (!GID_RE.test(gid)) throw new Error(`${def.customerKey} inválido`);
      await db.partnerUser.upsert({
        where: { shopId_customerGid: { shopId: shop.id, customerGid: gid } },
        create: { shopId: shop.id, partnerId: partner.id, customerGid: gid, createdBy: "seed:dev" },
        update: {}, // não altera associações existentes
      });
      summary.users++;
    }
  }

  if (opts.productGid && opts.variantGid) {
    await db.productMapping.upsert({
      where: { shopId_variantGid: { shopId: shop.id, variantGid: opts.variantGid } },
      create: { shopId: shop.id, productGid: opts.productGid, variantGid: opts.variantGid, kitModel: "Balance Assistant Pro" },
      update: {},
    });
    summary.mappings++;
  }
  return summary;
}

export async function grantAdmin(db: PrismaClient, shopDomain: string, staffUserId: string, grantedBy: string) {
  if (!/^[0-9]{1,20}$/.test(staffUserId)) throw new Error("staffUserId inválido");
  const shop = await db.shop.findUnique({ where: { domain: shopDomain } });
  if (!shop) throw new Error("Loja não registada. Instale a app primeiro.");
  return db.$transaction(async (tx) => {
    const g = await tx.adminGrant.upsert({
      where: { shopId_staffUserId: { shopId: shop.id, staffUserId } },
      create: { shopId: shop.id, staffUserId, grantedBy },
      update: { status: "ACTIVE", revokedAt: null },
    });
    await tx.auditLog.create({
      data: { shopId: shop.id, actorType: "SYSTEM", actorRef: grantedBy, action: "admin_grant.activated",
        resourceType: "AdminGrant", resourceId: g.id, after: { staffUserId }, correlationId: newCorrelationId() },
    });
    return g;
  });
}
