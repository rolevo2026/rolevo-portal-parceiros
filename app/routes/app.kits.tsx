import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { z } from "zod";
import prisma from "../db.server";
import { adminGate } from "../lib/admin-auth.server";
import { adminOpActor } from "../lib/admin.server";
import { buildRedirectsCsv, importKitsCsv, type ImportRowResult } from "../lib/kit-import.server";
import { formatLisbon, KIT_CONDITION_PT, KIT_STATUS_PT } from "../lib/labels";
import { OpError, OP_ERROR_PT } from "../lib/op-error";
import { repairKit, retireKit } from "../lib/ops.server";
import { NoAccess, cell, tableStyle } from "../components/NoAccess";

const q = z.object({
  parceiro: z.string().uuid().optional().catch(undefined),
  serie: z.string().trim().toUpperCase().max(40).regex(/^[A-Z0-9-]*$/).optional().catch(undefined),
});

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const gate = await adminGate(request);
  if (!gate.ok) return { denied: gate };
  const url = new URL(request.url);
  const f = q.parse({ parceiro: url.searchParams.get("parceiro") ?? undefined, serie: url.searchParams.get("serie") ?? undefined });
  const shopId = gate.actor.shopId;
  const [partners, kits, models] = await Promise.all([
    prisma.partner.findMany({ where: { shopId }, orderBy: { code: "asc" }, select: { id: true, code: true } }),
    prisma.kit.findMany({
      where: { shopId, ...(f.parceiro ? { partnerId: f.parceiro } : {}), ...(f.serie ? { serial: { contains: f.serie } } : {}) },
      orderBy: { serial: "asc" },
      take: 500,
      include: { partner: { select: { code: true } } },
    }),
    prisma.kit.findMany({ where: { shopId }, distinct: ["model"], select: { model: true } }),
  ]);
  return {
    denied: null,
    partners,
    kits: kits.map((k) => ({ ...k, updatedAt: formatLisbon(k.updatedAt), componentRevisions: JSON.stringify(k.componentRevisions ?? {}) })),
    f,
    defaultModel: models[0]?.model ?? "Balance Assistant Pro",
    qr: {
      boxPath: process.env.QR_BOX_PATH ?? "/kit",
      boxTarget: process.env.QR_BOX_TARGET ?? "/pages/como-montar",
      wheelPath: process.env.QR_WHEEL_PATH ?? "",
      wheelTarget: process.env.QR_WHEEL_TARGET ?? "/",
    },
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const gate = await adminGate(request);
  if (!gate.ok) return new Response(null, { status: 403 });
  const form = await request.formData();
  const intent = form.get("intent");
  const actor = adminOpActor(gate.actor);
  try {
    if (intent === "import") {
      const file = form.get("file");
      const text = file instanceof File && file.size > 0 ? await file.text() : String(form.get("csv") ?? "");
      if (text.length > 1_000_000) return { error: "Ficheiro demasiado grande (máx. 1 MB)." };
      const model = String(form.get("model") ?? "").trim();
      if (model.length < 2) return { error: "Indique o modelo dos kits." };
      const r = await importKitsCsv(prisma, actor, text, model);
      return { imported: r };
    }
    if (intent === "redirects") {
      const kits = await prisma.kit.findMany({ where: { shopId: actor.shopId, isTest: false }, orderBy: { serial: "asc" }, select: { serial: true } });
      const csv = buildRedirectsCsv(kits.map((k) => k.serial), [
        { fromPrefix: String(form.get("boxPath") ?? ""), target: String(form.get("boxTarget") ?? "") },
        { fromPrefix: String(form.get("wheelPath") ?? ""), target: String(form.get("wheelTarget") ?? "") },
      ]);
      return { csv, count: kits.length };
    }
    if (intent === "repair") {
      await repairKit(prisma, actor, { kitId: form.get("kitId"), reason: form.get("reason") });
      return { ok: true };
    }
    if (intent === "retire") {
      await retireKit(prisma, actor, { kitId: form.get("kitId"), reason: form.get("reason") });
      return { ok: true };
    }
    return { error: "Operação desconhecida." };
  } catch (e) {
    if (e instanceof OpError) return { error: OP_ERROR_PT[e.code] };
    if (e instanceof Error && /Cabeçalho|vazio|Máximo/.test(e.message)) return { error: e.message };
    throw e;
  }
};

