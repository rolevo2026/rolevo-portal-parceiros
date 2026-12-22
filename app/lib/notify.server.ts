// Notificações ao parceiro: email + alerta no portal.
// Padrão "outbox": as notificações são criadas NA MESMA TRANSAÇÃO da operação que as origina;
// o envio de email é feito depois, com reenvio e backoff. O email do destinatário é lido do
// parceiro no momento do envio (não é copiado para a notificação). Sem dados pessoais de clientes.
import type { Partner, Prisma, PrismaClient, Reservation } from "@prisma/client";
import { log } from "./logger.server";

type Tx = Prisma.TransactionClient;

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}
export interface Mailer {
  readonly driver: string;
  send(msg: MailMessage): Promise<void>;
}

export function portalUrl(path = ""): string {
  const base = (process.env.SHOP_PUBLIC_URL ?? "").replace(/\/+$/, "");
  return base ? `${base}/apps/parceiros${path}` : `/apps/parceiros${path}`;
}

export async function enqueuePartnerNotification(
  tx: Tx,
  args: {
    shopId: string;
    partner: Pick<Partner, "id" | "contactEmail">;
    reservationId?: string;
    type: string;
    title: string;
    body: string;
    dedupeBase: string;
  },
) {
  const now = new Date();
  await tx.notification.createMany({
    data: [
      {
        shopId: args.shopId,
        partnerId: args.partner.id,
        reservationId: args.reservationId,
        channel: "PORTAL",
        type: args.type,
        title: args.title,
        body: args.body,
        dedupeKey: `portal:${args.dedupeBase}`,
        status: "SENT",
        sentAt: now,
      },
      {
        shopId: args.shopId,
        partnerId: args.partner.id,
        reservationId: args.reservationId,
        channel: "EMAIL",
        type: args.type,
        title: args.title,
        body: args.body,
        dedupeKey: `email:${args.dedupeBase}`,
        status: args.partner.contactEmail ? "PENDING" : "SKIPPED",
        lastError: args.partner.contactEmail ? null : "Parceiro sem email de contacto",
      },
    ],
    skipDuplicates: true, // idempotente: a mesma origem não gera duas notificações
  });
}

export function deliveryRequestedText(r: Pick<Reservation, "orderName" | "kitModel" | "id">) {
  return {
    type: "DELIVERY_REQUESTED",
    title: `Novo pedido para entrega — encomenda ${r.orderName}`,
    body:
      `Tem um kit para entregar a um cliente.\n\n` +
      `Encomenda: ${r.orderName}\nModelo: ${r.kitModel}\n\n` +
      `Quando o cliente levantar, confirme a entrega no portal lendo o QR do kit:\n${portalUrl(`/pedidos/${r.id}`)}`,
  };
}

export function deliveryCancelledText(r: Pick<Reservation, "orderName">) {
  return {
    type: "DELIVERY_CANCELLED",
    title: `Pedido cancelado — encomenda ${r.orderName}`,
    body: `O pedido de entrega da encomenda ${r.orderName} foi cancelado pela ROLEVO. O kit voltou a ficar disponível.\n\n${portalUrl("/pedidos")}`,
  };
}

// --- envio --------------------------------------------------------------------------------

const BACKOFF_MIN = [1, 5, 15, 60, 240];
export const MAX_EMAIL_ATTEMPTS = BACKOFF_MIN.length;

export async function dispatchPendingEmails(
  db: PrismaClient,
  mailer: Mailer,
  opts: { limit?: number; now?: Date } = {},
): Promise<{ sent: number; failed: number; skipped: number }> {
  const now = opts.now ?? new Date();
  const result = { sent: 0, failed: 0, skipped: 0 };
  await db.$transaction(
    async (tx) => {
      // SKIP LOCKED: várias instâncias podem correr em paralelo sem enviar duas vezes.
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Notification"
        WHERE "channel" = 'EMAIL' AND "status" = 'PENDING' AND "nextAttemptAt" <= ${now}
        ORDER BY "createdAt" LIMIT ${opts.limit ?? 20}
        FOR UPDATE SKIP LOCKED`;
      for (const { id } of rows) {
        const n = await tx.notification.findUniqueOrThrow({ where: { id }, include: { partner: true } });
        const to = n.partner.contactEmail;
        if (!to || n.partner.status !== "ACTIVE") {
          await tx.notification.update({
            where: { id },
            data: { status: "SKIPPED", lastError: !to ? "Parceiro sem email de contacto" : "Parceiro suspenso" },
          });
          result.skipped++;
          continue;
        }
        try {
          await mailer.send({ to, subject: n.title, text: `${n.body}\n\n— ROLEVO` });
          await tx.notification.update({ where: { id }, data: { status: "SENT", sentAt: new Date(), attempts: { increment: 1 } } });
          result.sent++;
        } catch (err) {
          const attempts = n.attempts + 1;
          const finalFail = attempts >= MAX_EMAIL_ATTEMPTS;
          await tx.notification.update({
            where: { id },
            data: {
              attempts,
              status: finalFail ? "FAILED" : "PENDING",
              lastError: String((err as Error)?.message ?? err).slice(0, 300),
              nextAttemptAt: new Date(now.getTime() + BACKOFF_MIN[Math.min(attempts, BACKOFF_MIN.length - 1)] * 60_000),
            },
          });
          result.failed++;
          log("warn", "email_send_failed", { notificationId: id, attempts, final: finalFail });
        }
      }
    },
    { timeout: 60_000 },
  );
  return result;
}

// --- mailers --------------------------------------------------------------------------------

/** Desenvolvimento: não envia; regista que o email seria enviado (domínio do destinatário apenas). */
export const logMailer: Mailer = {
  driver: "log",
  async send(msg) {
    log("info", "email_simulated", { toDomain: msg.to.split("@")[1], subjectLength: msg.subject.length });
  },
};

export async function createMailerFromEnv(): Promise<Mailer> {
  const driver = process.env.EMAIL_DRIVER ?? "log";
  if (driver !== "smtp") return logMailer;
  const host = process.env.SMTP_HOST;
  const from = process.env.EMAIL_FROM ?? "info@rolevo.eu";
  if (!host) throw new Error("EMAIL_DRIVER=smtp exige SMTP_HOST");
  const nodemailer = await import("nodemailer");
  const transport = nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? "" } : undefined,
  });
  return {
    driver: "smtp",
    async send(msg) {
      await transport.sendMail({ from: `ROLEVO <${from}>`, to: msg.to, subject: msg.subject, text: msg.text });
    },
  };
}
