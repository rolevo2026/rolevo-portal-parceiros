// Instância real de shopifyApp para testes: a validação de assinatura do App Proxy é a da
// biblioteca oficial. Só a Admin API é substituída por um duplo controlado pelo teste.
import "@shopify/shopify-app-react-router/adapters/node";
import { ApiVersion, AppDistribution, LogSeverity, shopifyApp } from "@shopify/shopify-app-react-router/server";
import { Session } from "@shopify/shopify-api";
import { createHmac } from "node:crypto";
import type { ProxyAuthResult } from "../../app/lib/partner-auth.server";

export const TEST_SECRET = "test-secret-not-real";

class MemorySessionStorage {
  sessions = new Map<string, Session>();
  async storeSession(s: Session) { this.sessions.set(s.id, s); return true; }
  async loadSession(id: string) { return this.sessions.get(id); }
  async deleteSession(id: string) { this.sessions.delete(id); return true; }
  async deleteSessions(ids: string[]) { ids.forEach((i) => this.sessions.delete(i)); return true; }
  async findSessionsByShop(shop: string) { return [...this.sessions.values()].filter((s) => s.shop === shop); }
}

export const storage = new MemorySessionStorage();

export const testShopify = shopifyApp({
  apiKey: "test-key",
  apiSecretKey: TEST_SECRET,
  appUrl: "https://app.example.test",
  scopes: ["read_customers"],
  apiVersion: ApiVersion.October26,
  distribution: AppDistribution.SingleMerchant,
  sessionStorage: storage as any,
  logger: { level: LogSeverity.Error },
});

export function installSession(shop: string) {
  return storage.storeSession(
    new Session({ id: `offline_${shop}`, shop, state: "s", isOnline: false, accessToken: "fake-token", scope: "read_customers" }),
  );
}

export function signedProxyRequest(
  path: string,
  params: {
    shop: string;
    customerId?: string;
    extra?: Record<string, string>;
    timestamp?: number;
    method?: string;
    tamper?: boolean;
    secret?: string;
    form?: Record<string, string>;
  },
): Request {
  const q: Record<string, string> = {
    shop: params.shop,
    logged_in_customer_id: params.customerId ?? "",
    path_prefix: "/apps/parceiros",
    timestamp: String(params.timestamp ?? Math.floor(Date.now() / 1000)),
    ...(params.extra ?? {}),
  };
  const message = Object.entries(q).map(([k, v]) => `${k}=${v}`).sort().join("");
  let signature = createHmac("sha256", params.secret ?? TEST_SECRET).update(message).digest("hex");
  if (params.tamper) q.logged_in_customer_id = "999999";
  const usp = new URLSearchParams({ ...q, signature });
  const init: RequestInit = { method: params.method ?? (params.form ? "POST" : "GET") };
  if (params.form) {
    init.body = new URLSearchParams(params.form).toString();
    init.headers = { "Content-Type": "application/x-www-form-urlencoded" };
  }
  return new Request(`https://app.example.test${path}?${usp.toString()}`, init);
}

/** Duplo da Admin API: metafields por customer GID; `mode` simula falhas. */
export function fakeAdmin(state: { metafields: Record<string, string | null>; mode?: "ok" | "throw" | "http500" | "gqlerror" }) {
  return {
    graphql: async (_q: string, opts?: { variables?: Record<string, unknown> }) => {
      if (state.mode === "throw") throw new Error("network");
      if (state.mode === "http500") return new Response("err", { status: 500 });
      if (state.mode === "gqlerror") return Response.json({ errors: [{ message: "Throttled" }] });
      const id = String(opts?.variables?.id);
      if (!(id in state.metafields)) return Response.json({ data: { customer: null } });
      const v = state.metafields[id];
      return Response.json({ data: { customer: { id, metafield: v === null ? null : { value: v } } } });
    },
  };
}

export function authenticateWith(state: Parameters<typeof fakeAdmin>[0]) {
  return async (request: Request): Promise<ProxyAuthResult> => {
    const ctx = await testShopify.authenticate.public.appProxy(request);
    return { session: ctx.session ?? undefined, admin: ctx.session ? fakeAdmin(state) : undefined };
  };
}
