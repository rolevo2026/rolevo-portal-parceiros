// Storefront: GET /apps/parceiros/pontos.json — lista pública de pontos de levantamento ROLEVO,
// usada pelo seletor de entrega do carrinho. Não exige sessão de cliente, mas exige a assinatura
// do App Proxy (o pedido tem de vir da loja autorizada através da Shopify).
import type { LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { log, newCorrelationId } from "../lib/logger.server";
import { listPublicPoints } from "../lib/public-points.server";
import { authenticate } from "../shopify.server";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=60" },
  });

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const correlationId = newCorrelationId();
  try {
    const { session } = await authenticate.public.appProxy(request);
    const allowed = process.env.ALLOWED_SHOP_DOMAIN;
    if (!session || !allowed || session.shop !== allowed) return json({ points: [] }, 403);
    const shop = await prisma.shop.findUnique({ where: { domain: session.shop } });
    if (!shop || shop.uninstalledAt) return json({ points: [] }, 403);
    return json({ points: await listPublicPoints(prisma, shop.id) });
  } catch (e) {
    if (e instanceof Response) return json({ points: [] }, 400); // assinatura inválida
    log("warn", "public_points_failed", { correlationId, error: (e as Error)?.message });
    return json({ points: [] }, 503);
  }
};

export const action = async () => json({ error: "method" }, 405);
