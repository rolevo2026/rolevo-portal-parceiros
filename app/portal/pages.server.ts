import type { PrismaClient } from "@prisma/client";
import { formatLisbon, KIT_CONDITION_PT, KIT_STATUS_PT, MOVEMENT_ACTOR_PT } from "../lib/labels";
import { html, raw, type RawHtml } from "../lib/liquid-safe";
import type { PartnerContext } from "../lib/partner-auth.server";
import {
  KIT_PAGE_SIZE, KIT_STATUSES, kitQuerySchema, partnerAlerts, partnerHistory, partnerKits, partnerOrder,
  partnerOrders, partnerReturnsQueue, partnerSummary,
} from "../lib/partner-data.server";
import { flash, formGuard, layout, type PortalDeps } from "./portal.server";

const QR_SCRIPT = (p: string) => raw(`<script src="${p}/assets/qr.js" defer></script>`);

/** Campo de kit com botão "Ler QR" (câmara). O valor pode ser o ID, o URL do QR ou texto lido. */
function kitInput(id: string): RawHtml {
  return html`<label>Kit (QR ou código) <input type="text" name="kit" id="${id}" required maxlength="300"
      autocomplete="off" placeholder="PT-ROL-00001"></label>
    <button type="button" data-qr-target="${id}">Ler QR</button>`;
}

export async function renderSummary(db: PrismaClient, ctx: PartnerContext, url: URL, deps: PortalDeps): Promise<RawHtml> {
  const [{ counts, total }, alerts, orders] = await Promise.all([
    partnerSummary(db, ctx),
    partnerAlerts(db, ctx),
    db.reservation.count({ where: { shopId: ctx.shopId, partnerId: ctx.partnerId, status: "READY_FOR_HANDOVER" } }),
  ]);
  const cards = KIT_STATUSES.filter((s) => s !== "RETIRED" && s !== "HELD").map(
    (s) => html`<div class="card"><span>${KIT_STATUS_PT[s]}</span><b>${counts[s]}</b></div>`,
  );
  const p = ctx.pathPrefix;
  const alertRows = alerts.recent.length
    ? alerts.recent.map(
        (a) => html`<tr><td>${formatLisbon(a.createdAt)}</td><td>${a.readAt ? "" : raw('<span class="badge">novo</span> ')}${a.title}</td>
          <td>${a.reservationId ? html`<a href="${p}/pedidos/${a.reservationId}">abrir</a>` : ""}</td></tr>`,
      )
    : [html`<tr><td colspan="3">Sem alertas.</td></tr>`];
  return layout(
    ctx,
    "Portal de parceiros ROLEVO",
    html`${flash(url)}
      <div class="cards">
        <div class="card"><span>Pedidos para entrega</span><b>${orders}</b><a href="${p}/pedidos">ver</a></div>
        ${cards}
      </div>
      <p>Total de kits atribuídos a este ponto: <strong>${total}</strong></p>
      <h2>Alertas ${alerts.unread ? html`<span class="badge">${alerts.unread}</span>` : ""}</h2>
      <table><thead><tr><th>Data</th><th>Alerta</th><th></th></tr></thead><tbody>${alertRows}</tbody></table>
      ${alerts.unread
        ? html`<form method="post" action="${p}/alertas">${formGuard(deps, ctx, "alertas")}<button type="submit">Marcar todos como lidos</button></form>`
        : ""}`,
  );
}

