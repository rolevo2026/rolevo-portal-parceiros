// Identificação de kits: PP-CCC-NNNNN (país, parceiro/cliente de origem, série de 5 dígitos).
// O ID é imutável (está impresso nos QR). O parceiro ATUAL do kit é guardado à parte, no BO.
// Os QR (caixa e rodas) têm URLs diferentes mas contêm sempre o ID; aqui só se extrai o ID.

export const REAL_KIT_ID_RE = /^[A-Z]{2}-[A-Z]{3}-[0-9]{5}$/;
const TEST_KIT_ID_RE = /^TEST-[A-Z0-9-]{3,35}$/;
const FIND_REAL = /(?:^|[^A-Z0-9])([A-Z]{2}-[A-Z]{3}-[0-9]{5})(?![0-9])/;

export interface ParsedKitId {
  serial: string;
  serialNumber: number | null; // null em kits de teste
  originCode: string | null; // ex.: PT-ROL
}

/**
 * Aceita o ID escrito à mão, o URL completo de qualquer QR (caixa/rodas) ou o texto lido pela
 * câmara. Devolve só o ID. Não segue o URL nem confia no domínio: apenas extrai o padrão.
 */
export function parseKitRef(input: unknown): ParsedKitId | null {
  if (typeof input !== "string") return null;
  let text = input.trim();
  if (text.length === 0 || text.length > 300) return null;
  try {
    text = decodeURIComponent(text);
  } catch {
    /* mantém o texto original */
  }
  text = text.toUpperCase();
  const m = FIND_REAL.exec(text);
  if (m) {
    const serial = m[1];
    const serialNumber = Number(serial.slice(7));
    if (serialNumber < 1) return null;
    return { serial, serialNumber, originCode: serial.slice(0, 6) };
  }
  const compact = text.replace(/\s+/g, "");
  if (TEST_KIT_ID_RE.test(compact)) return { serial: compact, serialNumber: null, originCode: null };
  return null;
}
