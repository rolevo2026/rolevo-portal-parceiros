// Pontos de levantamento públicos (seletor do carrinho). Só dados públicos do parceiro:
// nunca emails, utilizadores, notas internas nem números exatos de stock.
import type { PrismaClient } from "@prisma/client";

export interface PublicPoint {
  code: string;
  name: string;
  address: string;
  postalCode: string;
  city: string;
  country: string;
  lat: number | null;
  lng: number | null;
  instructions: string | null;
  hasStock: boolean;
}

export async function listPublicPoints(db: PrismaClient, shopId: string): Promise<PublicPoint[]> {
  const partners = await db.partner.findMany({
    where: { shopId, status: "ACTIVE", isPublic: true, acceptsReservations: true },
    orderBy: [{ countryCode: "asc" }, { postalCode: "asc" }],
    select: {
      id: true, code: true, publicName: true, addressLine1: true, addressLine2: true, postalCode: true, city: true,
      countryCode: true, latitude: true, longitude: true, pickupInstructions: true,
    },
  });
  const stock = await db.kit.groupBy({
    by: ["partnerId"],
    where: { shopId, status: "AVAILABLE", isTest: false, partnerId: { in: partners.map((p) => p.id) } },
    _count: { _all: true },
  });
  const withStock = new Set(stock.filter((s) => s._count._all > 0).map((s) => s.partnerId));
  return partners.map((p) => ({
    code: p.code,
    name: p.publicName,
    address: [p.addressLine1, p.addressLine2].filter(Boolean).join(", "),
    postalCode: p.postalCode,
    city: p.city,
    country: p.countryCode,
    lat: p.latitude === null ? null : Number(p.latitude),
    lng: p.longitude === null ? null : Number(p.longitude),
    instructions: p.pickupInstructions,
    hasStock: withStock.has(p.id),
  }));
}
