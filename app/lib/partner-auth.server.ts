// Autenticação e autorização do portal privado do parceiro (App Proxy).
// Princípio: falhar fechado. Qualquer dúvida, erro ou indisponibilidade => sem acesso.
// Não há cookies (o App Proxy remove-os) nem cache de autorização: cada pedido é validado.
import type { PartnerUserRole, PrismaClient } from "@prisma/client";
import { log } from "./logger.server";

export const PARTNER_METAFIELD = { namespace: "rolevo", key: "partner_id" } as const;
export const CODE_RE = /^[A-Z0-9][A-Z0-9-]{2,39}$/;
const CUSTOMER_ID_RE = /^[1-9][0-9]{0,19}$/;
const PATH_PREFIX_RE = /^\/(apps|a|community|tools)\/[a-z0-9_-]{1,40}$/i;
export const DEFAULT_PATH_PREFIX = "/apps/parceiros";

export type DenyCode =
  | "NO_INSTALLATION"
  | "SHOP_NOT_ALLOWED"
  | "NOT_LOGGED_IN"
  | "BAD_CUSTOMER_ID"
  | "NO_PARTNER_METAFIELD"
  | "INVALID_PARTNER_METAFIELD"
  | "NO_ASSOCIATION"
  | "ASSOCIATION_REVOKED"
  | "PARTNER_MISMATCH"
  | "PARTNER_SUSPENDED"
  | "UPSTREAM_UNAVAILABLE";

const STATUS: Record<DenyCode, number> = {
  NO_INSTALLATION: 401,
  SHOP_NOT_ALLOWED: 403,
  NOT_LOGGED_IN: 401,
  BAD_CUSTOMER_ID: 400,
  NO_PARTNER_METAFIELD: 403,
  INVALID_PARTNER_METAFIELD: 403,
  NO_ASSOCIATION: 403,
  ASSOCIATION_REVOKED: 403,
  PARTNER_MISMATCH: 403,
  PARTNER_SUSPENDED: 403,
  UPSTREAM_UNAVAILABLE: 503,
};

export class PortalDenied extends Error {
  readonly status: number;
  constructor(readonly code: DenyCode) {
    super(code);
    this.status = STATUS[code];
  }
}

export interface PartnerContext {
  shopId: string;
  shopDomain: string;
  partnerId: string;
  partnerCode: string;
  partnerName: string;
  partnerUserId: string;
  role: PartnerUserRole;
  pathPrefix: string;
  correlationId: string;
}

/** Subconjunto do contexto devolvido por authenticate.public.appProxy que usamos. */
export interface ProxyAuthResult {
  session?: { shop: string } | undefined;
  admin?: { graphql: (query: string, opts?: { variables?: Record<string, unknown> }) => Promise<Response> } | undefined;
}

export interface PartnerAuthDeps {
  /** Valida a assinatura (lança Response 400 se inválida). Normalmente authenticate.public.appProxy. */
  authenticateProxy: (request: Request) => Promise<ProxyAuthResult>;
  db: PrismaClient;
  /** Tenant autorizado (ex.: <loja>.myshopify.com). */
  allowedShopDomain: string;
}

const CUSTOMER_PARTNER_QUERY = `#graphql
  query RolevoPartnerOfCustomer($id: ID!) {
    customer(id: $id) {
      id
      metafield(namespace: "${PARTNER_METAFIELD.namespace}", key: "${PARTNER_METAFIELD.key}") { value }
    }
  }`;

function summarizeGraphqlErrors(errors: unknown): string | undefined {
  if (!errors) return undefined;
  const list = Array.isArray(errors) ? errors : (errors as any)?.graphQLErrors ?? [errors];
  return list
    .slice(0, 3)
    .map((x: any) => `${x?.extensions?.code ?? ""} ${String(x?.message ?? x).replace(/gid:\/\/\S+/g, "[gid]")}`.trim().slice(0, 200))
    .join(" | ");
}

