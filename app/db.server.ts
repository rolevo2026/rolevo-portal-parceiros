import "./env.server";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

declare global {
  // eslint-disable-next-line no-var
  var prismaGlobal: PrismaClient | undefined;
}

export function createPrismaClient(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL não definido");
  return url;
}

const prisma: PrismaClient = global.prismaGlobal ?? createPrismaClient(databaseUrl());
if (process.env.NODE_ENV !== "production") global.prismaGlobal = prisma;

export default prisma;
