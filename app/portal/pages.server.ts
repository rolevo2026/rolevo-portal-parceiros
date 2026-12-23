import type { PrismaClient } from "@prisma/client";
import { formatLisbon, KIT_CONDITION_PT, KIT_STATUS_PT, MOVEMENT_ACTOR_PT } from "../lib/labels";
import { html, raw, type RawHtml } from "../lib/liquid-safe";
import type { PartnerContext } from "../lib/partner-auth.server";
import {
  KIT_PAGE_SIZE, KIT_STATUSES, kitQuerySchema, partnerHistory, partnerKits, partnerOrder, partnerOrders,
  partnerReturnsQueue,
} from "../lib/partner-data.server";
import { flash, formGuard, layout, type PortalDeps } from "./portal.server";

const QR_SCRIPT = (p: string) => raw(`<script src="${p}/assets/qr.js" defer></script>`);

/** Campo de kit com botão "Ler QR" (câmara). O valor pode ser o ID, o URL do QR ou texto lido. */
function kitInput(id: string, required = true): RawHtml {
  return html`<label>Kit (QR ou código) <input type="text" name="kit" id="${id}"${raw(required ? " required" : "")} maxlength="300"
      autocomplete="off" placeholder="PT-ROL-00001"></label>
    <button type="button" data-qr-target="${id}">Ler QR</button>`;
}

const customer = (name: string | null) => name ?? "—";

// --- Pedidos para entrega (página inicial do portal) --------------------------------------------

export async function renderOrders(db: PrismaClient, ctx: PartnerContext, url: URL): Promise<RawHtml> {
  const { ready, delivered } = await partnerOrders(db, ctx);
  const p = ctx.pathPrefix;
  const readyRows = ready.length
    ? ready.map(
        (r) => html`<tr><td><a href="${p}/pedidos/${r.id}">${r.orderName}</a></td><td><strong>${customer(r.customerName)}</strong></td>
          <td>${r.kitModel}</td><td>${r.bindings[0]?.kit.serial ?? "—"}</td><td>${formatLisbon(r.createdAt)}</td>
          <td><a href="${p}/pedidos/${r.id}">Entregar</a></td></tr>`,
      )
    : [html`<tr><td colspan="6">Sem pedidos para entrega.</td></tr>`];
  const doneRows = delivered.length
    ? delivered.map(
        (r) => html`<tr><td>${r.orderName}</td><td>${customer(r.customerName)}</td><td>${r.handedOverAt ? formatLisbon(r.handedOverAt) : ""}</td>
          <td>${r.expectedReturnAt ? formatLisbon(r.expectedReturnAt) : "—"}</td><td>${r.status === "RETURNED" ? "Devolvido" : "Com o cliente"}</td></tr>`,
      )
    : [html`<tr><td colspan="5">Sem entregas nos últimos 30 dias.</td></tr>`];
  return layout(
    ctx,
    "Pedidos para entrega",
    html`${flash(url)}
      <p>Encomendas da loja ROLEVO com levantamento neste ponto. Confirme o nome do cliente antes de entregar.</p>
      <table><thead><tr><th>Encomenda</th><th>Cliente</th><th>Modelo</th><th>Kit</th><th>Pedido em</th><th></th></tr></thead>
      <tbody>${readyRows}</tbody></table>
      <h2>Entregues (últimos 30 dias)</h2>
      <table><thead><tr><th>Encomenda</th><th>Cliente</th><th>Entregue em</th><th>Devolução prevista</th><th>Situação</th></tr></thead>
      <tbody>${doneRows}</tbody></table>`,
  );
}

