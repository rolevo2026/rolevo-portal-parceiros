// Webhook fulfillments/create: quando uma encomenda é processada (fulfilled) no Shopify, cria
// os pedidos "Para entrega" no parceiro escolhido (atributo da encomenda definido pelo mapa).
//  - Idempotente por webhookId (receção) e por linha/unidade (pedido).
//  - Não guarda o payload (contém dados pessoais); guarda apenas IDs, quantidades, o atributo e
//    o nome do cliente (para o parceiro identificar quem levanta o kit).
//  - Sem parceiro válido => fila de exceções (a ROLEVO decide); nunca atribui aleatoriamente.
import type { PrismaClient } from "@prisma/client";
import { log } from "./logger.server";
import { createReservation } from "./ops.server";

export const PARTNER_ATTRIBUTE_KEY = "rolevo_parceiro";
/** "parceiro" ou "dpd", definido pelo seletor de entrega do carrinho. */
export const DELIVERY_ATTRIBUTE_KEY = "rolevo_entrega";

type Graphql = (q: string, o?: { variables?: Record<string, unknown> }) => Promise<Response>;

interface FulfillmentPayload {
  id?: number | string;
  order_id?: number | string;
  status?: string;
  line_items?: { id?: number | string; variant_id?: number | string | null; quantity?: number }[];
}

const ORDER_QUERY = `#graphql
  query RolevoOrderForFulfillment($id: ID!) {
    order(id: $id) { id name customAttributes { key value } customer { displayName } }
  }`;

export async function processFulfillmentWebhook(
  db: PrismaClient,
  args: { shopDomain: string; webhookId: string; topic: string; payload: unknown; graphql: Graphql | undefined },
): Promise<"processed" | "duplicate" | "ignored"> {
  // 1. Receção idempotente
  const receipt = await db.webhookReceipt.upsert({
    where: { webhookId: args.webhookId },
    create: { webhookId: args.webhookId, shopDomain: args.shopDomain, topic: args.topic },
    update: {},
  });
  if (receipt.status === "PROCESSED" || receipt.status === "IGNORED") return "duplicate";
  await db.webhookReceipt.update({ where: { id: receipt.id }, data: { attempts: { increment: 1 } } });

  const finish = (status: "PROCESSED" | "IGNORED") =>
    db.webhookReceipt.update({ where: { id: receipt.id }, data: { status, processedAt: new Date(), error: null } });

  try {
    const shop = await db.shop.findUnique({ where: { domain: args.shopDomain } });
    if (!shop || shop.uninstalledAt || args.shopDomain !== process.env.ALLOWED_SHOP_DOMAIN) {
      await finish("IGNORED");
      return "ignored";
    }
    const p = (args.payload ?? {}) as FulfillmentPayload;
    if (p.status && p.status !== "success" && p.status !== "open") {
      await finish("IGNORED");
      return "ignored";
    }
    const mappings = await db.productMapping.findMany({ where: { shopId: shop.id, active: true } });
    const modelByVariant = new Map(mappings.map((m) => [m.variantGid, m.kitModel]));
    const kitLines = (p.line_items ?? [])
      .map((li) => ({ li, model: modelByVariant.get(`gid://shopify/ProductVariant/${li.variant_id}`) }))
      .filter((x): x is { li: NonNullable<FulfillmentPayload["line_items"]>[number]; model: string } => !!x.model && !!x.li.id);
    if (kitLines.length === 0 || !p.order_id || !p.id) {
      await finish("IGNORED");
      return "ignored";
    }

    // 2. Estado atual da encomenda (nome + parceiro escolhido) lido na Shopify
    const orderGid = `gid://shopify/Order/${p.order_id}`;
    if (!args.graphql) throw new Error("sem sessão Admin API");
    const res = await args.graphql(ORDER_QUERY, { variables: { id: orderGid } });
    const body: any = await res.json();
    if (!res.ok || body?.errors?.length || !body?.data?.order) throw new Error("leitura da encomenda falhou");
    const order = body.data.order as {
      name: string;
      customAttributes: { key: string; value: string | null }[];
      customer: { displayName: string | null } | null;
    };
    // Entrega DPD escolhida no carrinho: não é um pedido de parceiro.
    const mode = order.customAttributes.find((a) => a.key === DELIVERY_ATTRIBUTE_KEY)?.value?.trim().toLowerCase() ?? "";
    if (mode === "dpd") {
      await finish("IGNORED");
      return "ignored";
    }
    const raw = order.customAttributes.find((a) => a.key === PARTNER_ATTRIBUTE_KEY)?.value?.trim().toUpperCase() ?? "";
    const partnerCode = /^[A-Z0-9][A-Z0-9-]{2,39}$/.test(raw) ? raw : null;

    // 3. Um pedido por unidade de kit; chave estável => repetição não duplica
    const actor = { shopId: shop.id, actorType: "SYSTEM" as const, actorRef: "webhook:fulfillments/create", correlationId: args.webhookId };
    for (const { li, model } of kitLines) {
      const qty = Math.max(1, Math.min(Number(li.quantity ?? 1), 50));
      for (let unit = 1; unit <= qty; unit++) {
        await createReservation(db, actor, {
          idempotencyKey: `fulfillment:${p.id}:${li.id}:${unit}`,
          orderName: order.name,
          customerName: order.customer?.displayName ?? null,
          kitModel: model,
          partnerCode,
          shopifyOrderGid: orderGid,
          lineItemRef: String(li.id),
          source: "WEBHOOK",
          noPartnerReason: raw ? `Atributo ${PARTNER_ATTRIBUTE_KEY} inválido` : "Encomenda sem parceiro escolhido no mapa",
        });
      }
    }
    await finish("PROCESSED");
    return "processed";
  } catch (e) {
    const msg = String((e as Error)?.message ?? e).slice(0, 300);
    await db.webhookReceipt.update({ where: { id: receipt.id }, data: { status: "FAILED", error: msg } });
    log("warn", "webhook_processing_failed", { webhookId: args.webhookId, topic: args.topic, error: msg });
    throw e; // a Shopify volta a tentar; o processamento é idempotente
  }
}
