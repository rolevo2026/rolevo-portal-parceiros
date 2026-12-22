import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AdminDenied, AdminInputError, addPartnerUser, authorizeAdmin, checkMetafields, createPartner,
} from "../../app/lib/admin.server";
import { grantAdmin, seedDev } from "../../app/lib/seed.server";
import { partnerKits, partnerSummary } from "../../app/lib/partner-data.server";
import { testDb, uniqueShop } from "../helpers/db";

const db = testDb();
const SHOP = uniqueShop("integridade");
const SHOP_B = uniqueShop("outra");
let shopId = "";
let shopBId = "";

beforeAll(async () => {
  await seedDev(db, { shopDomain: SHOP, partner01CustomerGid: "gid://shopify/Customer/2001" });
  await seedDev(db, { shopDomain: SHOP_B });
  shopId = (await db.shop.findUniqueOrThrow({ where: { domain: SHOP } })).id;
  shopBId = (await db.shop.findUniqueOrThrow({ where: { domain: SHOP_B } })).id;
});
afterAll(() => db.$disconnect());

describe("seeds", () => {
  it("são idempotentes (2.ª execução não duplica kits, utilizadores nem auditoria)", async () => {
    const count = async () => ({
      partners: await db.partner.count({ where: { shopId } }),
      kits: await db.kit.count({ where: { shopId } }),
      users: await db.partnerUser.count({ where: { shopId } }),
      audit: await db.auditLog.count({ where: { shopId } }),
    });
    const before = await count();
    await seedDev(db, { shopDomain: SHOP, partner01CustomerGid: "gid://shopify/Customer/2001" });
    expect(await count()).toEqual(before);
    expect(before).toMatchObject({ partners: 2, kits: 6, users: 1 });
  });

  it("todas as séries de seed são de teste", async () => {
    const kits = await db.kit.findMany({ where: { shopId } });
    expect(kits.every((k) => k.isTest && k.serial.startsWith("TEST-"))).toBe(true);
  });
});

describe("constraints na base de dados", () => {
  it("auditoria é append-only (UPDATE, DELETE e TRUNCATE falham)", async () => {
    const row = await db.auditLog.findFirstOrThrow({ where: { shopId } });
    await expect(db.auditLog.update({ where: { id: row.id }, data: { reason: "x" } })).rejects.toThrow();
    await expect(db.auditLog.delete({ where: { id: row.id } })).rejects.toThrow();
    await expect(db.$executeRawUnsafe('TRUNCATE "AuditLog" CASCADE')).rejects.toThrow();
  });

  it("série TEST- não pode ser marcada como real, e real não pode ser de teste", async () => {
    await expect(db.kit.create({ data: { shopId, model: "m", serial: "TEST-X-001", isTest: false } })).rejects.toThrow();
    await expect(db.kit.create({ data: { shopId, model: "m", serial: "00001", isTest: true } })).rejects.toThrow();
  });

  it("série duplicada na mesma loja é rejeitada", async () => {
    await expect(db.kit.create({ data: { shopId, model: "m", serial: "TEST-P01-001", isTest: true } })).rejects.toThrow();
  });

  it("kit não pode ser atribuído a parceiro de outra loja", async () => {
    const pB = await db.partner.findFirstOrThrow({ where: { shopId: shopBId } });
    await expect(
      db.kit.create({ data: { shopId, partnerId: pB.id, model: "m", serial: "TEST-X-999", isTest: true } }),
    ).rejects.toThrow();
    const k = await db.kit.findFirstOrThrow({ where: { shopId } });
    await expect(db.kit.update({ where: { id: k.id }, data: { partnerId: pB.id } })).rejects.toThrow();
  });

  it("associação não pode apontar para parceiro de outra loja (FK composta)", async () => {
    const pB = await db.partner.findFirstOrThrow({ where: { shopId: shopBId } });
    await expect(
      db.partnerUser.create({ data: { shopId, partnerId: pB.id, customerGid: "gid://shopify/Customer/7", createdBy: "t" } }),
    ).rejects.toThrow();
  });

  it("formato de GID de cliente é validado na BD", async () => {
    const p = await db.partner.findFirstOrThrow({ where: { shopId } });
    await expect(
      db.partnerUser.create({ data: { shopId, partnerId: p.id, customerGid: "cliente@exemplo.pt", createdBy: "t" } }),
    ).rejects.toThrow();
  });
});