export async function renderOrderDetail(db: PrismaClient, ctx: PartnerContext, url: URL, id: string, deps: PortalDeps): Promise<RawHtml | null> {
  const r = await partnerOrder(db, ctx, id);
  if (!r) return null;
  const p = ctx.pathPrefix;
  const reserved = r.bindings[0]?.kit.serial;
  const body =
    r.status === "READY_FOR_HANDOVER"
      ? html`<form class="op" method="post" action="${p}/pedidos/${r.id}">
          ${formGuard(deps, ctx, `entrega:${r.id}`)}
          <p>Antes de entregar, confirme que a pessoa é <strong>${customer(r.customerName)}</strong>
             e que indica a encomenda <strong>${r.orderName}</strong>.</p>
          <p><button type="submit">Confirmar entrega do kit ${reserved ?? ""}</button></p>
          <details><summary>Vai entregar outro kit do mesmo modelo?</summary>
            <p>Leia o QR (ou escreva o código) do kit que vai entregar. O kit indicado acima volta a ficar disponível.</p>
            ${kitInput("kit-entrega", false)}
          </details>
        </form>${QR_SCRIPT(p)}`
      : html`<div class="msg">Estado: ${r.status === "HANDED_OVER" ? "Entregue ao cliente" : r.status === "RETURNED" ? "Devolvido" : r.status === "CANCELLED" ? "Cancelado" : "Indisponível"}.</div>`;
  return layout(
    ctx,
    `Encomenda ${r.orderName}`,
    html`${flash(url)}
      <p>Cliente: <strong>${customer(r.customerName)}</strong> · Modelo: <strong>${r.kitModel}</strong> · Kit: <strong>${reserved ?? "—"}</strong>
      ${r.expectedReturnAt ? html` · Devolução prevista: <strong>${formatLisbon(r.expectedReturnAt)}</strong>` : ""}</p>
      ${body}
      <p><a href="${p}/pedidos">Voltar aos pedidos</a></p>`,
  );
}

// --- Devoluções: Recebido -> Em validação -> Disponível | Não conforme -------------------------------

function kitButton(deps: PortalDeps, ctx: PartnerContext, intent: string, serial: string, label: string, extra: RawHtml = raw("")): RawHtml {
  return html`<form method="post" action="${ctx.pathPrefix}/devolucoes" style="display:inline">
    ${formGuard(deps, ctx, "devolucoes")}<input type="hidden" name="intent" value="${intent}">
    <input type="hidden" name="kit" value="${serial}">${extra}<button type="submit">${label}</button></form>`;
}

export async function renderReturns(db: PrismaClient, ctx: PartnerContext, url: URL, deps: PortalDeps): Promise<RawHtml> {
  const { withCustomer, received, validating } = await partnerReturnsQueue(db, ctx);
  const p = ctx.pathPrefix;

  const customerRows = withCustomer.length
    ? withCustomer.map((r) => {
        const serial = r.bindings[0]?.kit.serial;
        return html`<tr><td>${r.orderName}</td><td>${customer(r.customerName)}</td><td>${serial ?? "—"}</td>
          <td>${r.handedOverAt ? formatLisbon(r.handedOverAt) : ""}</td><td>${r.expectedReturnAt ? formatLisbon(r.expectedReturnAt) : "—"}</td>
          <td>${serial ? kitButton(deps, ctx, "devolucao", serial, "Recebido") : ""}</td></tr>`;
      })
    : [html`<tr><td colspan="6">Nenhum kit com clientes.</td></tr>`];

  const receivedRows = received.length
    ? received.map(
        (k) => html`<tr><td>${k.serial}</td><td>${k.model}</td><td>${formatLisbon(k.updatedAt)}</td>
          <td>${kitButton(deps, ctx, "validar", k.serial, "Iniciar validação")}</td></tr>`,
      )
    : [html`<tr><td colspan="4">Nenhum kit recebido por validar.</td></tr>`];

  const validatingRows = validating.length
    ? validating.map(
        (k) => html`<tr><td>${k.serial}</td><td>${k.model}</td><td>${formatLisbon(k.updatedAt)}</td><td>
          ${kitButton(deps, ctx, "inspecao", k.serial, "Tudo OK — repor em stock", raw('<input type="hidden" name="resultado" value="OK">'))}
          ${kitButton(
            deps,
            ctx,
            "inspecao",
            k.serial,
            "Não conforme",
            raw('<input type="hidden" name="resultado" value="NOK"><input type="text" name="motivo" required minlength="3" maxlength="500" placeholder="O que está mal? (obrigatório)"> '),
          )}</td></tr>`,
      )
    : [html`<tr><td colspan="4">Nenhum kit em validação.</td></tr>`];

  return layout(
    ctx,
    "Devoluções",
    html`${flash(url)}
      <p>1. <strong>Recebido</strong> → 2. <strong>Em validação</strong> → 3. <strong>Disponível</strong> (tudo OK) ou <strong>Não conforme</strong>.
         Só pode receber kits entregues por este ponto.</p>
      <h2>Com clientes (${withCustomer.length})</h2>
      <table><thead><tr><th>Encomenda</th><th>Cliente</th><th>Kit</th><th>Entregue em</th><th>Devolução prevista</th><th></th></tr></thead>
      <tbody>${customerRows}</tbody></table>
      <form class="op" method="post" action="${p}/devolucoes">
        ${formGuard(deps, ctx, "devolucoes")}<input type="hidden" name="intent" value="devolucao">
        <p>Ou registe a receção lendo o QR do kit:</p>
        ${kitInput("kit-devolucao")}
        <p><button type="submit">Recebido</button></p>
      </form>${QR_SCRIPT(p)}
      <h2>1. Recebidos — por validar (${received.length})</h2>
      <table><thead><tr><th>Kit</th><th>Modelo</th><th>Recebido em</th><th></th></tr></thead><tbody>${receivedRows}</tbody></table>
      <h2>2. Em validação (${validating.length})</h2>
      <table><thead><tr><th>Kit</th><th>Modelo</th><th>Desde</th><th>Resultado</th></tr></thead><tbody>${validatingRows}</tbody></table>`,
  );
}

