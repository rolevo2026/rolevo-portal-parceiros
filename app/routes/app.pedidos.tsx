import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { z } from "zod";
import prisma from "../db.server";
import { adminGate } from "../lib/admin-auth.server";
import { adminOpActor } from "../lib/admin.server";
import { formatLisbon, RESERVATION_STATUS_PT } from "../lib/labels";
import { OpError, OP_ERROR_PT } from "../lib/op-error";
import { assignReservationPartner, cancelReservation, createReservation } from "../lib/ops.server";
import { kickEmailDispatch } from "../lib/worker.server";
import { NoAccess, cell, tableStyle } from "../components/NoAccess";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const gate = await adminGate(request);
  if (!gate.ok) return { denied: gate };
  const shopId = gate.actor.shopId;
  const [exceptions, ready, recent, partners, models, failedEmails, failedHooks] = await Promise.all([
    prisma.reservation.findMany({ where: { shopId, status: "PENDING_ASSIGNMENT" }, orderBy: { createdAt: "asc" }, take: 200 }),
    prisma.reservation.findMany({
      where: { shopId, status: "READY_FOR_HANDOVER" }, orderBy: { createdAt: "asc" }, take: 200,
      include: { partner: { select: { code: true } }, bindings: { where: { active: true }, include: { kit: { select: { serial: true } } } } },
    }),
    prisma.reservation.findMany({
      where: { shopId, status: { in: ["HANDED_OVER", "RETURNED", "CANCELLED"] } }, orderBy: { updatedAt: "desc" }, take: 50,
      include: { partner: { select: { code: true } } },
    }),
    prisma.partner.findMany({ where: { shopId, status: "ACTIVE" }, orderBy: { code: "asc" }, select: { id: true, code: true, publicName: true } }),
    prisma.kit.findMany({ where: { shopId }, distinct: ["model"], select: { model: true } }),
    prisma.notification.count({ where: { shopId, channel: "EMAIL", status: "FAILED" } }),
    prisma.webhookReceipt.count({ where: { status: "FAILED" } }),
  ]);
  const fmt = (r: { createdAt: Date }) => formatLisbon(r.createdAt);
  return {
    denied: null,
    exceptions: exceptions.map((r) => ({ id: r.id, orderName: r.orderName, customer: r.customerName ?? "—", kitModel: r.kitModel, reason: r.exceptionReason, at: fmt(r) })),
    ready: ready.map((r) => ({ id: r.id, orderName: r.orderName, customer: r.customerName ?? "—", partner: r.partner?.code, partnerId: r.partnerId, kit: r.bindings[0]?.kit.serial, at: fmt(r) })),
    recent: recent.map((r) => ({ id: r.id, orderName: r.orderName, customer: r.customerName ?? "—", partner: r.partner?.code ?? "—", status: RESERVATION_STATUS_PT[r.status], at: formatLisbon(r.updatedAt) })),
    partners,
    models: models.map((m) => m.model),
    failedEmails,
    failedHooks,
    idem: globalThis.crypto.randomUUID(), // nova chave a cada carregamento (idempotência do formulário manual)
  };
};

const manualSchema = z.object({
  orderName: z.string().trim().min(2).max(40),
  partnerCode: z.string().trim().toUpperCase().max(40).optional(),
  customerName: z.string().trim().max(200).optional(),
  kitModel: z.string().trim().min(2).max(80),
});

export const action = async ({ request }: ActionFunctionArgs) => {
  const gate = await adminGate(request);
  if (!gate.ok) return new Response(null, { status: 403 });
  const form = Object.fromEntries(await request.formData());
  const actor = adminOpActor(gate.actor);
  try {
    switch (form.intent) {
      case "assign":
        await assignReservationPartner(prisma, actor, form);
        break;
      case "cancel":
        await cancelReservation(prisma, actor, form);
        break;
      case "manual": {
        const d = manualSchema.safeParse(form);
        const idem = z.string().uuid().safeParse(form.idem);
        if (!d.success || !idem.success) return { error: "Dados inválidos (encomenda e modelo obrigatórios)." };
        const { reservation } = await createReservation(prisma, actor, {
          idempotencyKey: `manual:${idem.data}`,
          orderName: d.data.orderName.startsWith("#") ? d.data.orderName : `#${d.data.orderName}`,
          kitModel: d.data.kitModel,
          partnerCode: d.data.partnerCode || null,
          customerName: d.data.customerName || null,
          source: "MANUAL",
          noPartnerReason: "Criado manualmente sem parceiro",
        });
        if (reservation.status !== "READY_FOR_HANDOVER") return { error: `Pedido criado em exceção: ${reservation.exceptionReason ?? ""}` };
        break;
      }
      default:
        return { error: "Operação desconhecida." };
    }
    kickEmailDispatch();
    return { ok: true };
  } catch (e) {
    if (e instanceof OpError) return { error: e.detail && e.code === "NO_STOCK" ? e.detail : OP_ERROR_PT[e.code] };
    throw e;
  }
};