export async function readCustomerPartnerCode(
  admin: NonNullable<ProxyAuthResult["admin"]>,
  customerGid: string,
): Promise<string | null> {
  let body: any;
  try {
    const res = await admin.graphql(CUSTOMER_PARTNER_QUERY, { variables: { id: customerGid } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    body = await res.json();
  } catch (err) {
    // A biblioteca lança GraphqlQueryError com body.errors; registar só mensagens/códigos (sem IDs).
    const e = err as any;
    const gqlErrors = e?.body?.errors ?? e?.response?.errors;
    log("warn", "shopify_customer_query_failed", {
      error: String(e?.message ?? e).slice(0, 300),
      graphqlErrors: summarizeGraphqlErrors(gqlErrors),
    });
    throw new PortalDenied("UPSTREAM_UNAVAILABLE");
  }
  if (body?.errors?.length) {
    log("warn", "shopify_customer_query_failed", { graphqlErrors: summarizeGraphqlErrors(body.errors) });
    throw new PortalDenied("UPSTREAM_UNAVAILABLE");
  }
  const customer = body?.data?.customer;
  if (!customer || customer.id !== customerGid) return null;
  const value = customer.metafield?.value;
  return typeof value === "string" ? value : null;
}

export async function requirePartner(
  request: Request,
  deps: PartnerAuthDeps,
  correlationId: string,
): Promise<PartnerContext> {
  try {
    return await resolve(request, deps, correlationId);
  } catch (err) {
    if (err instanceof PortalDenied) {
      log(err.status >= 500 ? "warn" : "info", "portal_access_denied", { code: err.code, correlationId });
      throw err;
    }
    if (err instanceof Response) throw err; // assinatura inválida (biblioteca oficial)
    log("error", "portal_auth_error", { correlationId, error: (err as Error)?.message });
    throw new PortalDenied("UPSTREAM_UNAVAILABLE");
  }
}

async function resolve(request: Request, deps: PartnerAuthDeps, correlationId: string): Promise<PartnerContext> {
  // 1. Assinatura do proxy (biblioteca oficial: HMAC, timestamp ±90 s, parâmetros duplicados/ambíguos).
  const { session, admin } = await deps.authenticateProxy(request);

  // 2. Instalação válida e loja autorizada (o domínio vem da sessão, não do pedido).
  if (!session || !admin) throw new PortalDenied("NO_INSTALLATION");
  if (session.shop !== deps.allowedShopDomain) throw new PortalDenied("SHOP_NOT_ALLOWED");

  // 3. Cliente autenticado: só depois da assinatura validada o parâmetro é confiável.
  const url = new URL(request.url);
  const customerId = url.searchParams.get("logged_in_customer_id") ?? "";
  if (customerId === "") throw new PortalDenied("NOT_LOGGED_IN");
  if (!CUSTOMER_ID_RE.test(customerId)) throw new PortalDenied("BAD_CUSTOMER_ID");
  const customerGid = `gid://shopify/Customer/${customerId}`;

  const prefix = url.searchParams.get("path_prefix") ?? "";
  const pathPrefix = PATH_PREFIX_RE.test(prefix) ? prefix : DEFAULT_PATH_PREFIX;

  // 4. Loja registada e ativa na BD.
  const shop = await deps.db.shop.findUnique({ where: { domain: session.shop } });
  if (!shop || shop.uninstalledAt) throw new PortalDenied("NO_INSTALLATION");

  // 5. Metacampo administrativo lido agora no Shopify (sem cache).
  const code = await readCustomerPartnerCode(admin, customerGid);
  if (code === null || code === "") throw new PortalDenied("NO_PARTNER_METAFIELD");
  if (!CODE_RE.test(code)) throw new PortalDenied("INVALID_PARTNER_METAFIELD");

  // 6. Associação externa ativa, mesmo cliente/loja/parceiro.
  const pu = await deps.db.partnerUser.findUnique({
    where: { shopId_customerGid: { shopId: shop.id, customerGid } },
    include: { partner: true },
  });
  if (!pu) throw new PortalDenied("NO_ASSOCIATION");
  if (pu.status !== "ACTIVE") throw new PortalDenied("ASSOCIATION_REVOKED");
  if (pu.partner.shopId !== shop.id || pu.partner.code !== code) throw new PortalDenied("PARTNER_MISMATCH");
  if (pu.partner.status !== "ACTIVE") throw new PortalDenied("PARTNER_SUSPENDED");

  return {
    shopId: shop.id,
    shopDomain: shop.domain,
    partnerId: pu.partner.id,
    partnerCode: pu.partner.code,
    partnerName: pu.partner.publicName,
    partnerUserId: pu.id,
    role: pu.role,
    pathPrefix,
    correlationId,
  };
}
