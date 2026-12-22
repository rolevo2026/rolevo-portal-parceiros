import prisma from "../db.server";
import { formSecretFromEnv } from "../lib/csrf.server";
import { authenticate } from "../shopify.server";
import type { PortalDeps } from "./portal.server";

export function portalDeps(): PortalDeps {
  const allowedShopDomain = process.env.ALLOWED_SHOP_DOMAIN;
  if (!allowedShopDomain) throw new Error("ALLOWED_SHOP_DOMAIN não definido");
  return {
    db: prisma,
    allowedShopDomain,
    formSecret: formSecretFromEnv(),
    authenticateProxy: (request) => authenticate.public.appProxy(request) as any,
  };
}
