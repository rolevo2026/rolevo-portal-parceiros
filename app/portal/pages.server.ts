import type { KitStatus, PrismaClient } from "@prisma/client";
import { formatLisbon, KIT_CONDITION_PT, KIT_STATUS_PT, MOVEMENT_ACTOR_PT } from "../lib/labels";
import { html, raw, type RawHtml } from "../lib/liquid-safe";
import type { PartnerContext } from "../lib/partner-auth.server";
import {
  KIT_PAGE_SIZE, kitQuerySchema, partnerHistory, partnerKits, partnerNavCounts, partnerOrder, partnerOrders,
  partnerReturnsQueue, partnerSummary,
} from "../lib/partner-data.server";
import { flash, formGuard, layout, type PortalDeps } from "./portal.server";

const QR_SCRIPT = (p: string) => raw(`<script src="${p}/assets/qr.js" defer></script>`);

/** Campo de kit com botão "Ler QR" (câmara). O valor pode ser o ID, o URL do QR ou texto lido. */
function kitInput(id: string, required = true): RawHtml {
  return html`<label class="sr" for="${id}">Kit (QR ou código)</label>
    <div class="inline"><input type="text" name="kit" id="${id}"${raw(required ? " required" : "")} maxlength="300"
      autocomplete="off" placeholder="Código do kit, ex.: PT-ROL-00001">
    <button type="button" class="btn ghost" data-qr-target="${id}">📷 Ler QR</button></div>`;
}

const customer = (name: string | null) => name ?? "Cliente sem nome";

function initials(name: string | null): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toUpperCase() || "?";
}

const STATUS_TONE: Partial<Record<KitStatus, string>> = {
  AVAILABLE: "p-ok",
  RESERVED: "p-info",
  HANDED_OVER: "p-mute",
  RETURN_RECEIVED: "p-warn",
  RETURNED_PENDING_INSPECTION: "p-warn",
  UNAVAILABLE: "p-bad",
  RETIRED: "p-bad",
};
const statusPill = (s: KitStatus) => html`<span class="pill ${STATUS_TONE[s] ?? "p-mute"}">${KIT_STATUS_PT[s]}</span>`;

const empty = (text: string) => html`<div class="empty">${text}</div>`;

// --- Pedidos para entrega (página inicial do portal) --------------------------------------------

export async function renderOrders(db: PrismaClient, ctx: PartnerContext, url: URL): Promise<RawHtml> {
  const [{ ready, delivered }, counts] = await Promise.all([partnerOrders(db, ctx), partnerNavCounts(db, ctx)]);
  const p = ctx.pathPrefix;
  const readyCards = ready.length
    ? html`<div class="grid">${ready.map(
        (r) => html`<article class="card"><div class="row">
          <span class="av" aria-hidden="true">${initials(r.customerName)}</span>
          <div class="grow"><div class="who">${customer(r.customerName)}</div>
            <div class="meta">Encomenda <strong>${r.orderName}</strong> · ${r.kitModel} · pedido ${formatLisbon(r.createdAt)}</div>
            <div class="meta">Kit <span class="kit mono">${r.bindings[0]?.kit.serial ?? "—"}</span></div></div>
          <a class="btn" href="${p}/pedidos/${r.id}">Entregar →</a></div></article>`,
      )}</div>`
    : empty("Sem pedidos para entrega. Quando um cliente escolher este ponto, o pedido aparece aqui e recebe um email.");
  const doneRows = delivered.length
    ? html`<div class="grid">${delivered.map(
        (r) => html`<div class="card"><div class="row"><div class="grow"><strong>${customer(r.customerName)}</strong>
          <div class="meta">${r.orderName} · entregue ${r.handedOverAt ? formatLisbon(r.handedOverAt) : ""}${r.expectedReturnAt ? html` · devolução prevista ${formatLisbon(r.expectedReturnAt)}` : ""}</div></div>
          ${r.status === "RETURNED" ? html`<span class="pill p-ok">Devolvido</span>` : html`<span class="pill p-info">Com o cliente</span>`}</div></div>`,
      )}</div>`
    : empty("Sem entregas nos últimos 30 dias.");
  return layout(
    ctx,
    "Pedidos para entrega",
    html`${flash(url)}
      <div class="kpis">
        <div class="kpi hot"><span>Por entregar</span><b>${counts.pedidos}</b></div>
        <a class="kpi" href="${p}/devolucoes"><span>Com clientes</span><b>${counts.comClientes}</b></a>
        <a class="kpi" href="${p}/devolucoes"><span>Devoluções a tratar</span><b>${counts.devolucoes}</b></a>
      </div>
      <h2>Por entregar <span class="cnt">${ready.length}</span></h2>
      ${readyCards}
      <h2>Entregues nos últimos 30 dias <span class="cnt">${delivered.length}</span></h2>
      ${doneRows}`,
    { tab: "pedidos", counts, subtitle: "Encomendas com levantamento neste ponto. Confirme o nome do cliente antes de entregar." },
  );
}