describe("consultas do parceiro filtram por loja e parceiro", () => {
  it("contagens e listagem nunca incluem outro parceiro", async () => {
    const [p1, p2] = await db.partner.findMany({ where: { shopId }, orderBy: { code: "asc" } });
    const s = await partnerSummary(db, { shopId, partnerId: p1.id });
    expect(s.total).toBe(3);
    const list = await partnerKits(db, { shopId, partnerId: p1.id }, { q: "P02" });
    expect(list).toHaveLength(0);
    const own = await partnerKits(db, { shopId, partnerId: p2.id }, {});
    expect(own.map((k) => k.serial)).toEqual(["TEST-P02-001", "TEST-P02-002", "TEST-P02-003"]);
  });

  it("partnerId de outra loja não devolve nada", async () => {
    const pB = await db.partner.findFirstOrThrow({ where: { shopId: shopBId } });
    expect(await partnerKits(db, { shopId, partnerId: pB.id }, {})).toHaveLength(0);
  });
});

describe("administração", () => {
  it("autorização exige AdminGrant ativo, loja certa e ID de staff válido", async () => {
    await expect(authorizeAdmin(db, SHOP, "555", SHOP, "c")).rejects.toBeInstanceOf(AdminDenied);
    await grantAdmin(db, SHOP, "555", "cli:teste");
    await expect(authorizeAdmin(db, SHOP, "555", SHOP, "c")).resolves.toMatchObject({ shopId, staffUserId: "555" });
    await expect(authorizeAdmin(db, SHOP, "555", SHOP_B, "c")).rejects.toBeInstanceOf(AdminDenied);
    await expect(authorizeAdmin(db, SHOP, undefined, SHOP, "c")).rejects.toBeInstanceOf(AdminDenied);
    await expect(authorizeAdmin(db, SHOP, "a@b.pt", SHOP, "c")).rejects.toBeInstanceOf(AdminDenied);
    await db.adminGrant.updateMany({ where: { shopId, staffUserId: "555" }, data: { status: "REVOKED" } });
    await expect(authorizeAdmin(db, SHOP, "555", SHOP, "c")).rejects.toBeInstanceOf(AdminDenied);
  });

  it("criar parceiro valida dados e regista auditoria na mesma transação", async () => {
    const actor = { shopId, staffUserId: "555", correlationId: "corr-1" };
    await expect(createPartner(db, actor, { code: "x", publicName: "" })).rejects.toBeInstanceOf(AdminInputError);
    const p = await createPartner(db, actor, {
      code: "pt-lis-01", publicName: "Loja Lisboa", addressLine1: "Rua A, 1", postalCode: "1000-001",
      city: "Lisboa", countryCode: "pt", latitude: "38,72", longitude: "-9.14",
    });
    expect(p.code).toBe("PT-LIS-01");
    const a = await db.auditLog.findFirstOrThrow({ where: { resourceId: p.id } });
    expect(a).toMatchObject({ action: "partner.created", actorRef: "staff:555", correlationId: "corr-1" });
  });

  it("cliente não pode ficar associado a dois parceiros", async () => {
    const actor = { shopId, staffUserId: "555", correlationId: "c" };
    const p2 = await db.partner.findFirstOrThrow({ where: { shopId, code: "PT-TESTE-02" } });
    await expect(
      addPartnerUser(db, actor, { partnerId: p2.id, customerGid: "2001", reason: "teste" }),
    ).rejects.toBeInstanceOf(AdminInputError);
    const pu = await addPartnerUser(db, actor, { partnerId: p2.id, customerGid: "2002", reason: "teste" });
    expect(pu.customerGid).toBe("gid://shopify/Customer/2002");
  });

  it("verificação do metacampo classifica corretamente", async () => {
    const gql = async () =>
      Response.json({
        data: {
          nodes: [
            { id: "gid://shopify/Customer/1", metafield: { value: "PT-A" } },
            { id: "gid://shopify/Customer/2", metafield: { value: "PT-B" } },
            { id: "gid://shopify/Customer/3", metafield: null },
            null,
          ],
        },
      });
    const r = await checkMetafields(gql, [
      { id: "a", customerGid: "gid://shopify/Customer/1", partnerCode: "PT-A" },
      { id: "b", customerGid: "gid://shopify/Customer/2", partnerCode: "PT-A" },
      { id: "c", customerGid: "gid://shopify/Customer/3", partnerCode: "PT-A" },
      { id: "d", customerGid: "gid://shopify/Customer/4", partnerCode: "PT-A" },
    ]);
    expect(r).toEqual({ a: "OK", b: "MISMATCH", c: "MISSING", d: "CUSTOMER_NOT_FOUND" });
    const fail = await checkMetafields(async () => { throw new Error("x"); }, [
      { id: "a", customerGid: "gid://shopify/Customer/1", partnerCode: "PT-A" },
    ]);
    expect(fail).toEqual({ a: "ERROR" });
  });
});
