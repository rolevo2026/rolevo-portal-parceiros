// Concede acesso administrativo a um utilizador staff (ID numérico do admin Shopify).
// Corre apenas no servidor, por quem tem acesso à base de dados. Não existe equivalente na UI.
// Uso: npx tsx scripts/grant-admin.ts <loja>.myshopify.com <staffUserId> "<quem concede>"
import { createPrismaClient } from "../app/db.server";
import { grantAdmin } from "../app/lib/seed.server";

const [shop, staff, by] = process.argv.slice(2);
if (!shop || !staff || !by) {
  console.error('Uso: npx tsx scripts/grant-admin.ts <loja>.myshopify.com <staffUserId> "<quem concede>"');
  process.exit(1);
}
const db = createPrismaClient(process.env.DATABASE_URL!);
grantAdmin(db, shop, staff, `cli:${by}`)
  .then((g) => console.log("Acesso ativo:", g.id))
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => db.$disconnect());
