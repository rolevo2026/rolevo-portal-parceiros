// Qualquer outra rota do portal: autentica primeiro e responde 404 (não revela o que existe).
import type { LoaderFunctionArgs } from "react-router";
import { portalDeps } from "../portal/deps.server";
import { errorPage, handlePortal, methodNotAllowed } from "../portal/portal.server";

export const loader = async ({ request }: LoaderFunctionArgs) =>
  handlePortal(request, portalDeps(), async (ctx) => errorPage(404, ctx.correlationId));

export const action = async () => methodNotAllowed();
