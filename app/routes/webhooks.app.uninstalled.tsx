import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { log, newCorrelationId } from "../lib/logger.server";

// Desinstalação: apaga sessões (tokens) e marca a loja; o portal passa a negar acesso.
// Os dados de negócio mantêm-se para auditoria; retenção definida em docs/SEGURANCA.md.
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);
  const correlationId = newCorrelationId();
  await db.session.deleteMany({ where: { shop } });
  const existing = await db.shop.findUnique({ where: { domain: shop } });
  if (existing && !existing.uninstalledAt) {
    await db.$transaction([
      db.shop.update({ where: { id: existing.id }, data: { uninstalledAt: new Date() } }),
      db.auditLog.create({
        data: {
          shopId: existing.id,
          actorType: "SYSTEM",
          actorRef: "webhook:app/uninstalled",
          action: "shop.uninstalled",
          resourceType: "Shop",
          resourceId: existing.id,
          correlationId,
        },
      }),
    ]);
  }
  log("info", "webhook_processed", { topic, shop, correlationId });
  return new Response();
};