// --- Kits em stock e histórico ------------------------------------------------------------------------

export async function renderHistory(db: PrismaClient, ctx: PartnerContext): Promise<RawHtml> {
  const rows = await partnerHistory(db, ctx);
  const body = rows.length
    ? rows.map(
        (m) => html`<tr><td>${formatLisbon(m.occurredAt)}</td><td>${m.serial}</td>
          <td>${m.fromStatus ? KIT_STATUS_PT[m.fromStatus] : "—"} → ${KIT_STATUS_PT[m.toStatus]}</td>
          <td>${m.reason}</td><td>${MOVEMENT_ACTOR_PT[m.actorType]}</td></tr>`,
      )
    : [html`<tr><td colspan="5">Sem movimentos.</td></tr>`];
  return layout(
    ctx,
    "Histórico",
    html`<table><thead><tr><th>Data</th><th>Kit</th><th>Estado</th><th>Motivo</th><th>Origem</th></tr></thead><tbody>${body}</tbody></table>
      <p><small>Últimos 100 movimentos deste ponto.</small></p>`,
  );
}

export async function renderKits(db: PrismaClient, ctx: PartnerContext, url: URL): Promise<RawHtml> {
  const query = kitQuerySchema.parse({
    q: url.searchParams.get("q") ?? undefined,
    status: url.searchParams.get("estado") ?? undefined,
  });
  const kits = await partnerKits(db, ctx, query);
  const options = KIT_STATUSES.filter((s) => s !== "HELD" && s !== "IN_TRANSIT").map(
    (s) => html`<option value="${s}"${raw(query.status === s ? " selected" : "")}>${KIT_STATUS_PT[s]}</option>`,
  );
  const available = kits.filter((k) => k.status === "AVAILABLE").length;
  const rows = kits.length
    ? kits.map(
        (k) => html`<tr><td>${k.serial}${k.isTest ? raw(' <span class="tag">TESTE</span>') : raw("")}</td>
          <td>${k.model}</td><td>${KIT_STATUS_PT[k.status]}</td>
          <td>${KIT_CONDITION_PT[k.condition]}</td><td>${formatLisbon(k.updatedAt)}</td></tr>`,
      )
    : [html`<tr><td colspan="5">Sem resultados.</td></tr>`];
  return layout(
    ctx,
    "Kits em stock",
    html`<p>Disponíveis nesta lista: <strong>${available}</strong></p>
      <form method="get" action="${ctx.pathPrefix}/kits">
        <label>Série <input name="q" maxlength="40" value="${query.q ?? ""}"></label>
        <label>Estado <select name="estado"><option value="">Todos</option>${options}</select></label>
        <button type="submit">Pesquisar</button>
      </form>
      <table><thead><tr><th>Série</th><th>Modelo</th><th>Estado</th><th>Condição</th><th>Atualizado</th></tr></thead>
      <tbody>${rows}</tbody></table>
      ${kits.length === KIT_PAGE_SIZE ? html`<p><small>Mostrados os primeiros ${KIT_PAGE_SIZE}. Refine a pesquisa.</small></p>` : raw("")}`,
  );
}