function downloadCsv(csv: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "redirecoes-qr-rolevo.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function Kits() {
  const data = useLoaderData<typeof loader>();
  const r = useActionData<typeof action>() as
    | { error?: string; ok?: boolean; imported?: { results: ImportRowResult[]; created: number; existing: number; errors: number }; csv?: string; count?: number }
    | undefined;
  if (data.denied) return <NoAccess {...data.denied} />;
  return (
    <s-page heading="Kits">
      {r?.error && <s-banner tone="critical">{r.error}</s-banner>}
      {r?.ok && <s-banner tone="success">Operação registada.</s-banner>}
      <s-section heading="Importar kits (formato do índice de QR codes)">
        <s-paragraph>
          Colunas obrigatórias: id_visivel, pais_cliente, num_serie (opcionais: lote, fecho, roda, molas). O kit fica no parceiro do
          prefixo (ex.: PT-ROL), que tem de existir. Séries já registadas são ignoradas, nunca alteradas.
        </s-paragraph>
        <Form method="post" encType="multipart/form-data">
          <input type="hidden" name="intent" value="import" />
          <p><label>Ficheiro CSV <input type="file" name="file" accept=".csv,text/csv" /></label></p>
          <p><label>ou cole o conteúdo<br /><textarea name="csv" rows={4} style={{ width: "100%" }} /></label></p>
          <p><label>Modelo * <input name="model" defaultValue={data.defaultModel} required /></label></p>
          <button type="submit">Importar</button>
        </Form>
        {r?.imported && (
          <>
            <s-banner tone={r.imported.errors ? "warning" : "success"}>
              Criados: {r.imported.created} · Já existiam: {r.imported.existing} · Com erro: {r.imported.errors}
            </s-banner>
            {r.imported.errors > 0 && (
              <table style={tableStyle}>
                <tbody>
                  {r.imported.results.filter((x) => x.outcome === "error").map((x) => (
                    <tr key={x.line}><td style={cell}>Linha {x.line}</td><td style={cell}>{x.serial}</td><td style={cell}>{x.message}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </s-section>
      <s-section heading="Redireções dos QR (Shopify → Loja online → Navegação → Redireções de URL → Importar)">
        <s-paragraph>
          Gera uma redireção por kit e por tipo de QR. O ID do kit fica sempre no URL. Deixe o caminho das rodas vazio se ainda não estiver definido.
        </s-paragraph>
        <Form method="post">
          <input type="hidden" name="intent" value="redirects" />
          <p><label>QR da caixa — caminho <input name="boxPath" defaultValue={data.qr.boxPath} /></label>{" "}
            <label>destino <input name="boxTarget" defaultValue={data.qr.boxTarget} /></label></p>
          <p><label>QR das rodas — caminho <input name="wheelPath" defaultValue={data.qr.wheelPath} placeholder="ex.: /r" /></label>{" "}
            <label>destino <input name="wheelTarget" defaultValue={data.qr.wheelTarget} /></label></p>
          <button type="submit">Gerar CSV</button>
        </Form>
        {r?.csv && (
          <p>
            CSV com {r.count} kit(s) pronto. <button type="button" onClick={() => downloadCsv(r.csv!)}>Descarregar</button>
          </p>
        )}
      </s-section>
      <s-section heading="Kits">
        <Form method="get">
          <label>Parceiro{" "}
            <select name="parceiro" defaultValue={data.f.parceiro ?? ""}>
              <option value="">Todos</option>
              {data.partners.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}
            </select>
          </label>{" "}
          <label>Série <input name="serie" defaultValue={data.f.serie ?? ""} maxLength={40} /></label>{" "}
          <button type="submit">Filtrar</button>
        </Form>
        <table style={tableStyle}>
          <thead><tr>{["Série", "Parceiro atual", "Estado", "Condição", "Lote", "Revisões", "Atualizado", ""].map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>
          <tbody>
            {data.kits.map((k) => (
              <tr key={k.id}>
                <td style={cell}>{k.serial}{k.isTest ? " (teste)" : ""}</td>
                <td style={cell}>{k.partner?.code ?? "—"}</td><td style={cell}>{KIT_STATUS_PT[k.status]}</td>
                <td style={cell}>{KIT_CONDITION_PT[k.condition]}</td><td style={cell}>{k.batch ?? ""}</td>
                <td style={cell}>{k.componentRevisions}</td><td style={cell}>{k.updatedAt}</td>
                <td style={cell}>
                  {(k.status === "UNAVAILABLE" || k.status === "AVAILABLE") && (
                    <Form method="post">
                      <input type="hidden" name="kitId" value={k.id} />
                      <input name="reason" placeholder="Motivo *" required minLength={3} />{" "}
                      {k.status === "UNAVAILABLE" && <button type="submit" name="intent" value="repair">Reparado</button>}{" "}
                      <button type="submit" name="intent" value="retire">Abater</button>
                    </Form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
