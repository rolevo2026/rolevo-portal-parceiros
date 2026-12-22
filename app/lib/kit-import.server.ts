// Importação de kits a partir do índice de QR codes (formato indice.csv / indice-url.csv):
// id_visivel,[url_qr,]pais_cliente,num_serie,lote,fecho,roda,molas[,ficheiro]
// Regras: idempotente (série já existente => ignorada, nunca alterada); o parceiro inicial é o do
// prefixo (ex.: PT-ROL); se o parceiro não existir no BO a linha é rejeitada (não se adivinha).
import type { Prisma, PrismaClient } from "@prisma/client";
import { REAL_KIT_ID_RE } from "./kit-id";

export interface ImportRowResult {
  line: number;
  serial: string;
  outcome: "created" | "exists" | "error";
  message?: string;
}

const MAX_ROWS = 5000;

function splitCsvLine(line: string): string[] {
  // Formato simples (sem aspas) gerado pela própria ROLEVO; aceita "," ou ";".
  const sep = line.includes(";") && !line.includes(",") ? ";" : ",";
  return line.split(sep).map((c) => c.trim().replace(/^"(.*)"$/, "$1"));
}

export async function importKitsCsv(
  db: PrismaClient,
  actor: { shopId: string; actorRef: string; correlationId: string },
  csvText: string,
  model: string,
): Promise<{ results: ImportRowResult[]; created: number; existing: number; errors: number }> {
  const lines = csvText.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length === 0) throw new Error("Ficheiro vazio");
  if (lines.length - 1 > MAX_ROWS) throw new Error(`Máximo ${MAX_ROWS} linhas por importação`);
  const header = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const iId = col("id_visivel");
  const iNum = col("num_serie");
  const iPC = col("pais_cliente");
  if (iId < 0 || iNum < 0 || iPC < 0) throw new Error("Cabeçalho inválido: são obrigatórias as colunas id_visivel, pais_cliente e num_serie");
  const iLote = col("lote");
  const comp = ["fecho", "roda", "molas"].map((c) => [c, col(c)] as const);

  const partners = await db.partner.findMany({ where: { shopId: actor.shopId }, select: { id: true, code: true } });
  const partnerByCode = new Map(partners.map((p) => [p.code, p.id]));
  const results: ImportRowResult[] = [];
  const seen = new Set<string>();

  for (let i = 1; i < lines.length; i++) {
    const c = splitCsvLine(lines[i]);
    const serial = (c[iId] ?? "").toUpperCase();
    const err = (message: string) => results.push({ line: i + 1, serial, outcome: "error", message });
    if (!REAL_KIT_ID_RE.test(serial)) { err("id_visivel fora do formato PP-CCC-NNNNN"); continue; }
    if ((c[iPC] ?? "").toUpperCase() !== serial.slice(0, 6)) { err("pais_cliente não coincide com o id_visivel"); continue; }
    if ((c[iNum] ?? "") !== serial.slice(7)) { err("num_serie não coincide com o id_visivel"); continue; }
    if (seen.has(serial)) { err("linha duplicada no ficheiro"); continue; }
    seen.add(serial);
    const partnerId = partnerByCode.get(serial.slice(0, 6));
    if (!partnerId) { err(`parceiro ${serial.slice(0, 6)} não existe no BO (crie-o primeiro)`); continue; }
    const revisions: Record<string, string> = {};
    for (const [name, idx] of comp) if (idx >= 0 && c[idx]) revisions[name] = c[idx].slice(0, 10);
    const serialNumber = Number(serial.slice(7));
    try {
      const outcome = await db.$transaction(async (tx) => {
        const exists = await tx.kit.findFirst({
          where: { shopId: actor.shopId, OR: [{ serial }, { serialNumber }] },
          select: { serial: true },
        });
        if (exists) return exists.serial === serial ? "exists" : "number_taken";
        const kit = await tx.kit.create({
          data: {
            shopId: actor.shopId,
            partnerId,
            model,
            serial,
            serialNumber,
            label: serial,
            batch: iLote >= 0 ? (c[iLote] || null) : null,
            componentRevisions: revisions as Prisma.InputJsonValue,
            status: "AVAILABLE",
            condition: "NEW",
            isTest: false,
          },
        });
        await tx.stockMovement.create({
          data: {
            shopId: actor.shopId, kitId: kit.id, fromStatus: null, toStatus: "AVAILABLE", fromPartnerId: null,
            toPartnerId: partnerId, reason: "Registo inicial (importação)", actorType: "ADMIN",
            actorRef: actor.actorRef, correlationId: actor.correlationId,
          },
        });
        return "created";
      });
      if (outcome === "number_taken") err("num_serie já usado por outro kit (a série é única na rede)");
      else results.push({ line: i + 1, serial, outcome: outcome as "created" | "exists" });
    } catch (e) {
      err("erro ao gravar");
    }
  }
  const created = results.filter((r) => r.outcome === "created").length;
  const existing = results.filter((r) => r.outcome === "exists").length;
  const errors = results.filter((r) => r.outcome === "error").length;
  await db.auditLog.create({
    data: {
      shopId: actor.shopId, actorType: "ADMIN", actorRef: actor.actorRef, action: "kits.imported",
      resourceType: "Kit", resourceId: "batch", after: { created, existing, errors, model }, correlationId: actor.correlationId,
    },
  });
  return { results, created, existing, errors };
}

/** CSV para importar em Shopify (Loja online → Navegação → Redireções de URL → Importar). */
export function buildRedirectsCsv(
  serials: string[],
  rules: { fromPrefix: string; target: string }[],
): string {
  const norm = (p: string) => "/" + p.replace(/^\/+|\/+$/g, "");
  const rows = ["Redirect from,Redirect to"];
  for (const r of rules.filter((x) => x.fromPrefix.trim() && x.target.trim())) {
    for (const s of serials) {
      const sep = r.target.includes("?") ? "&" : "?";
      rows.push(`${norm(r.fromPrefix)}/${s},${r.target.trim()}${sep}kit=${s}`);
    }
  }
  return rows.join("\n") + "\n";
}
