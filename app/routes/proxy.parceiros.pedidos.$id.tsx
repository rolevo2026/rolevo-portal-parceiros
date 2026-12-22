import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { handoverAction } from "../portal/actions.server";
import { portalDeps } from "../portal/deps.server";
import { renderOrderDetail } from "../portal/pages.server";
import { errorPage, handlePortal } from "../portal/portal.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const deps = portalDeps();
  return handlePortal(request, deps, async (ctx, url) =>
    (await renderOrderDetail(deps.db, ctx, url, String(params.id), deps)) ?? errorPage(404, ctx.correlationId),
  );
};

// Entrega ao cliente (POST). CSRF ligado a este pedido; idempotência pela chave do formulário.
export const action = async ({ request, params }: ActionFunctionArgs) => handoverAction(request, portalDeps(), String(params.id));
