// Storefront: https://<loja>/apps/parceiros  →  app: /proxy/parceiros
import type { LoaderFunctionArgs } from "react-router";
import { portalDeps } from "../portal/deps.server";
import { renderOrders } from "../portal/pages.server";
import { handlePortal, methodNotAllowed } from "../portal/portal.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const deps = portalDeps();
  // A página inicial do portal é a lista de pedidos para entrega.
  return handlePortal(request, deps, (ctx, url) => renderOrders(deps.db, ctx, url));
};

export const action = async () => methodNotAllowed();
