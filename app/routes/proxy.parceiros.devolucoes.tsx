import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { returnsAction } from "../portal/actions.server";
import { portalDeps } from "../portal/deps.server";
import { renderReturns } from "../portal/pages.server";
import { handlePortal } from "../portal/portal.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const deps = portalDeps();
  return handlePortal(request, deps, (ctx, url) => renderReturns(deps.db, ctx, url, deps));
};

export const action = async ({ request }: ActionFunctionArgs) => returnsAction(request, portalDeps());
