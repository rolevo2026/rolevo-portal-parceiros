import { inject } from "vitest";
import { createPrismaClient } from "../../app/db.server";

export function testDb() {
  return createPrismaClient(inject("databaseUrl" as never) as string);
}

let n = 0;
export const uniqueShop = (tag: string) => `${tag}-${process.pid}-${Date.now()}-${n++}.myshopify.com`;
