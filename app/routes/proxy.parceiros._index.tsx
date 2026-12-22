// Storefront: https://<loja>/apps/parceiros  →  app: /proxy/parceiros
import type { LoaderFunctionArgs } from "react-router";
import { portalDeps } from "../portal/deps.server";
import { renderSummary } from "../portal/pages.server";
import { handlePortal, methodNotAllowed } from "../portal/portal.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const deps = portalDeps();
  return handlePortal(request, deps, (ctx, url) => renderSummary(deps.db, ctx, url, deps));
};

export const action = async () => methodNotAllowed();
