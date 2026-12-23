import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { z } from "zod";
import prisma from "../db.server";
import { adminGate } from "../lib/admin-auth.server";
import {
  AdminInputError, addPartnerUser, checkMetafields, revokePartnerUser, setPartnerStatus, updatePartner, type MetafieldCheck,
} from "../lib/admin.server";
import { formatLisbon } from "../lib/labels";
import { NoAccess, cell, tableStyle } from "../components/NoAccess";

const CHECK_PT: Record<MetafieldCheck, string> = {
  OK: "Coincide",
  MISSING: "Metacampo em falta — acesso negado",
  MISMATCH: "Metacampo aponta para outro parceiro — acesso negado",
  INVALID: "Metacampo inválido — acesso negado",
  CUSTOMER_NOT_FOUND: "Cliente não encontrado no Shopify",
  ERROR: "Não foi possível verificar (Shopify indisponível)",
};

const EDIT_LABELS = {
  publicName: "Nome público",
  contactEmail: "Email operacional (recebe os pedidos para entrega)",
  addressLine1: "Morada",
  addressLine2: "Morada (linha 2)",
  postalCode: "Código postal",
  city: "Localidade",
  countryCode: "País (ISO)",
  latitude: "Latitude",
  longitude: "Longitude",
  publicPhone: "Telefone público",
  pickupInstructions: "Instruções de levantamento",
  internalNotes: "Notas internas",
} as const;

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const gate = await adminGate(request);
  if (!gate.ok) return { denied: gate };
  const id = z.string().uuid().safeParse(params.id);
  if (!id.success) throw new Response("Não encontrado", { status: 404 });
  const partner = await prisma.partner.findFirst({
    where: { id: id.data, shopId: gate.actor.shopId },
    include: { users: { orderBy: { createdAt: "asc" } } },
  });
  if (!partner) throw new Response("Não encontrado", { status: 404 });
  const active = partner.users.filter((u) => u.status === "ACTIVE");
  const checks = await checkMetafields(gate.graphql, active.map((u) => ({ id: u.id, customerGid: u.customerGid, partnerCode: partner.code })));
  const audit = await prisma.auditLog.findMany({
    where: { shopId: gate.actor.shopId, resourceId: { in: [partner.id, ...partner.users.map((u) => u.id)] } },
    orderBy: { occurredAt: "desc" },
    take: 30,
  });
  return {
    denied: null,
    partner: {
      id: partner.id, code: partner.code, publicName: partner.publicName, status: partner.status,
      address: [partner.addressLine1, partner.addressLine2, partner.postalCode, partner.city, partner.countryCode].filter(Boolean).join(", "),
      edit: {
        publicName: partner.publicName, addressLine1: partner.addressLine1, addressLine2: partner.addressLine2 ?? "",
        postalCode: partner.postalCode, city: partner.city, countryCode: partner.countryCode,
        latitude: partner.latitude?.toString() ?? "", longitude: partner.longitude?.toString() ?? "",
        publicPhone: partner.publicPhone ?? "", pickupInstructions: partner.pickupInstructions ?? "",
        internalNotes: partner.internalNotes ?? "", contactEmail: partner.contactEmail ?? "",
      },
      operatedByRolevo: partner.operatedByRolevo,
      pickupPoint: partner.isPublic && partner.acceptsReservations,
    },
    users: partner.users.map((u) => ({
      id: u.id, customerGid: u.customerGid, role: u.role, status: u.status,
      createdAt: formatLisbon(u.createdAt), check: u.status === "ACTIVE" ? checks[u.id] : null,
    })),
    audit: audit.map((a) => ({ id: String(a.id), when: formatLisbon(a.occurredAt), action: a.action, actor: a.actorRef, reason: a.reason ?? "" })),
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const gate = await adminGate(request);
  if (!gate.ok) return new Response(null, { status: 403 });
  const form = Object.fromEntries(await request.formData());
  const partnerId = params.id;
  try {
    switch (form.intent) {
      case "status":
        await setPartnerStatus(prisma, gate.actor, { partnerId, status: form.status, reason: form.reason });
        break;
      case "add-user":
        await addPartnerUser(prisma, gate.actor, { partnerId, customerGid: form.customerId, role: form.role, reason: form.reason });
        break;
      case "edit":
        await updatePartner(prisma, gate.actor, { ...form, partnerId });
        break;
      case "revoke-user": {
        const pu = await prisma.partnerUser.findFirst({ where: { id: String(form.partnerUserId), partnerId, shopId: gate.actor.shopId } });
        if (!pu) return { errors: ["associação inexistente"] };
        await revokePartnerUser(prisma, gate.actor, { partnerUserId: pu.id, reason: form.reason });
        break;
      }
      default:
        return { errors: ["operação desconhecida"] };
    }
    return { ok: true };
  } catch (e) {
    if (e instanceof AdminInputError) return { errors: e.issues };
    throw e;
  }
};

