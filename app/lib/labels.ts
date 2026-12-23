import type { KitCondition, KitStatus } from "@prisma/client";

export const KIT_STATUS_PT: Record<KitStatus, string> = {
  AVAILABLE: "Disponível",
  HELD: "Cativo (pré-pagamento)",
  RESERVED: "Reservado",
  HANDED_OVER: "Entregue ao cliente",
  RETURN_RECEIVED: "Devolução recebida",
  RETURNED_PENDING_INSPECTION: "Em validação",
  UNAVAILABLE: "Indisponível",
  IN_TRANSIT: "Em trânsito",
  RETIRED: "Abatido",
};

export const KIT_CONDITION_PT: Record<KitCondition, string> = {
  NEW: "Novo",
  GOOD: "Bom",
  WORN: "Usado",
  DAMAGED: "Danificado",
};

const fmt = new Intl.DateTimeFormat("pt-PT", {
  timeZone: "Europe/Lisbon",
  dateStyle: "short",
  timeStyle: "short",
});
export const formatLisbon = (d: Date) => fmt.format(d);

export const KIT_STATUSES: KitStatus[] = [
  "AVAILABLE",
  "HELD",
  "RESERVED",
  "HANDED_OVER",
  "RETURN_RECEIVED",
  "RETURNED_PENDING_INSPECTION",
  "UNAVAILABLE",
  "IN_TRANSIT",
  "RETIRED",
];

export const RESERVATION_STATUS_PT: Record<string, string> = {
  PENDING_ASSIGNMENT: "Exceção — sem parceiro/stock",
  READY_FOR_HANDOVER: "Para entrega",
  HANDED_OVER: "Entregue",
  RETURNED: "Devolvido",
  CANCELLED: "Cancelado",
};

export const MOVEMENT_ACTOR_PT: Record<string, string> = {
  ADMIN: "ROLEVO",
  PARTNER_USER: "Parceiro",
  SYSTEM: "Sistema",
};