export async function renderOrderDetail(db: PrismaClient, ctx: PartnerContext, url: URL, id: string, deps: PortalDeps): Promise<RawHtml | null> {
  const r = await partnerOrder(db, ctx, id);
  if (!r) return null;
  const counts = await partnerNavCounts(db, ctx);
  const p = ctx.pathPrefix;
  const reserved = r.bindings[0]?.kit.serial;
  const head = html`<div class="row"><span class="av" aria-hidden="true">${initials(r.customerName)}</span>
    <div class="grow"><div class="who">${customer(r.customerName)}</div>
    <div class="meta">Encomenda <strong>${r.orderName}</strong> · ${r.kitModel}${r.expectedReturnAt ? html` · devolução prevista ${formatLisbon(r.expectedReturnAt)}` : ""}</div></div></div>`;
  const body =
    r.status === "READY_FOR_HANDOVER"
      ? html`<form method="post" action="${p}/pedidos/${r.id}">
          ${formGuard(deps, ctx, `entrega:${r.id}`)}
          <ol class="check">
            <li><b>1</b><span>Confirme que a pessoa é <strong>${customer(r.customerName)}</strong> e que indica a encomenda <strong>${r.orderName}</strong>.</span></li>
            <li><b>2</b><span>Verifique com o cliente que o kit <span class="kit mono">${reserved ?? "—"}</span> está completo.</span></li>
            <li><b>3</b><span>Entregue o kit e confirme abaixo.</span></li>
          </ol>
          <button type="submit" class="btn big ok">✓ Confirmar entrega</button>
          <details><summary>Vai entregar outro kit do mesmo modelo?</summary>
            <p class="meta">Leia o QR (ou escreva o código) do kit que vai entregar. O kit ${reserved ?? ""} volta a ficar disponível.</p>
            ${kitInput("kit-entrega", false)}
          </details>
        </form>${QR_SCRIPT(p)}`
      : html`<p><span class="pill ${r.status === "HANDED_OVER" ? "p-info" : r.status === "RETURNED" ? "p-ok" : "p-mute"}">${
          r.status === "HANDED_OVER" ? "Entregue ao cliente" : r.status === "RETURNED" ? "Devolvido" : r.status === "CANCELLED" ? "Cancelado" : "Indisponível"
        }</span></p>`;
  return layout(
    ctx,
    `Encomenda ${r.orderName}`,
    html`${flash(url)}<section class="card hero">${head}${body}</section>
      <p><a class="btn ghost" href="${p}/pedidos">← Voltar aos pedidos</a></p>`,
    { tab: "pedidos", counts },
  );
}

// --- Devoluções: Recebido -> Em validação -> Disponível | Não conforme -------------------------------

function kitButton(deps: PortalDeps, ctx: PartnerContext, intent: string, serial: string, label: string, cls = "btn", extra: RawHtml = raw("")): RawHtml {
  return html`<form method="post" action="${ctx.pathPrefix}/devolucoes" class="inline">
    ${formGuard(deps, ctx, "devolucoes")}<input type="hidden" name="intent" value="${intent}">
    <input type="hidden" name="kit" value="${serial}">${extra}<button type="submit" class="${cls}">${label}</button></form>`;
}