export default function Parceiro() {
  const data = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>() as { errors?: string[]; ok?: boolean } | undefined;
  if (data.denied) return <NoAccess {...data.denied} />;
  const { partner, users, audit } = data;
  const suspended = partner.status === "SUSPENDED";
  return (
    <s-page heading={`${partner.code} — ${partner.publicName}`}>
      {result?.errors && <s-banner tone="critical">{result.errors.join(" · ")}</s-banner>}
      {result?.ok && <s-banner tone="success">Operação registada.</s-banner>}
      <s-section heading="Estado">
        <s-paragraph>{partner.address}</s-paragraph>
        <s-paragraph>Estado: <strong>{suspended ? "Suspenso (sem acesso ao portal)" : "Ativo"}</strong></s-paragraph>
        <Form method="post">
          <input type="hidden" name="intent" value="status" />
          <input type="hidden" name="status" value={suspended ? "ACTIVE" : "SUSPENDED"} />
          <label>Motivo * <input name="reason" required minLength={3} maxLength={500} /></label>{" "}
          <button type="submit">{suspended ? "Reativar" : "Suspender (revoga o acesso de imediato)"}</button>
        </Form>
      </s-section>
      <s-section heading="Dados do parceiro">
        <Form method="post">
          <input type="hidden" name="intent" value="edit" />
          {(Object.entries(EDIT_LABELS) as [keyof typeof EDIT_LABELS, string][]).map(([k, label]) => (
            <p key={k}><label>{label}<br /><input name={k} defaultValue={partner.edit[k]} style={{ width: "100%" }}
              required={["publicName", "addressLine1", "postalCode", "city", "countryCode"].includes(k)} /></label></p>
          ))}
          <p><label><input type="checkbox" name="operatedByRolevo" defaultChecked={partner.operatedByRolevo} /> Stock próprio ROLEVO</label></p>
          <p><label><input type="checkbox" name="pickupPoint" defaultChecked={partner.pickupPoint} /> Ponto de levantamento visível no carrinho da loja</label></p>
          <p><label>Motivo da alteração * <input name="reason" required minLength={3} maxLength={500} /></label></p>
          <button type="submit">Guardar dados</button>
        </Form>
        <s-paragraph>O código ({partner.code}) não é editável: está nos metacampos dos clientes e nos QR dos kits.</s-paragraph>
      </s-section>
      <s-section heading="Utilizadores do portal (clientes Shopify)">
        <s-paragraph>
          Para o acesso funcionar, o cliente tem de ter o metacampo rolevo.partner_id = {partner.code} no admin Shopify
          e uma associação ativa aqui. Qualquer divergência nega o acesso.
        </s-paragraph>
        <table style={tableStyle}>
          <thead><tr>{["Cliente", "Função", "Estado", "Metacampo", "Desde", ""].map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td style={cell}>{u.customerGid.replace("gid://shopify/Customer/", "")}</td>
                <td style={cell}>{u.role === "MANAGER" ? "Responsável" : "Operador"}</td>
                <td style={cell}>{u.status === "ACTIVE" ? "Ativo" : "Revogado"}</td>
                <td style={cell}>{u.check ? CHECK_PT[u.check] : "—"}</td>
                <td style={cell}>{u.createdAt}</td>
                <td style={cell}>
                  {u.status === "ACTIVE" && (
                    <Form method="post">
                      <input type="hidden" name="intent" value="revoke-user" />
                      <input type="hidden" name="partnerUserId" value={u.id} />
                      <input name="reason" placeholder="Motivo *" required minLength={3} maxLength={500} />{" "}
                      <button type="submit">Revogar</button>
                    </Form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Form method="post">
          <input type="hidden" name="intent" value="add-user" />
          <p><label>ID do cliente Shopify (número) * <input name="customerId" required pattern="[0-9]{1,20}" /></label></p>
          <p><label>Função <select name="role" defaultValue="OPERATOR"><option value="OPERATOR">Operador</option><option value="MANAGER">Responsável</option></select></label></p>
          <p><label>Motivo * <input name="reason" required minLength={3} maxLength={500} /></label></p>
          <button type="submit">Associar cliente</button>
        </Form>
      </s-section>
      <s-section heading="Auditoria (últimos 30)">
        <table style={tableStyle}>
          <thead><tr>{["Data", "Ação", "Autor", "Motivo"].map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>
          <tbody>{audit.map((a) => <tr key={a.id}><td style={cell}>{a.when}</td><td style={cell}>{a.action}</td><td style={cell}>{a.actor}</td><td style={cell}>{a.reason}</td></tr>)}</tbody>
        </table>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
