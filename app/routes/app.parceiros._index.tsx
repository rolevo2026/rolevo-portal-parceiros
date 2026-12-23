import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, redirect, useActionData, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { Prisma } from "@prisma/client";
import prisma from "../db.server";
import { adminGate } from "../lib/admin-auth.server";
import { AdminInputError, createPartner } from "../lib/admin.server";
import { NoAccess, cell, tableStyle } from "../components/NoAccess";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const gate = await adminGate(request);
  if (!gate.ok) return { denied: gate };
  const partners = await prisma.partner.findMany({
    where: { shopId: gate.actor.shopId },
    orderBy: { code: "asc" },
    select: {
      id: true, code: true, publicName: true, status: true, city: true,
      _count: { select: { kits: true, users: { where: { status: "ACTIVE" } } } },
    },
  });
  return { denied: null, partners };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const gate = await adminGate(request);
  if (!gate.ok) return new Response(null, { status: 403 });
  const form = Object.fromEntries(await request.formData());
  try {
    const p = await createPartner(prisma, gate.actor, form);
    return redirect(`/app/parceiros/${p.id}`);
  } catch (e) {
    if (e instanceof AdminInputError) return { errors: e.issues };
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { errors: ["código já existe"] };
    throw e;
  }
};

const FIELDS: [string, string, boolean][] = [
  ["code", "Código (PP-CCC, ex.: PT-DCT — igual ao prefixo dos kits e ao metacampo rolevo.partner_id)", true],
  ["publicName", "Nome público", true],
  ["addressLine1", "Morada", true],
  ["addressLine2", "Morada (linha 2)", false],
  ["postalCode", "Código postal", true],
  ["city", "Localidade", true],
  ["countryCode", "País (ISO, ex.: PT)", true],
  ["latitude", "Latitude", false],
  ["longitude", "Longitude", false],
  ["publicPhone", "Telefone público", false],
  ["contactEmail", "Email operacional (notificações de pedidos)", false],
  ["pickupInstructions", "Instruções de levantamento", false],
  ["internalNotes", "Notas internas (não públicas)", false],
];

export default function Parceiros() {
  const data = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>() as { errors?: string[] } | undefined;
  if (data.denied) return <NoAccess {...data.denied} />;
  return (
    <s-page heading="Parceiros">
      <s-section heading="Lista">
        <table style={tableStyle}>
          <thead><tr>{["Código", "Nome", "Localidade", "Estado", "Utilizadores ativos", "Kits"].map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>
          <tbody>
            {data.partners.map((p) => (
              <tr key={p.id}>
                <td style={cell}><s-link href={`/app/parceiros/${p.id}`}>{p.code}</s-link></td>
                <td style={cell}>{p.publicName}</td><td style={cell}>{p.city}</td>
                <td style={cell}>{p.status === "ACTIVE" ? "Ativo" : "Suspenso"}</td>
                <td style={cell}>{p._count.users}</td><td style={cell}>{p._count.kits}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </s-section>
      <s-section heading="Novo parceiro">
        {result?.errors && <s-banner tone="critical">{result.errors.join(" · ")}</s-banner>}
        <Form method="post">
          {FIELDS.map(([name, label, required]) => (
            <p key={name}>
              <label>{label}{required ? " *" : ""}<br />
                <input name={name} required={required} defaultValue={name === "countryCode" ? "PT" : undefined} style={{ width: "100%" }} />
              </label>
            </p>
          ))}
          <p><label><input type="checkbox" name="operatedByRolevo" /> Stock próprio ROLEVO (ex.: PT-ROL)</label></p>
          <p><label><input type="checkbox" name="pickupPoint" defaultChecked /> Ponto de levantamento visível no carrinho da loja</label></p>
          <button type="submit">Criar parceiro</button>
        </Form>
        <s-paragraph>O parceiro é criado ativo mas não público nem a aceitar reservas (ativação na Fase 3).</s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
