// Testes obrigatórios de acesso/isolamento da Fase 1, ponta a ponta:
// pedido assinado -> biblioteca oficial (assinatura) -> guarda -> PostgreSQL real -> HTML Liquid.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { revokePartnerUser, setPartnerStatus } from "../../app/lib/admin.server";
import { seedDev } from "../../app/lib/seed.server";
import { renderKits, renderOrders } from "../../app/portal/pages.server";
import { errorPage, handlePortal, type PortalDeps, LAYOUT_NONE } from "../../app/portal/portal.server";
import { testDb, uniqueShop } from "../helpers/db";
import { authenticateWith, installSession, signedProxyRequest, TEST_SECRET } from "../helpers/proxy";

const db = testDb();
const SHOP = uniqueShop("rolevo");
const OTHER_SHOP = uniqueShop("intruso");
const C1 = "1001";
const C2 = "1002";
const C_NONE = "1003";
const gid = (n: string) => `gid://shopify/Customer/${n}`;

const state: { metafields: Record<string, string | null>; mode?: "ok" | "throw" | "http500" | "gqlerror" } = { metafields: {} };

function deps(allowed = SHOP): PortalDeps {
  return { db, allowedShopDomain: allowed, authenticateProxy: authenticateWith(state), formSecret: "test-form-secret" };
}
const summary = (req: Request, d = deps()) => handlePortal(req, d, (ctx, url) => renderOrders(db, ctx, url));
const kits = (req: Request, d = deps()) => handlePortal(req, d, (ctx, url) => renderKits(db, ctx, url));
const catchAll = (req: Request) => handlePortal(req, deps(), async (ctx) => errorPage(404, ctx.correlationId));

let actor: { shopId: string; staffUserId: string; correlationId: string };

beforeAll(async () => {
  await seedDev(db, { shopDomain: SHOP, partner01CustomerGid: gid(C1), partner02CustomerGid: gid(C2) });
  await db.shop.create({ data: { domain: OTHER_SHOP } });
  await installSession(SHOP);
  await installSession(OTHER_SHOP);
  const shop = await db.shop.findUniqueOrThrow({ where: { domain: SHOP } });
  actor = { shopId: shop.id, staffUserId: "42", correlationId: "test" };
});
afterAll(() => db.$disconnect());
beforeEach(() => {
  state.mode = "ok";
  state.metafields = { [gid(C1)]: "PT-TESTE-01", [gid(C2)]: "PT-TESTE-02", [gid(C_NONE)]: "PT-TESTE-01" };
});

describe("acesso ao portal", () => {
  it("cliente 01 vê o resumo do seu parceiro, sem cache", async () => {
    const res = await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C1 }));
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/liquid");
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(body).toContain("Parceiro Teste 01");
    expect(body).toContain("Pedidos para entrega"); // página inicial = pedidos do próprio ponto
    expect(body).not.toContain("Parceiro Teste 02");
  });

  it("visitante sem login: 401, sem dados", async () => {
    const res = await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: "" }));
    const body = await res.text();
    expect(res.status).toBe(401);
    expect(body).not.toContain("Parceiro Teste");
  });

  it("assinatura inválida (cliente alterado depois de assinar): 400", async () => {
    const res = await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C2, tamper: true }));
    expect(res.status).toBe(400);
  });

  it("assinatura com segredo errado: 400", async () => {
    const res = await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C1, secret: "outro" }));
    expect(res.status).toBe(400);
  });

  it("pedido assinado antigo (replay > 90 s): 400", async () => {
    const res = await summary(
      signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C1, timestamp: Math.floor(Date.now() / 1000) - 600 }),
    );
    expect(res.status).toBe(400);
  });

  it("parâmetro de cliente duplicado: 400", async () => {
    const req = signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C1 });
    const url = new URL(req.url);
    url.searchParams.append("logged_in_customer_id", C2);
    expect((await summary(new Request(url))).status).toBe(400);
  });

  it("loja errada (assinatura válida, instalação noutra loja): 403", async () => {
    const res = await summary(signedProxyRequest("/proxy/parceiros", { shop: OTHER_SHOP, customerId: C1 }));
    expect(res.status).toBe(403);
  });

  it("loja sem instalação/sessão: 401", async () => {
    const res = await summary(signedProxyRequest("/proxy/parceiros", { shop: uniqueShop("semsessao"), customerId: C1 }));
    expect(res.status).toBe(401);
  });

  it("cliente sem associação no BO (mesmo com metacampo): 403", async () => {
    expect((await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C_NONE }))).status).toBe(403);
  });

  it("metacampo ausente: 403", async () => {
    state.metafields[gid(C1)] = null;
    expect((await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C1 }))).status).toBe(403);
  });

  it("metacampo inválido: 403", async () => {
    state.metafields[gid(C1)] = "pt teste 01 {{x}}";
    expect((await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C1 }))).status).toBe(403);
  });

  it("alteração do metacampo para outro parceiro revoga o acesso: 403", async () => {
    state.metafields[gid(C1)] = "PT-TESTE-02";
    const res = await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C1 }));
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("Parceiro Teste 02");
  });

  it.each(["throw", "http500", "gqlerror"] as const)("Shopify indisponível (%s): 503, sem fallback", async (mode) => {
    state.mode = mode;
    const res = await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C1 }));
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("Parceiro Teste");
  });

  it("POST é recusado (405) antes de qualquer processamento", async () => {
    const res = await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C1, method: "POST" }));
    expect(res.status).toBe(405);
  });

  it("rota inexistente: 404 só depois de autenticar (visitante recebe 401)", async () => {
    expect((await catchAll(signedProxyRequest("/proxy/parceiros/x", { shop: SHOP, customerId: C1 }))).status).toBe(404);
    expect((await catchAll(signedProxyRequest("/proxy/parceiros/x", { shop: SHOP, customerId: "" }))).status).toBe(401);
  });
});

