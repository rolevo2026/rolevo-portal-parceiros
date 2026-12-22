// Arranca um PostgreSQL real (binários do pacote npm embedded-postgres), aplica as
// migrações versionadas por ordem e exporta TEST_DATABASE_URL para os testes de integração.
import EmbeddedPostgres from "embedded-postgres";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";

let server: EmbeddedPostgres | undefined;
let dataDir: string | undefined;

export async function setup({ provide }: { provide: (k: string, v: string) => void }) {
  dataDir = mkdtempSync(join(tmpdir(), "rolevo-pg-"));
  const port = 54000 + Math.floor(Math.random() * 1000);
  server = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "rolevo",
    password: "rolevo-test-only",
    port,
    persistent: false,
    createPostgresUser: true,
    onLog: () => {},
  });
  await server.initialise();
  await server.start();
  await server.createDatabase("rolevo_test");
  const url = `postgresql://rolevo:rolevo-test-only@localhost:${port}/rolevo_test`;

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const dir = join(process.cwd(), "prisma", "migrations");
  for (const m of readdirSync(dir).filter((d) => /^\d+_/.test(d)).sort()) {
    await client.query(readFileSync(join(dir, m, "migration.sql"), "utf8"));
  }
  await client.end();
  provide("databaseUrl", url);
}

export async function teardown() {
  await server?.stop();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
}
