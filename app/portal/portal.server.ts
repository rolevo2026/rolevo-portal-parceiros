// Camada HTTP do portal: autenticação por pedido, respostas Liquid seguras e sem cache.
import type { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { csrfToken, verifyCsrf } from "../lib/csrf.server";
import { html, raw, type RawHtml } from "../lib/liquid-safe";
import { OpError, OP_ERROR_PT, type OpErrorCode } from "../lib/op-error";
import type { PartnerActor } from "../lib/ops.server";
import { newCorrelationId } from "../lib/logger.server";
import {
  PortalDenied,
  requirePartner,
  type PartnerAuthDeps,
  type PartnerContext,
} from "../lib/partner-auth.server";

const SECURITY_HEADERS: Record<string, string> = {
  "Content-Type": "application/liquid",
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
};

/**
 * Primeira linha de todas as respostas do portal: diz à Shopify para NÃO usar o layout do tema
 * (sem o menu "Início · Catálogo · …" da loja). É a única diretiva Liquid emitida pela app; todo o
 * conteúdo dinâmico continua escapado (liquid-safe), por isso nunca pode gerar outra.
 */
export const LAYOUT_NONE = "{% layout none %}";

function documentShell(inner: string): string {
  return `${LAYOUT_NONE}<!doctype html><html lang="pt-PT"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#4f46e5">
<title>Portal de parceiros ROLEVO</title></head><body style="margin:0;background:#f6f6fb">${inner}</body></html>`;
}

export function liquidResponse(body: RawHtml, status = 200, correlationId?: string): Response {
  const headers = new Headers(SECURITY_HEADERS);
  if (correlationId) headers.set("X-Correlation-Id", correlationId);
  return new Response(documentShell(body.html), { status, headers });
}

// Estilo do portal: mobile-first (uso ao balcão), isolado em .rlv para não colidir com o tema.
// Sem "{{" nem "{%" (a resposta é interpretada como Liquid pela Shopify) e sem <script> inline.
const STYLE = raw(`<style>
.rlv{--ink:#0f1020;--muted:#5d6178;--line:#e7e8f0;--bg:#f6f6fb;--card:#fff;--brand:#7c3aed;--brand2:#4f46e5;
--ok:#0f9d58;--okbg:#e8f7ef;--warn:#b26a00;--warnbg:#fff4e0;--bad:#c62828;--badbg:#fdecec;--info:#1d4ed8;--infobg:#e9f0ff;
max-width:1120px;margin:0 auto 96px;padding:0 14px;color:var(--ink);font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,Inter,sans-serif}
.rlv *{box-sizing:border-box}
.rlv a{color:inherit}
.rlv .bar{display:flex;align-items:center;justify-content:space-between;padding:14px 2px 0}
.rlv .logo{font:italic 900 22px/1 system-ui,sans-serif;letter-spacing:-.02em;text-decoration:none;border:2px solid var(--ink);border-radius:10px;padding:4px 10px}
.rlv .logo span{color:var(--brand)}
.rlv .links{display:flex;gap:16px;font-size:14px;font-weight:600}
.rlv .links a{text-decoration:none;color:var(--muted)}
.rlv .top{margin:12px 0 18px;border-radius:20px;padding:18px 18px 14px;color:#fff;
background:radial-gradient(120% 140% at 0% 0%,#a855f7 0%,var(--brand) 35%,var(--brand2) 70%,#111827 100%);
box-shadow:0 10px 30px -12px rgba(79,70,229,.55)}
.rlv .top-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.rlv .brand{font-weight:800;letter-spacing:.08em;font-size:13px;opacity:.9;text-transform:uppercase}
.rlv .chip-pt{display:inline-flex;align-items:center;gap:8px;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.25);
backdrop-filter:blur(6px);border-radius:999px;padding:5px 12px;font-size:13px}
.rlv .chip-pt i{width:8px;height:8px;border-radius:50%;background:#34d399;box-shadow:0 0 8px #34d399}
.rlv .top h1{margin:12px 0 2px;font-size:26px;line-height:1.15;color:#fff;font-weight:750}
.rlv .top p{margin:0;opacity:.85;font-size:14px}
.rlv nav.tabs{display:flex;gap:6px;margin-top:14px;flex-wrap:wrap}
.rlv nav.tabs a{display:inline-flex;align-items:center;gap:7px;text-decoration:none;color:#fff;padding:8px 12px;border-radius:12px;
font-size:14px;font-weight:600;background:rgba(255,255,255,.08);border:1px solid transparent}
.rlv nav.tabs a[aria-current=page]{background:#fff;color:var(--brand2)}
.rlv nav.tabs svg{width:18px;height:18px}
.rlv .n{min-width:20px;height:20px;padding:0 6px;border-radius:999px;background:#f43f5e;color:#fff;font-size:12px;
display:inline-flex;align-items:center;justify-content:center;font-weight:700}
.rlv nav.tabs a[aria-current=page] .n{background:var(--brand);color:#fff}
@media (max-width:720px){
.rlv nav.tabs{position:fixed;left:0;right:0;bottom:0;z-index:50;margin:0;padding:8px 8px calc(8px + env(safe-area-inset-bottom));
background:rgba(15,16,32,.92);backdrop-filter:blur(10px);justify-content:space-around;flex-wrap:nowrap;border-top:1px solid rgba(255,255,255,.1)}
.rlv nav.tabs a{flex-direction:column;gap:2px;font-size:11px;padding:6px 8px;background:none;position:relative;min-width:64px}
.rlv nav.tabs a[aria-current=page]{background:rgba(255,255,255,.12);color:#fff}
.rlv nav.tabs .n{position:absolute;top:0;right:8px;min-width:18px;height:18px;font-size:11px}
.rlv .top h1{font-size:22px}}
.rlv h2{font-size:17px;margin:26px 0 10px;display:flex;align-items:center;gap:8px}
.rlv h2 .cnt{font-size:12px;color:var(--muted);background:var(--line);border-radius:999px;padding:2px 8px;font-weight:600}
.rlv .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.rlv .kpi{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px;text-decoration:none;display:block}
.rlv .kpi span{color:var(--muted);font-size:13px}
.rlv .kpi b{display:block;font-size:28px;line-height:1.1;margin-top:4px;font-variant-numeric:tabular-nums}
.rlv .kpi.hot{border-color:transparent;background:linear-gradient(135deg,#f5f3ff,#eef2ff);box-shadow:inset 0 0 0 1px #c7d2fe}
.rlv .grid{display:grid;gap:10px}
.rlv .card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px;box-shadow:0 1px 2px rgba(15,16,32,.04)}
.rlv .row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.rlv .grow{flex:1 1 200px;min-width:0}
.rlv .av{width:42px;height:42px;border-radius:14px;display:inline-flex;align-items:center;justify-content:center;font-weight:800;
color:#fff;background:linear-gradient(135deg,var(--brand),var(--brand2));flex:none}
.rlv .who{font-size:17px;font-weight:700;line-height:1.2}
.rlv .meta{color:var(--muted);font-size:13px;margin-top:2px}
.rlv .mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.02em}
.rlv .kit{display:inline-block;font-size:12px;padding:3px 8px;border-radius:8px;background:#f1f2f8;border:1px solid var(--line)}
.rlv .pill{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:700;border-radius:999px;padding:3px 10px}
.rlv .pill:before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}
.rlv .p-ok{color:var(--ok);background:var(--okbg)}.rlv .p-warn{color:var(--warn);background:var(--warnbg)}
.rlv .p-bad{color:var(--bad);background:var(--badbg)}.rlv .p-info{color:var(--info);background:var(--infobg)}
.rlv .p-mute{color:var(--muted);background:#f1f2f6}
.rlv .btn{appearance:none;border:0;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;text-decoration:none;
font:inherit;font-weight:700;border-radius:12px;padding:11px 16px;min-height:44px;background:linear-gradient(135deg,var(--brand),var(--brand2));
color:#fff;box-shadow:0 6px 16px -8px rgba(79,70,229,.8)}
.rlv .btn:focus-visible,.rlv input:focus-visible,.rlv select:focus-visible,.rlv a:focus-visible{outline:3px solid #a5b4fc;outline-offset:2px}
.rlv .btn.ghost{background:#fff;color:var(--ink);border:1px solid var(--line);box-shadow:none}
.rlv .btn.ok{background:linear-gradient(135deg,#10b981,#059669);box-shadow:0 6px 16px -8px rgba(5,150,105,.8)}
.rlv .btn.bad{background:#fff;color:var(--bad);border:1px solid #f5c2c2;box-shadow:none}
.rlv .btn.big{width:100%;font-size:17px;padding:15px 18px;border-radius:14px}
.rlv input[type=text],.rlv select{font:inherit;border:1px solid var(--line);border-radius:12px;padding:10px 12px;min-height:44px;background:#fff;width:100%}
.rlv .inline{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.rlv .inline input[type=text]{flex:1 1 180px;width:auto}
.rlv .toast{display:flex;gap:10px;align-items:flex-start;border-radius:14px;padding:12px 14px;margin:0 0 14px;font-weight:600}
.rlv .toast.ok{background:var(--okbg);color:#0b6b3d}.rlv .toast.err{background:var(--badbg);color:#8e1c1c}
.rlv .empty{text-align:center;color:var(--muted);padding:26px 14px;border:1px dashed var(--line);border-radius:16px;background:#fbfbfe}
.rlv .steps{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:4px 0 6px}
.rlv .step{border-radius:14px;padding:10px 12px;background:var(--card);border:1px solid var(--line)}
.rlv .step small{display:block;color:var(--muted);font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase}
.rlv .step b{font-size:22px}
.rlv .cols{display:grid;gap:14px;grid-template-columns:repeat(3,minmax(0,1fr));align-items:start}
@media (max-width:900px){.rlv .cols{grid-template-columns:1fr}}
.rlv .col{background:var(--bg);border-radius:18px;padding:10px}
.rlv .col h2{margin:4px 4px 10px}
.rlv .check{list-style:none;margin:12px 0;padding:0;display:grid;gap:8px}
.rlv .check li{display:flex;gap:10px;align-items:flex-start;background:var(--bg);border-radius:12px;padding:10px 12px}
.rlv .check li b{width:24px;height:24px;border-radius:50%;background:var(--brand);color:#fff;display:inline-flex;align-items:center;justify-content:center;flex:none;font-size:13px}
.rlv .hero{padding:18px}
.rlv .hero .who{font-size:24px}
.rlv details{margin-top:12px;border-top:1px solid var(--line);padding-top:10px}
.rlv summary{cursor:pointer;color:var(--muted);font-weight:600}
.rlv .chips{display:flex;gap:6px;flex-wrap:wrap;margin:10px 0}
.rlv .chips a{text-decoration:none;font-size:13px;font-weight:600;border:1px solid var(--line);background:#fff;border-radius:999px;padding:6px 12px}
.rlv .chips a[aria-current=true]{background:var(--ink);color:#fff;border-color:var(--ink)}
.rlv .tl{list-style:none;margin:0;padding:0 0 0 18px;border-left:2px solid var(--line)}
.rlv .tl li{position:relative;padding:0 0 14px 12px}
.rlv .tl li:before{content:"";position:absolute;left:-25px;top:4px;width:12px;height:12px;border-radius:50%;background:#fff;border:3px solid var(--brand)}
.rlv .tag{font-size:11px;font-weight:700;border-radius:6px;padding:1px 6px;background:#fff7d6;color:#7a5b00;margin-left:6px}
.rlv .msg{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px}
.rlv small{color:var(--muted)}
.rlv video{max-width:100%;border-radius:12px}
.rlv .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (max-width:720px){
.rlv .kpis{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.rlv .kpi{padding:10px;border-radius:14px}.rlv .kpi span{font-size:12px;line-height:1.2;display:block}.rlv .kpi b{font-size:22px}
.rlv .step{padding:8px 10px}.rlv .step small{font-size:10px}.rlv .step b{font-size:18px}
.rlv .top{padding:14px 14px 12px;border-radius:18px}}
</style>`);

const ICON: Record<string, string> = {
  pedidos: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 7l9-4 9 4-9 4-9-4z"/><path d="M3 7v10l9 4 9-4V7"/><path d="M12 11v10"/></svg>',
  devolucoes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 010 10h-3"/></svg>',
  kits: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>',
  historico: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
};

export type PortalTab = "pedidos" | "devolucoes" | "kits" | "historico";
export interface NavCounts { pedidos?: number; devolucoes?: number }
export interface LayoutOpts { tab?: PortalTab; counts?: NavCounts; subtitle?: string }

export function layout(ctx: PartnerContext | null, title: string, content: RawHtml, opts: LayoutOpts = {}): RawHtml {
  const p = ctx?.pathPrefix;
  const tabs: [PortalTab, string][] = [
    ["pedidos", "Pedidos para entrega"],
    ["devolucoes", "Devoluções"],
    ["kits", "Kits em stock"],
    ["historico", "Histórico"],
  ];
  const short: Record<PortalTab, string> = { pedidos: "Entregas", devolucoes: "Devoluções", kits: "Stock", historico: "Histórico" };
  const nav = ctx
    ? html`<nav class="tabs" aria-label="Portal de parceiros">${tabs.map(([k, label]) => {
        const n = (opts.counts as Record<string, number | undefined> | undefined)?.[k];
        return html`<a href="${p}/${k}"${raw(opts.tab === k ? ' aria-current="page"' : "")} title="${label}">${raw(ICON[k])}<span>${short[k]}</span><span class="sr"> — ${label}</span>${n ? html`<span class="n">${n}</span>` : ""}</a>`;
      })}</nav>`
    : raw("");
  const chip = ctx
    ? html`<span class="chip-pt"><i></i>Ponto: <strong>${ctx.partnerName}</strong> (${ctx.partnerCode})</span>`
    : raw("");
  return html`${STYLE}<div class="rlv">
    <div class="bar"><a class="logo" href="/" aria-label="ROLEVO — ir para a loja">ROL<span>EVO</span></a>
      <span class="links"><a href="/">Loja</a>${ctx ? raw('<a href="/account/logout">Sair</a>') : raw("")}</span></div>
    <header class="top"><div class="top-row"><span class="brand">Portal de parceiros</span>${chip}</div>
      <h1>${title}</h1>${opts.subtitle ? html`<p>${opts.subtitle}</p>` : ""}${nav}</header>
    ${content}</div>`;
}

const DENY_MESSAGE: Record<number, string> = {
  400: "Pedido inválido.",
  401: "Inicie sessão com a sua conta de parceiro ROLEVO para aceder a esta área.",
  403: "Não tem acesso a esta área. Se considera que é um erro, contacte a ROLEVO.",
  404: "Página não encontrada.",
  405: "Operação não permitida.",
  503: "Serviço temporariamente indisponível. Tente novamente dentro de alguns minutos.",
};

export function errorPage(status: number, correlationId: string): Response {
  const msg = DENY_MESSAGE[status] ?? DENY_MESSAGE[403];
  // Contas de cliente novas: /customer_authentication/login aceita return_to (caminho relativo da loja),
  // para o parceiro voltar ao portal depois do login em vez de ficar na área de cliente da Shopify.
  const login =
    status === 401
      ? html`<p><a class="btn" href="/customer_authentication/login?return_to=%2Fapps%2Fparceiros">Iniciar sessão</a></p>`
      : raw("");
  return liquidResponse(
    layout(null, "Portal de parceiros ROLEVO", html`<div class="msg"><p>${msg}</p>${login}<p><small>Ref.: ${correlationId}</small></p></div>`, {
      subtitle: "Entregas e devoluções de kits ROLEVO",
    }),
    status,
    correlationId,
  );
}

export interface PortalDeps extends PartnerAuthDeps {
  db: PrismaClient;
  formSecret: string;
}

export function partnerActor(ctx: PartnerContext): PartnerActor {
  return {
    shopId: ctx.shopId,
    partnerId: ctx.partnerId,
    actorType: "PARTNER_USER",
    actorRef: `partner_user:${ctx.partnerUserId}`,
    correlationId: ctx.correlationId,
  };
}

/** Campos ocultos de um formulário do portal: token CSRF da ação + chave de idempotência. */
export function formGuard(deps: Pick<PortalDeps, "formSecret">, ctx: PartnerContext, action: string): RawHtml {
  const token = csrfToken(deps.formSecret, { shopId: ctx.shopId, partnerUserId: ctx.partnerUserId, action });
  return html`<input type="hidden" name="_csrf" value="${token}"><input type="hidden" name="_idem" value="${randomUUID()}">`;
}

export const OK_PT: Record<string, string> = {
  entregue: "Entrega registada.",
  recebido: "Devolução recebida. Inicie a validação quando for verificar o kit.",
  validacao: "Kit em validação.",
  inspecao_ok: "Kit validado e reposto em stock (disponível).",
  inspecao_nok: "Kit marcado como não conforme. Fica indisponível até a ROLEVO decidir (reparar ou abater).",
  duplicado: "Esta operação já tinha sido registada; nada foi repetido.",
  alertas: "Alertas marcados como lidos.",
};

export function flash(url: URL): RawHtml {
  const ok = url.searchParams.get("ok");
  const err = url.searchParams.get("erro");
  if (ok && OK_PT[ok]) return html`<div class="toast ok" role="status">✓ ${OK_PT[ok]}</div>`;
  if (err === "SESSAO") return html`<div class="toast err" role="alert">O formulário expirou. Volte a tentar.</div>`;
  if (err && err in OP_ERROR_PT) return html`<div class="toast err" role="alert">${OP_ERROR_PT[err as OpErrorCode]}</div>`;
  return raw("");
}

const MAX_FORM_BYTES = 16 * 1024;

/**
 * Executa uma operação do portal (POST). Ordem: autenticação completa do parceiro → limite de
 * tamanho → CSRF da ação → operação → redirect 303 (padrão POST/redirect/GET, sem reenvio no refresh).
 */
export async function handlePortalAction(
  request: Request,
  deps: PortalDeps,
  action: string,
  run: (ctx: PartnerContext, form: FormData) => Promise<string>,
  backTo: (ctx: PartnerContext) => string,
): Promise<Response> {
  const correlationId = newCorrelationId();
  if (request.method !== "POST") return errorPage(405, correlationId);
  let ctx: PartnerContext;
  try {
    ctx = await requirePartner(request, deps, correlationId);
  } catch (err) {
    if (err instanceof PortalDenied) return errorPage(err.status, correlationId);
    if (err instanceof Response) return errorPage(400, correlationId);
    return errorPage(503, correlationId);
  }
  const len = Number(request.headers.get("content-length") ?? "0");
  if (len > MAX_FORM_BYTES) return errorPage(400, correlationId);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorPage(400, correlationId);
  }
  const back = backTo(ctx);
  const redirect = (q: string) =>
    new Response(null, {
      status: 303,
      headers: { Location: `${back}${back.includes("?") ? "&" : "?"}${q}`, "Cache-Control": "private, no-store" },
    });
  if (!verifyCsrf(deps.formSecret, { shopId: ctx.shopId, partnerUserId: ctx.partnerUserId, action }, form.get("_csrf"))) {
    return redirect("erro=SESSAO");
  }
  try {
    const ok = await run(ctx, form);
    return redirect(`ok=${encodeURIComponent(ok)}`);
  } catch (e) {
    if (e instanceof OpError) return redirect(`erro=${e.code}`);
    return errorPage(503, correlationId);
  }
}

/** Executa um loader do portal com autenticação obrigatória. Só GET/HEAD chegam aqui. */
export async function handlePortal(
  request: Request,
  deps: PortalDeps,
  render: (ctx: PartnerContext, url: URL) => Promise<RawHtml | Response>,
): Promise<Response> {
  const correlationId = newCorrelationId();
  if (request.method !== "GET" && request.method !== "HEAD") return errorPage(405, correlationId);
  let ctx: PartnerContext;
  try {
    ctx = await requirePartner(request, deps, correlationId);
  } catch (err) {
    if (err instanceof PortalDenied) return errorPage(err.status, correlationId);
    if (err instanceof Response) return errorPage(400, correlationId);
    return errorPage(503, correlationId);
  }
  try {
    const out = await render(ctx, new URL(request.url));
    return out instanceof Response ? out : liquidResponse(out, 200, correlationId);
  } catch {
    return errorPage(503, correlationId);
  }
}

export const methodNotAllowed = () => errorPage(405, newCorrelationId());
