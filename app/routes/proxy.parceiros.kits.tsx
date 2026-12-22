import type { LoaderFunctionArgs } from "react-router";
import { portalDeps } from "../portal/deps.server";
import { renderKits } from "../portal/pages.server";
import { handlePortal, methodNotAllowed } from "../portal/portal.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const deps = portalDeps();
  return handlePortal(request, deps, (ctx, url) => renderKits(deps.db, ctx, url));
};

export const action = async () => methodNotAllowed();
