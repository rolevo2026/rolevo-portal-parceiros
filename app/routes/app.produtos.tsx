import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { adminGate } from "../lib/admin-auth.server";
import { AdminInputError, deactivateProductMapping, upsertProductMapping } from "../lib/admin.server";
import { NoAccess, cell, tableStyle } from "../components/NoAccess";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const gate = await adminGate(request);
  if (!gate.ok) return { denied: gate };
  const mappings = await prisma.productMapping.findMany({ where: { shopId: gate.actor.shopId }, orderBy: { createdAt: "asc" } });
  return { denied: null, mappings };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const gate = await adminGate(request);
  if (!gate.ok) return new Response(null, { status: 403 });
  const form = Object.fromEntries(await request.formData());
  try {
    if (form.intent === "deactivate") await deactivateProductMapping(prisma, gate.actor, form.mappingId);
    else await upsertProductMapping(prisma, gate.actor, form);
    return { ok: true };
  } catch (e) {
    if (e instanceof AdminInputError) return { errors: e.issues };
    throw e;
  }
};

export default function Produtos() {
  const data = useLoaderData<typeof loader>();
  const r = useActionData<typeof action>() as { errors?: string[]; ok?: boolean } | undefined;
  if (data.denied) return <NoAccess {...data.denied} />;
  return (
    <s-page heading="Produtos de aluguer (variante Shopify → modelo de kit)">
      {r?.errors && <s-banner tone="critical">{r.errors.join(" · ")}</s-banner>}
      {r?.ok && <s-banner tone="success">Guardado.</s-banner>}
      <s-section>
        <s-paragraph>
          Só as linhas de encomenda destas variantes geram pedidos de entrega quando a encomenda é processada (fulfilled). Os IDs estão
          no admin Shopify: Produtos → produto (número no fim do endereço) e a variante (…/variants/número).
        </s-paragraph>
        <table style={tableStyle}>
          <thead><tr>{["Variante", "Produto", "Modelo de kit", "Estado", ""].map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>
          <tbody>
            {data.mappings.map((m) => (
              <tr key={m.id}>
                <td style={cell}>{m.variantGid.split("/").pop()}</td><td style={cell}>{m.productGid.split("/").pop()}</td>
                <td style={cell}>{m.kitModel}</td><td style={cell}>{m.active ? "Ativo" : "Inativo"}</td>
                <td style={cell}>{m.active && (
                  <Form method="post"><input type="hidden" name="intent" value="deactivate" /><input type="hidden" name="mappingId" value={m.id} /><button type="submit">Desativar</button></Form>
                )}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Form method="post">
          <p><label>ID do produto * <input name="productId" required pattern="[0-9]{1,20}" /></label>{" "}
            <label>ID da variante * <input name="variantId" required pattern="[0-9]{1,20}" /></label>{" "}
            <label>Modelo de kit * <input name="kitModel" required defaultValue="Balance Assistant Pro" /></label></p>
          <button type="submit">Adicionar / atualizar</button>
        </Form>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
