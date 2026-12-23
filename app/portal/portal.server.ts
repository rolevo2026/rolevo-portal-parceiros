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

export function liquidResponse(body: RawHtml, status = 200, correlationId?: string): Response {
  const headers = new Headers(SECURITY_HEADERS);
  if (correlationId) headers.set("X-Correlation-Id", correlationId);
  return new Response(body.html, { status, headers });
}

const STYLE = raw(`<style>
.rlv{max-width:1080px;margin:24px auto;padding:0 16px;font-size:15px}
.rlv nav a{margin-right:16px}
.rlv table{width:100%;border-collapse:collapse;margin-top:12px}
.rlv th,.rlv td{text-align:left;padding:6px 8px;border-bottom:1px solid #ddd}
.rlv .cards{display:flex;flex-wrap:wrap;gap:12px;margin-top:12px}
.rlv .card{border:1px solid #ddd;border-radius:6px;padding:12px;min-width:160px}
.rlv .card b{display:block;font-size:24px}
.rlv .tag{font-size:12px;border:1px solid #999;border-radius:4px;padding:0 4px}
.rlv .msg{border:1px solid #ccc;border-radius:6px;padding:16px;margin-top:16px}
.rlv .ok{border-color:#2e7d32;background:#eef7ee}
.rlv .err{border-color:#c62828;background:#fdeeee}
.rlv form.op{border:1px solid #ddd;border-radius:6px;padding:12px;margin:12px 0}
.rlv form.op input[type=text]{min-width:220px;padding:6px}
.rlv button{padding:6px 12px;cursor:pointer}
.rlv .badge{display:inline-block;background:#c62828;color:#fff;border-radius:10px;padding:0 7px;font-size:12px}
.rlv video{max-width:100%;border:1px solid #999;border-radius:6px}
</style>`);

export function layout(ctx: PartnerContext | null, title: string, content: RawHtml): RawHtml {
  const p = ctx?.pathPrefix;
  const nav = ctx
    ? html`<nav><a href="${p}/pedidos">Pedidos para entrega</a><a href="${p}/devolucoes">Devoluções</a><a href="${p}/kits">Kits em stock</a><a href="${p}/historico">Histórico</a></nav>
        <p>Ponto: <strong>${ctx.partnerName}</strong> (${ctx.partnerCode})</p>`
    : raw("");
  return html`${STYLE}<div class="rlv"><h1>${title}</h1>${nav}${content}</div>`;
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
      ? html`<p><a href="/customer_authentication/login?return_to=%2Fapps%2Fparceiros">Iniciar sessão</a></p>`
      : raw("");
  return liquidResponse(
    layout(null, "Portal de parceiros ROLEVO", html`<div class="msg"><p>${msg}</p>${login}<p><small>Ref.: ${correlationId}</small></p></div>`),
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
  if (ok && OK_PT[ok]) return html`<div class="msg ok">${OK_PT[ok]}</div>`;
  if (err === "SESSAO") return html`<div class="msg err">O formulário expirou. Volte a tentar.</div>`;
  if (err && err in OP_ERROR_PT) return html`<div class="msg err">${OP_ERROR_PT[err as OpErrorCode]}</div>`;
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
