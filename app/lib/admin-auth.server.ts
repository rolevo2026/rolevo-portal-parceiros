import prisma from "../db.server";
import { authenticate } from "../shopify.server";
import { AdminDenied, authorizeAdmin, type AdminActor } from "./admin.server";
import { log, newCorrelationId } from "./logger.server";

export interface AdminRequestContext {
  ok: true;
  actor: AdminActor;
  graphql: (q: string, o?: { variables?: Record<string, unknown> }) => Promise<Response>;
}
export interface AdminDeniedContext {
  ok: false;
  staffUserId: string | null;
  correlationId: string;
}

/**
 * Autentica a sessão do admin Shopify (biblioteca oficial) e exige AdminGrant ativo.
 * O ID de staff vem do `sub` do session token verificado, nunca de parâmetros.
 */
export async function adminGate(request: Request): Promise<AdminRequestContext | AdminDeniedContext> {
  const { session, admin, sessionToken } = (await authenticate.admin(request)) as any;
  const correlationId = newCorrelationId();
  const staffUserId: string | undefined = sessionToken?.sub ? String(sessionToken.sub) : undefined;
  try {
    const actor = await authorizeAdmin(prisma, session.shop, staffUserId, process.env.ALLOWED_SHOP_DOMAIN ?? "", correlationId);
    return { ok: true, actor, graphql: (q, o) => admin.graphql(q, o) };
  } catch (e) {
    if (!(e instanceof AdminDenied)) throw e;
    log("info", "admin_access_denied", { reason: e.message, correlationId });
    return { ok: false, staffUserId: staffUserId ?? null, correlationId };
  }
}
