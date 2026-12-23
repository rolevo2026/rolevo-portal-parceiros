import type { Config } from "@react-router/dev/config";

// Proteção CSRF do React Router (7.x): uma ação (POST) só é aceite se o cabeçalho Origin coincidir
// com o URL do pedido. Atrás do proxy do Render o servidor vê http:// enquanto o browser envia
// Origin https://, por isso o próprio domínio da app tem de ser declarado explicitamente.
// Só se autoriza o domínio da própria app (nunca domínios de terceiros).
const hosts = new Set<string>(["rolevo-portal-parceiros.onrender.com"]);
try {
  if (process.env.SHOPIFY_APP_URL) hosts.add(new URL(process.env.SHOPIFY_APP_URL).host);
} catch {
  /* URL inválido: ignora */
}
// Desenvolvimento local (`shopify app dev`): túnel temporário da Cloudflare.
if (process.env.NODE_ENV !== "production") hosts.add("*.trycloudflare.com");

export default {
  ssr: true,
  allowedActionOrigins: [...hosts],
} satisfies Config;
