// Proteção CSRF dos formulários do portal. O App Proxy autentica o cliente pelos cookies da
// loja: um site terceiro podia submeter um formulário para /apps/parceiros/... em nome do parceiro.
// Cada formulário leva um token HMAC ligado a (loja, utilizador, ação, janela de 2 h) que um site
// terceiro não consegue obter (não pode ler as páginas do portal).
import { createHmac, timingSafeEqual } from "node:crypto";

const WINDOW_MS = 2 * 60 * 60 * 1000;

export function formSecretFromEnv(): string {
  const base = process.env.PORTAL_FORM_SECRET || process.env.SHOPIFY_API_SECRET;
  if (!base) throw new Error("PORTAL_FORM_SECRET ou SHOPIFY_API_SECRET em falta");
  // Chave derivada: o segredo da app nunca é usado diretamente noutros contextos.
  return createHmac("sha256", base).update("rolevo-portal-form-v1").digest("hex");
}

interface Scope {
  shopId: string;
  partnerUserId: string;
  action: string;
}

function sign(secret: string, s: Scope, bucket: number): string {
  return createHmac("sha256", secret).update(`${s.shopId}|${s.partnerUserId}|${s.action}|${bucket}`).digest("base64url");
}

export function csrfToken(secret: string, s: Scope, now = Date.now()): string {
  return sign(secret, s, Math.floor(now / WINDOW_MS));
}

export function verifyCsrf(secret: string, s: Scope, token: unknown, now = Date.now()): boolean {
  if (typeof token !== "string" || token.length > 100) return false;
  const bucket = Math.floor(now / WINDOW_MS);
  const given = Buffer.from(token);
  return [bucket, bucket - 1].some((b) => {
    const expected = Buffer.from(sign(secret, s, b));
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
}