export default function Pedidos() {
  const data = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>() as { error?: string; ok?: boolean } | undefined;
  if (data.denied) return <NoAccess {...data.denied} />;
  const head = (cols: string[]) => <thead><tr>{cols.map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>;
  return (
    <s-page heading="Pedidos de entrega">
      {result?.error && <s-banner tone="critical">{result.error}</s-banner>}
      {result?.ok && <s-banner tone="success">Operação registada.</s-banner>}
      {(data.failedEmails > 0 || data.failedHooks > 0) && (
        <s-banner tone="warning">
          Falhas a rever: {data.failedEmails} email(s) não enviados · {data.failedHooks} webhook(s) com erro.
        </s-banner>
      )}
      <s-section heading={`Por atribuir (${data.exceptions.length}) — a ROLEVO escolhe o parceiro de levantamento`}>
        <table style={tableStyle}>
          {head(["Encomenda", "Cliente", "Modelo", "Motivo", "Desde", "Atribuir / cancelar"])}
          <tbody>
            {data.exceptions.map((r) => (
              <tr key={r.id}>
                <td style={cell}>{r.orderName}</td><td style={cell}>{r.customer}</td><td style={cell}>{r.kitModel}</td><td style={cell}>{r.reason}</td><td style={cell}>{r.at}</td>
                <td style={cell}>
                  <Form method="post">
                    <input type="hidden" name="intent" value="assign" /><input type="hidden" name="reservationId" value={r.id} />
                    <select name="partnerId" required>{data.partners.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.publicName}</option>)}</select>{" "}
                    <input name="reason" placeholder="Motivo *" required minLength={3} /> <button type="submit">Atribuir</button>
                  </Form>
                  <Form method="post">
                    <input type="hidden" name="intent" value="cancel" /><input type="hidden" name="reservationId" value={r.id} />
                    <input name="reason" placeholder="Motivo *" required minLength={3} /> <button type="submit">Cancelar</button>
                  </Form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </s-section>
      <s-section heading={`Para entrega (${data.ready.length})`}>
        <table style={tableStyle}>
          {head(["Encomenda", "Cliente", "Parceiro", "Kit cativo", "Desde", "Mudar parceiro / cancelar"])}
          <tbody>
            {data.ready.map((r) => (
              <tr key={r.id}>
                <td style={cell}>{r.orderName}</td><td style={cell}>{r.customer}</td><td style={cell}>{r.partner}</td><td style={cell}>{r.kit}</td><td style={cell}>{r.at}</td>
                <td style={cell}>
                  <Form method="post">
                    <input type="hidden" name="intent" value="assign" /><input type="hidden" name="reservationId" value={r.id} />
                    <select name="partnerId" required>{data.partners.filter((p) => p.id !== r.partnerId).map((p) => <option key={p.id} value={p.id}>{p.code} — {p.publicName}</option>)}</select>{" "}
                    <input name="reason" placeholder="Motivo *" required minLength={3} /> <button type="submit">Mudar parceiro</button>
                  </Form>
                  <Form method="post">
                    <input type="hidden" name="intent" value="cancel" /><input type="hidden" name="reservationId" value={r.id} />
                    <input name="reason" placeholder="Motivo *" required minLength={3} /> <button type="submit">Cancelar (liberta o kit)</button>
                  </Form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </s-section>
      <s-section heading="Criar pedido manualmente (alternativa ao webhook)">
        <Form method="post">
          <input type="hidden" name="intent" value="manual" /><input type="hidden" name="idem" value={data.idem} />
          <p><label>Encomenda * <input name="orderName" required placeholder="#1001" /></label></p>
          <p><label>Cliente (nome) <input name="customerName" maxLength={200} placeholder="Nome de quem levanta" /></label></p>
          <p><label>Parceiro <select name="partnerCode"><option value="">(sem parceiro → exceção)</option>{data.partners.map((p) => <option key={p.id} value={p.code}>{p.code}</option>)}</select></label></p>
          <p><label>Modelo * <select name="kitModel" required>{data.models.map((m) => <option key={m} value={m}>{m}</option>)}</select></label></p>
          <button type="submit">Criar pedido</button>
        </Form>
      </s-section>
      <s-section heading="Últimos pedidos concluídos ou cancelados">
        <table style={tableStyle}>
          {head(["Encomenda", "Cliente", "Parceiro", "Estado", "Atualizado"])}
          <tbody>{data.recent.map((r) => <tr key={r.id}><td style={cell}>{r.orderName}</td><td style={cell}>{r.customer}</td><td style={cell}>{r.partner}</td><td style={cell}>{r.status}</td><td style={cell}>{r.at}</td></tr>)}</tbody>
        </table>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
