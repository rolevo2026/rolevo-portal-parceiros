import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { adminGate } from "../lib/admin-auth.server";
import { networkStock } from "../lib/admin.server";
import { KIT_STATUS_PT, KIT_STATUSES } from "../lib/labels";
import { NoAccess, cell, tableStyle } from "../components/NoAccess";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const gate = await adminGate(request);
  if (!gate.ok) return { denied: gate };
  const shopId = gate.actor.shopId;
  const [partners, stock] = await Promise.all([
    prisma.partner.findMany({ where: { shopId }, orderBy: { code: "asc" }, select: { id: true, code: true, publicName: true, status: true } }),
    networkStock(prisma, shopId),
  ]);
  return { denied: null, partners, stock };
};

export default function Resumo() {
  const data = useLoaderData<typeof loader>();
  if (data.denied) return <NoAccess {...data.denied} />;
  const { partners, stock } = data;
  const count = (pid: string | null, s: string) =>
    stock.filter((r) => r.partnerId === pid && r.status === s).reduce((a, r) => a + r.count, 0);
  const total = (s: string) => stock.filter((r) => r.status === s).reduce((a, r) => a + r.count, 0);
  const rows: { id: string | null; label: string }[] = [
    ...partners.map((p) => ({ id: p.id, label: `${p.code} — ${p.publicName}${p.status === "SUSPENDED" ? " (suspenso)" : ""}` })),
    { id: null, label: "Sem parceiro (armazém ROLEVO)" },
  ];
  return (
    <s-page heading="Rede de parceiros — stock (só leitura)">
      <s-section heading="Kits por parceiro e estado">
        <table style={tableStyle}>
          <thead>
            <tr>
              <th style={cell}>Parceiro</th>
              {KIT_STATUSES.map((s) => <th key={s} style={cell}>{KIT_STATUS_PT[s]}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id ?? "none"}>
                <td style={cell}>{r.label}</td>
                {KIT_STATUSES.map((s) => <td key={s} style={cell}>{count(r.id, s)}</td>)}
              </tr>
            ))}
            <tr>
              <td style={cell}><strong>Total da rede</strong></td>
              {KIT_STATUSES.map((s) => <td key={s} style={cell}><strong>{total(s)}</strong></td>)}
            </tr>
          </tbody>
        </table>
        <s-paragraph>Fonte oficial: base de dados externa. O inventário Shopify não é lido nem alterado nesta fase.</s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