describe("isolamento entre parceiros", () => {
  it("cliente 01 lista apenas os kits do parceiro 01", async () => {
    const body = await (await kits(signedProxyRequest("/proxy/parceiros/kits", { shop: SHOP, customerId: C1 }))).text();
    expect(body).toContain("TEST-P01-001");
    expect(body).toContain("TEST-P01-003");
    expect(body).not.toContain("TEST-P02");
  });

  it("cliente 01 pesquisa série do parceiro 02 por URL: sem resultados, sem fuga", async () => {
    const res = await kits(
      signedProxyRequest("/proxy/parceiros/kits", { shop: SHOP, customerId: C1, extra: { q: "TEST-P02-001" } }),
    );
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).toContain("Sem resultados.");
    // o termo pesquisado reaparece apenas na caixa de pesquisa; nenhuma linha de resultado
    expect(body).not.toMatch(/<td>TEST-P02/);
    expect(body.match(/TEST-P02/g)).toHaveLength(1);
  });

  it("parâmetros forjados (partner_id, shop) não mudam o contexto", async () => {
    const p2 = await db.partner.findFirstOrThrow({ where: { code: "PT-TESTE-02", shop: { domain: SHOP } } });
    const res = await kits(
      signedProxyRequest("/proxy/parceiros/kits", {
        shop: SHOP,
        customerId: C1,
        extra: { partner_id: p2.id, partnerId: p2.id, location_id: "gid://shopify/Location/1" },
      }),
    );
    const body = await res.text();
    expect(body).toContain("TEST-P01-001");
    expect(body).not.toContain("TEST-P02");
  });

  it("valores maliciosos na pesquisa são rejeitados/escapados", async () => {
    const res = await kits(
      signedProxyRequest("/proxy/parceiros/kits", { shop: SHOP, customerId: C1, extra: { q: "{{ shop }}<script>", estado: "DROP" } }),
    );
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).not.toContain("<script>");
    expect(body).not.toContain("{{ shop }}");
  });
});

describe("revogação imediata", () => {
  it("nome com sintaxe Liquid é escapado na resposta", async () => {
    const p1 = await db.partner.findFirstOrThrow({ where: { code: "PT-TESTE-01", shop: { domain: SHOP } } });
    await db.partner.update({ where: { id: p1.id }, data: { publicName: "Ponto {{ shop.name }} {% layout none %}" } });
    const body = await (await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C1 }))).text();
    // A única diretiva Liquid é a da própria app, na primeira posição; nenhuma vem dos dados.
    expect(body.startsWith(LAYOUT_NONE)).toBe(true);
    const rest = body.slice(LAYOUT_NONE.length);
    expect(rest).not.toContain("{{");
    expect(rest).not.toContain("{%");
    await db.partner.update({ where: { id: p1.id }, data: { publicName: "Parceiro Teste 01" } });
  });

  it("suspensão do parceiro nega acesso; reativação repõe", async () => {
    const p1 = await db.partner.findFirstOrThrow({ where: { code: "PT-TESTE-01", shop: { domain: SHOP } } });
    await setPartnerStatus(db, actor, { partnerId: p1.id, status: "SUSPENDED", reason: "teste" });
    expect((await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C1 }))).status).toBe(403);
    await setPartnerStatus(db, actor, { partnerId: p1.id, status: "ACTIVE", reason: "teste" });
    expect((await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C1 }))).status).toBe(200);
  });

  it("revogação da associação nega o acesso no pedido seguinte", async () => {
    const pu = await db.partnerUser.findFirstOrThrow({ where: { customerGid: gid(C2), shop: { domain: SHOP } } });
    expect((await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C2 }))).status).toBe(200);
    await revokePartnerUser(db, actor, { partnerUserId: pu.id, reason: "teste" });
    expect((await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C2 }))).status).toBe(403);
  });

  it("loja desinstalada: acesso negado", async () => {
    const shop = await db.shop.findUniqueOrThrow({ where: { domain: SHOP } });
    await db.shop.update({ where: { id: shop.id }, data: { uninstalledAt: new Date() } });
    expect((await summary(signedProxyRequest("/proxy/parceiros", { shop: SHOP, customerId: C1 }))).status).toBe(401);
    await db.shop.update({ where: { id: shop.id }, data: { uninstalledAt: null } });
  });
});

it("segredo de teste não é o de produção", () => {
  expect(TEST_SECRET).toContain("not-real");
});
