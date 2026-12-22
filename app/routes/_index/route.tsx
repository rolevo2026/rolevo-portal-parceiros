import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { log } from "../../lib/logger.server";

// App de uma única loja: a página inicial nunca mostra um formulário de login genérico
// (permitiria tentar instalar a app noutras lojas). Encaminha sempre para o BO da loja
// autorizada; a autenticação é feita pela biblioteca oficial em /app.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const params = url.searchParams;
  const allowed = process.env.ALLOWED_SHOP_DOMAIN;
  log("info", "app_root_open", { paramKeys: [...params.keys()].sort().join(",") });
  if (!params.get("shop") && allowed) params.set("shop", allowed);
  if (!params.get("shop")) throw new Response("Loja não configurada", { status: 503 });
  throw redirect(`/app?${params.toString()}`);
};

export default function Index() {
  return null;
}
