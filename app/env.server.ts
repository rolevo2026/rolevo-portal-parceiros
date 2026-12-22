// Desenvolvimento: carrega o .env sem sobrepor variáveis já definidas (a Shopify CLI injeta
// SHOPIFY_API_KEY, SHOPIFY_API_SECRET, SHOPIFY_APP_URL e SCOPES) e ignorando valores vazios.
// Em produção as variáveis vêm do gestor de segredos do alojamento; o .env não é lido.
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

if (process.env.NODE_ENV !== "production" && existsSync(".env")) {
  const parsed = parseEnv(readFileSync(".env", "utf8")) as Record<string, string>;
  for (const [key, value] of Object.entries(parsed)) {
    if (value !== "" && process.env[key] === undefined) process.env[key] = value;
  }
}

export {};
