// Envio de emails em segundo plano dentro do processo web (MVP). Seguro com várias instâncias
// (SKIP LOCKED). Num alojamento com worker dedicado, chamar runEmailWorkerOnce() a partir dele.
import prisma from "../db.server";
import { log } from "./logger.server";
import { createMailerFromEnv, dispatchPendingEmails, type Mailer } from "./notify.server";

let mailer: Mailer | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

export async function runEmailWorkerOnce() {
  if (running) return;
  running = true;
  try {
    mailer ??= await createMailerFromEnv();
    const r = await dispatchPendingEmails(prisma, mailer);
    if (r.sent || r.failed || r.skipped) log("info", "email_dispatch", r);
  } catch (e) {
    log("error", "email_dispatch_error", { error: String((e as Error)?.message ?? e).slice(0, 200) });
  } finally {
    running = false;
  }
}

export function kickEmailDispatch() {
  if (process.env.NODE_ENV === "test") return;
  if (!timer) timer = setInterval(() => void runEmailWorkerOnce(), 60_000);
  setTimeout(() => void runEmailWorkerOnce(), 500);
}