export async function renderReturns(db: PrismaClient, ctx: PartnerContext, url: URL, deps: PortalDeps): Promise<RawHtml> {
  const [{ withCustomer, received, validating }, counts] = await Promise.all([partnerReturnsQueue(db, ctx), partnerNavCounts(db, ctx)]);
  const p = ctx.pathPrefix;

  const customerCards = withCustomer.length
    ? html`<div class="grid">${withCustomer.map((r) => {
        const serial = r.bindings[0]?.kit.serial;
        return html`<article class="card"><div class="who">${customer(r.customerName)}</div>
          <div class="meta">${r.orderName} · kit <span class="kit mono">${serial ?? "—"}</span></div>
          <div class="meta">Entregue ${r.handedOverAt ? formatLisbon(r.handedOverAt) : "—"}${r.expectedReturnAt ? html` · prevista ${formatLisbon(r.expectedReturnAt)}` : ""}</div>
          ${serial ? html`<p>${kitButton(deps, ctx, "devolucao", serial, "Recebido")}</p>` : ""}</article>`;
      })}</div>`
    : empty("Nenhum kit com clientes.");

  const receivedCards = received.length
    ? html`<div class="grid">${received.map(
        (k) => html`<article class="card"><div class="row"><span class="kit mono">${k.serial}</span>${statusPill(k.status)}</div>
          <div class="meta">${k.model} · recebido ${formatLisbon(k.updatedAt)}</div>
          <p>${kitButton(deps, ctx, "validar", k.serial, "Iniciar validação")}</p></article>`,
      )}</div>`
    : empty("Nenhum kit recebido por validar.");

  const validatingCards = validating.length
    ? html`<div class="grid">${validating.map(
        (k) => html`<article class="card"><div class="row"><span class="kit mono">${k.serial}</span>${statusPill(k.status)}</div>
          <div class="meta">${k.model} · desde ${formatLisbon(k.updatedAt)}</div>
          <p>${kitButton(deps, ctx, "inspecao", k.serial, "✓ Tudo OK — repor em stock", "btn ok", raw('<input type="hidden" name="resultado" value="OK">'))}</p>
          <details><summary>Não conforme?</summary>
            ${kitButton(deps, ctx, "inspecao", k.serial, "Não conforme", "btn bad",
              raw('<input type="hidden" name="resultado" value="NOK"><input type="text" name="motivo" required minlength="3" maxlength="500" placeholder="O que está mal? (obrigatório)">'))}
          </details></article>`,
      )}</div>`
    : empty("Nenhum kit em validação.");

  return layout(
    ctx,
    "Devoluções",
    html`${flash(url)}
      <div class="steps" aria-label="Passos da devolução">
        <div class="step"><small>1 · Recebido</small><b>${received.length}</b></div>
        <div class="step"><small>2 · Em validação</small><b>${validating.length}</b></div>
        <div class="step"><small>3 · Disponível</small><b>✓</b></div>
      </div>
      <p class="meta">Só pode receber kits entregues por este ponto. Nenhum kit volta ao stock sem validação.</p>
      <div class="cols">
        <section class="col"><h2>Com clientes <span class="cnt">${withCustomer.length}</span></h2>
          ${customerCards}
          <form class="card" method="post" action="${p}/devolucoes" style="margin-top:10px">
            ${formGuard(deps, ctx, "devolucoes")}<input type="hidden" name="intent" value="devolucao">
            <strong>Receber por QR</strong><p class="meta">Leia o QR do kit devolvido.</p>
            ${kitInput("kit-devolucao")}
            <p><button type="submit" class="btn">Recebido</button></p>
          </form>${QR_SCRIPT(p)}
        </section>
        <section class="col"><h2>1. Recebidos — por validar <span class="cnt">${received.length}</span></h2>${receivedCards}</section>
        <section class="col"><h2>2. Em validação <span class="cnt">${validating.length}</span></h2>${validatingCards}</section>
      </div>`,
    { tab: "devolucoes", counts, subtitle: "Recebido → Em validação → Disponível (tudo OK) ou Não conforme." },
  );
}

