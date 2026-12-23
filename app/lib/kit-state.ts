import type { KitStatus } from "@prisma/client";

// Transições autorizadas do estado do KIT (os estados da RESERVA são separados).
// Fluxo normal: AVAILABLE → RESERVED → HANDED_OVER → RETURN_RECEIVED → RETURNED_PENDING_INSPECTION
//               → AVAILABLE (validado) | UNAVAILABLE (não conforme)
export const KIT_TRANSITIONS: Record<KitStatus, KitStatus[]> = {
  AVAILABLE: ["RESERVED", "HANDED_OVER", "UNAVAILABLE", "RETIRED"],
  HELD: ["RESERVED", "AVAILABLE"], // Fase 3 (cativação antes do checkout)
  RESERVED: ["AVAILABLE", "HANDED_OVER"],
  HANDED_OVER: ["RETURN_RECEIVED"], // nunca volta a disponível sem validação
  RETURN_RECEIVED: ["RETURNED_PENDING_INSPECTION"],
  RETURNED_PENDING_INSPECTION: ["AVAILABLE", "UNAVAILABLE"],
  UNAVAILABLE: ["AVAILABLE", "RETIRED"],
  IN_TRANSIT: ["AVAILABLE"], // transferências futuras
  RETIRED: [],
};

export function canTransition(from: KitStatus, to: KitStatus): boolean {
  return KIT_TRANSITIONS[from].includes(to);
}