export async function renderOrders(db: PrismaClient, ctx: PartnerContext, url: URL): Promise<RawHtml> {
  const { ready, delivered } = await partnerOrders(db, ctx);
  const p = ctx.pathPrefix;
  const readyRows = ready.length
    ? ready.map(
        (r) => html`<tr><td><a href="${p}/pedidos/${r.id}">${r.orderName}</a></td><td>${r.kitModel}</td>
          <td>${r.bindings[0]?.kit.serial ?? "—"}</td><td>${formatLisbon(r.createdAt)}</td>
          <td>${r.expectedReturnAt ? formatLisbon(r.expectedReturnAt) : "—"}</td>
          <td><a href="${p}/pedidos/${r.id}">Entregar</a></td></tr>`,
      )
    : [html`<tr><td colspan="6">Sem pedidos para entrega.</td></tr>`];
  const doneRows = delivered.length
    ? delivered.map(
        (r) => html`<tr><td>${r.orderName}</td><td>${r.handedOverAt ? formatLisbon(r.handedOverAt) : ""}</td>
          <td>${r.expectedReturnAt ? formatLisbon(r.expectedReturnAt) : "—"}</td><td>${r.status === "RETURNED" ? "Devolvido" : "Com o cliente"}</td></tr>`,
      )
    : [html`<tr><td colspan="4">Sem entregas nos últimos 30 dias.</td></tr>`];
  return layout(
    ctx,
    "Pedidos para entrega",
    html`${flash(url)}
      <table><thead><tr><th>Encomenda</th><th>Modelo</th><th>Kit cativo</th><th>Pedido em</th><th>Devolução prevista</th><th></th></tr></thead>
      <tbody>${readyRows}</tbody></table>
      <h2>Entregues (últimos 30 dias)</h2>
      <table><thead><tr><th>Encomenda</th><th>Entregue em</th><th>Devolução prevista</th><th>Situação</th></tr></thead>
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
          <p>Confirme a identidade do cliente pelo número da encomenda <strong>${r.orderName}</strong>.
             Leia o QR do kit que vai entregar (pode ser outro kit disponível do mesmo modelo).</p>
          ${kitInput("kit-entrega")}
          <p><button type="submit">Confirmar entrega</button></p>
        </form>${QR_SCRIPT(p)}`
      : html`<div class="msg">Estado: ${r.status === "HANDED_OVER" ? "Entregue ao cliente" : r.status === "RETURNED" ? "Devolvido" : r.status === "CANCELLED" ? "Cancelado" : "Indisponível"}.</div>`;
  return layout(
    ctx,
    `Encomenda ${r.orderName}`,
    html`${flash(url)}
      <p>Modelo: <strong>${r.kitModel}</strong> · Kit cativo: <strong>${reserved ?? "—"}</strong>
      ${r.expectedReturnAt ? html` · Devolução prevista: <strong>${formatLisbon(r.expectedReturnAt)}</strong>` : ""}</p>
      ${body}
      <p><a href="${p}/pedidos">Voltar aos pedidos</a></p>`,
  );
}

export async function renderReturns(db: PrismaClient, ctx: PartnerContext, url: URL, deps: PortalDeps): Promise<RawHtml> {
  const kits = await partnerReturnsQueue(db, ctx);
  const p = ctx.pathPrefix;
  const withCustomer = kits.filter((k) => k.status === "HANDED_OVER");
  const pending = kits.filter((k) => k.status === "RETURNED_PENDING_INSPECTION");
  const pendingRows = pending.length
    ? pending.map(
        (k) => html`<tr><td>${k.serial}</td><td>${formatLisbon(k.updatedAt)}</td><td>
          <form method="post" action="${p}/devolucoes" style="display:inline">
            ${formGuard(deps, ctx, "devolucoes")}<input type="hidden" name="intent" value="inspecao">
            <input type="hidden" name="kit" value="${k.serial}"><input type="hidden" name="resultado" value="OK">
            <button type="submit">Aprovar (fica disponível)</button></form>
          <form method="post" action="${p}/devolucoes" style="display:inline">
            ${formGuard(deps, ctx, "devolucoes")}<input type="hidden" name="intent" value="inspecao">
            <input type="hidden" name="kit" value="${k.serial}"><input type="hidden" name="resultado" value="NOK">
            <input type="text" name="motivo" required minlength="3" maxlength="500" placeholder="Motivo (obrigatório)">
            <button type="submit">Reprovar</button></form></td></tr>`,
      )
    : [html`<tr><td colspan="3">Sem kits a aguardar inspeção.</td></tr>`];
  return layout(
    ctx,
    "Devoluções e inspeção",
    html`${flash(url)}
      <form class="op" method="post" action="${p}/devolucoes">
        ${formGuard(deps, ctx, "devolucoes")}<input type="hidden" name="intent" value="devolucao">
        <p><strong>Receber devolução</strong> — só kits entregues por este ponto. O kit fica a aguardar inspeção.</p>
        ${kitInput("kit-devolucao")}
        <p><button type="submit">Registar devolução</button></p>
      </form>${QR_SCRIPT(p)}
      <h2>A aguardar inspeção</h2>
      <table><thead><tr><th>Kit</th><th>Recebido</th><th>Inspeção</th></tr></thead><tbody>${pendingRows}</tbody></table>
      <h2>Com clientes (${withCustomer.length})</h2>
      <p>${withCustomer.length ? withCustomer.map((k) => html`${k.serial} `) : "Nenhum."}</p>`,
  );
}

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
    "Histórico de movimentos",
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
  const options = KIT_STATUSES.map(
    (s) => html`<option value="${s}"${raw(query.status === s ? " selected" : "")}>${KIT_STATUS_PT[s]}</option>`,
  );
  const rows = kits.length
    ? kits.map(
        (k) => html`<tr><td>${k.serial}${k.isTest ? raw(' <span class="tag">TESTE</span>') : raw("")}</td>
          <td>${k.model}</td><td>${KIT_STATUS_PT[k.status]}</td>
          <td>${KIT_CONDITION_PT[k.condition]}</td><td>${formatLisbon(k.updatedAt)}</td></tr>`,
      )
    : [html`<tr><td colspan="5">Sem resultados.</td></tr>`];
  return layout(
    ctx,
    "Kits do ponto",
    html`<form method="get" action="${ctx.pathPrefix}/kits">
        <label>Série <input name="q" maxlength="40" value="${query.q ?? ""}"></label>
        <label>Estado <select name="estado"><option value="">Todos</option>${options}</select></label>
        <button type="submit">Pesquisar</button>
      </form>
      <table><thead><tr><th>Série</th><th>Modelo</th><th>Estado</th><th>Condição</th><th>Atualizado</th></tr></thead>
      <tbody>${rows}</tbody></table>
      ${kits.length === KIT_PAGE_SIZE ? html`<p><small>Mostrados os primeiros ${KIT_PAGE_SIZE}. Refine a pesquisa.</small></p>` : raw("")}`,
  );
}
