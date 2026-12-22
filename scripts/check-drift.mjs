// Verifica que as migrações SQL correspondem exatamente ao prisma/schema.prisma.
// Funciona em Windows, macOS e Linux. Lê SHADOW_DATABASE_URL do .env.
// SHADOW_DATABASE_URL tem de ser uma base de dados VAZIA (é recriada pelo Prisma).
// Chama o CLI do Prisma diretamente com o Node, SEM shell: o endereço (com password) não é
// mostrado no ecrã nem interpretado pelo cmd (o "&" do endereço partia o comando).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";

if (existsSync(".env")) process.loadEnvFile(".env");
const shadow = process.env.SHADOW_DATABASE_URL;
if (!shadow) {
  console.error("SHADOW_DATABASE_URL em falta no .env (base de dados vazia, só para esta verificação).");
  process.exit(1);
}
const prismaCli = createRequire(import.meta.url).resolve("prisma/build/index.js");
const r = spawnSync(
  process.execPath,
  [prismaCli, "migrate", "diff", "--from-migrations", "prisma/migrations", "--to-schema-datamodel",
   "prisma/schema.prisma", "--shadow-database-url", shadow, "--exit-code"],
  { stdio: "inherit", shell: false },
);
if (r.status === 0) console.log("\nOK: migrações e esquema coincidem (sem drift).");
else if (r.status === 2) console.error("\nDRIFT: as migrações não coincidem com o esquema. Não fazer deploy; enviar o resultado acima.");
else console.error("\nErro ao executar a verificação.");
process.exit(r.status ?? 1);
