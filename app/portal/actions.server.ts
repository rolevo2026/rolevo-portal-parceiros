// Ações (POST) do portal, partilhadas entre as rotas e os testes.
import { markAlertsRead } from "../lib/partner-data.server";
import { OpError } from "../lib/op-error";
import { confirmHandover, inspectKit, receiveReturn, startValidation } from "../lib/ops.server";
import { handlePortalAction, partnerActor, type PortalDeps } from "./portal.server";

export function handoverAction(request: Request, deps: PortalDeps, reservationId: string) {
  return handlePortalAction(
    request,
    deps,
    `entrega:${reservationId}`,
    async (ctx, form) => {
      const r = await confirmHandover(deps.db, partnerActor(ctx), {
        reservationId,
        kitRef: form.get("kit"),
        idempotencyKey: form.get("_idem"),
      });
      return r.status === "duplicate" ? "duplicado" : "entregue";
    },
    (ctx) => `${ctx.pathPrefix}/pedidos/${encodeURIComponent(reservationId)}`,
  );
}

export function returnsAction(request: Request, deps: PortalDeps) {
  return handlePortalAction(
    request,
    deps,
    "devolucoes",
    async (ctx, form) => {
      const actor = partnerActor(ctx);
      if (form.get("intent") === "devolucao") {
        const r = await receiveReturn(deps.db, actor, { kitRef: form.get("kit"), idempotencyKey: form.get("_idem") });
        return r.status === "duplicate" ? "duplicado" : "recebido";
      }
      if (form.get("intent") === "validar") {
        const r = await startValidation(deps.db, actor, { kitRef: form.get("kit"), idempotencyKey: form.get("_idem") });
        return r.status === "duplicate" ? "duplicado" : "validacao";
      }
      if (form.get("intent") === "inspecao") {
        const result = form.get("resultado");
        const r = await inspectKit(deps.db, actor, {
          kitRef: form.get("kit"),
          result,
          reason: form.get("motivo"),
          idempotencyKey: form.get("_idem"),
        });
        return r.status === "duplicate" ? "duplicado" : result === "OK" ? "inspecao_ok" : "inspecao_nok";
      }
      throw new OpError("VALIDATION");
    },
    (ctx) => `${ctx.pathPrefix}/devolucoes`,
  );
}

export function alertsAction(request: Request, deps: PortalDeps) {
  return handlePortalAction(
    request,
    deps,
    "alertas",
    async (ctx) => {
      await markAlertsRead(deps.db, ctx);
      return "alertas";
    },
    (ctx) => ctx.pathPrefix,
  );
}