// --- Kits em stock e histórico ------------------------------------------------------------------------

export async function renderHistory(db: PrismaClient, ctx: PartnerContext): Promise<RawHtml> {
  const [rows, counts] = await Promise.all([partnerHistory(db, ctx), partnerNavCounts(db, ctx)]);
  const body = rows.length
    ? html`<ol class="tl">${rows.map(
        (m) => html`<li><div class="row"><span class="kit mono">${m.serial}</span>
          <span class="meta">${m.fromStatus ? KIT_STATUS_PT[m.fromStatus] : "—"} → </span>${statusPill(m.toStatus)}</div>
          <div class="meta">${formatLisbon(m.occurredAt)} · ${MOVEMENT_ACTOR_PT[m.actorType]} · ${m.reason}</div></li>`,
      )}</ol>`
    : empty("Sem movimentos.");
  return layout(
    ctx,
    "Histórico",
    html`<section class="card">${body}</section><p><small>Últimos 100 movimentos deste ponto.</small></p>`,
    { tab: "historico", counts, subtitle: "Entregas, devoluções e validações registadas neste ponto." },
  );
}

export async function renderKits(db: PrismaClient, ctx: PartnerContext, url: URL): Promise<RawHtml> {
  const query = kitQuerySchema.parse({
    q: url.searchParams.get("q") ?? undefined,
    status: url.searchParams.get("estado") ?? undefined,
  });
  const [kits, summary, counts] = await Promise.all([partnerKits(db, ctx, query), partnerSummary(db, ctx), partnerNavCounts(db, ctx)]);
  const p = ctx.pathPrefix;
  const shown: KitStatus[] = ["AVAILABLE", "RESERVED", "HANDED_OVER", "RETURN_RECEIVED", "RETURNED_PENDING_INSPECTION", "UNAVAILABLE"];
  // Os indicadores são também os filtros (tocar num estado filtra a lista).
  const tiles = shown.map(
    (s) => html`<a class="kpi${query.status === s ? " hot" : ""}" href="${p}/kits?estado=${s}"${raw(query.status === s ? ' aria-current="true"' : "")}><span>${KIT_STATUS_PT[s]}</span><b>${summary.counts[s]}</b></a>`,
  );
  const list = kits.length
    ? html`<div class="grid">${kits.map(
        (k) => html`<div class="card"><div class="row"><span class="kit mono">${k.serial}</span>${k.isTest ? raw('<span class="tag">TESTE</span>') : raw("")}
          <span class="grow meta">${k.model} · ${KIT_CONDITION_PT[k.condition]} · ${formatLisbon(k.updatedAt)}</span>${statusPill(k.status)}</div></div>`,
      )}</div>`
    : empty("Sem resultados.");
  return layout(
    ctx,
    "Kits em stock",
    html`<div class="kpis">${tiles}</div>
      <form method="get" action="${p}/kits" class="inline" style="margin-top:12px">
        <label class="sr" for="q">Série</label><input type="text" id="q" name="q" maxlength="40" value="${query.q ?? ""}" placeholder="Procurar série (ex.: PT-ROL-00001)">
        ${query.status ? html`<input type="hidden" name="estado" value="${query.status}">` : ""}
        <button type="submit" class="btn ghost">Pesquisar</button>
      </form>
      <h2>${query.status ? KIT_STATUS_PT[query.status] : "Todos os kits"} <span class="cnt">${kits.length}</span>
        ${query.status || query.q ? html`<a href="${p}/kits" class="meta" style="font-weight:600">limpar filtro</a>` : ""}</h2>
      ${list}
      ${kits.length === KIT_PAGE_SIZE ? html`<p><small>Mostrados os primeiros ${KIT_PAGE_SIZE}. Refine a pesquisa.</small></p>` : raw("")}`,
    { tab: "kits", counts, subtitle: `Total de kits atribuídos a este ponto: ${summary.total}` },
  );
}
