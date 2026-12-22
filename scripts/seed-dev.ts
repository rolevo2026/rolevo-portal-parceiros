// Uso: NODE_ENV=development npx tsx scripts/seed-dev.ts
// Lê DEV_SHOP_DOMAIN e, opcionalmente, TEST_PARTNER_01_CUSTOMER_GID, TEST_PARTNER_02_CUSTOMER_GID,
// TEST_PRODUCT_GID, TEST_VARIANT_GID da configuração privada (.env, nunca no repositório).
import { createPrismaClient } from "../app/db.server";
import { seedDev } from "../app/lib/seed.server";

if (process.env.NODE_ENV === "production" || process.env.ALLOW_DEV_SEED !== "1") {
  console.error("Recusado: seeds de teste exigem ALLOW_DEV_SEED=1 e NODE_ENV diferente de production.");
  process.exit(1);
}
const shopDomain = process.env.DEV_SHOP_DOMAIN;
if (!shopDomain) {
  console.error("DEV_SHOP_DOMAIN em falta");
  process.exit(1);
}
const db = createPrismaClient(process.env.DATABASE_URL!);
seedDev(db, {
  shopDomain,
  partner01CustomerGid: process.env.TEST_PARTNER_01_CUSTOMER_GID || undefined,
  partner02CustomerGid: process.env.TEST_PARTNER_02_CUSTOMER_GID || undefined,
  productGid: process.env.TEST_PRODUCT_GID || undefined,
  variantGid: process.env.TEST_VARIANT_GID || undefined,
})
  .then((s) => console.log("Seed concluído:", s))
  .finally(() => db.$disconnect());
