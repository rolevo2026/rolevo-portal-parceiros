import type { KitStatus } from "@prisma/client";

// Transições autorizadas do estado do KIT (os estados da RESERVA são separados).
// Fluxo normal: AVAILABLE → RESERVED → HANDED_OVER → RETURNED_PENDING_INSPECTION → AVAILABLE | UNAVAILABLE
export const KIT_TRANSITIONS: Record<KitStatus, KitStatus[]> = {
  AVAILABLE: ["RESERVED", "HANDED_OVER", "UNAVAILABLE", "RETIRED"],
  HELD: ["RESERVED", "AVAILABLE"], // Fase 3 (cativação antes do checkout)
  RESERVED: ["AVAILABLE", "HANDED_OVER"],
  HANDED_OVER: ["RETURNED_PENDING_INSPECTION"], // nunca volta a disponível sem inspeção
  RETURNED_PENDING_INSPECTION: ["AVAILABLE", "UNAVAILABLE"],
  UNAVAILABLE: ["AVAILABLE", "RETIRED"],
  IN_TRANSIT: ["AVAILABLE"], // transferências futuras
  RETIRED: [],
};

export function canTransition(from: KitStatus, to: KitStatus): boolean {
  return KIT_TRANSITIONS[from].includes(to);
}
