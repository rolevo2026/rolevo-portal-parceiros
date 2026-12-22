// Logs estruturados (JSON) com correlation ID. Nunca registar tokens, emails, nomes,
// moradas de clientes ou payloads completos. As chaves sensíveis são removidas por defesa.
import { randomUUID } from "node:crypto";

type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const SENSITIVE = /token|secret|password|email|authorization|cookie|signature|phone|address|name/i;

function minLevel(): Level {
  const l = (process.env.LOG_LEVEL ?? "info") as Level;
  return l in ORDER ? l : "info";
}

export function redact(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = SENSITIVE.test(k) ? "[redacted]" : v;
  }
  return out;
}

export function log(level: Level, msg: string, fields: Record<string, unknown> = {}) {
  if (ORDER[level] < ORDER[minLevel()]) return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...redact(fields) });
  (level === "error" || level === "warn" ? console.error : console.log)(line);
}

export function newCorrelationId(): string {
  return randomUUID();
}
