import type { ActionFunctionArgs } from "react-router";
import db from "../db.server";
import { processFulfillmentWebhook } from "../lib/fulfillment.server";
import { kickEmailDispatch } from "../lib/worker.server";
import { authenticate } from "../shopify.server";

// Assinatura HMAC verificada pela biblioteca oficial sobre o corpo original.
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload, webhookId, admin } = await authenticate.webhook(request);
  try {
    await processFulfillmentWebhook(db, {
      shopDomain: shop,
      webhookId,
      topic,
      payload,
      graphql: admin ? (q, o) => admin.graphql(q, o) : undefined,
    });
  } catch {
    return new Response(null, { status: 500 }); // nova tentativa pela Shopify
  }
  kickEmailDispatch();
  return new Response();
};
