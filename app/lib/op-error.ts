// Erros de operação com códigos estáveis. As mensagens para o parceiro são genéricas:
// não revelam se um kit/pedido existe noutro parceiro.
export type OpErrorCode =
  | "NOT_FOUND"
  | "INVALID_KIT_ID"
  | "KIT_NOT_AVAILABLE"
  | "INVALID_STATE"
  | "NO_STOCK"
  | "VALIDATION"
  | "FORBIDDEN";

export const OP_ERROR_PT: Record<OpErrorCode, string> = {
  NOT_FOUND: "Pedido ou kit não encontrado neste ponto.",
  INVALID_KIT_ID: "Código de kit inválido. Leia o QR ou escreva o código (ex.: PT-ROL-00001).",
  KIT_NOT_AVAILABLE: "Este kit não pode ser usado nesta operação neste ponto.",
  INVALID_STATE: "A operação já não é possível no estado atual.",
  NO_STOCK: "Não há kits disponíveis no parceiro escolhido.",
  VALIDATION: "Dados inválidos.",
  FORBIDDEN: "Operação não permitida.",
};

export class OpError extends Error {
  constructor(
    readonly code: OpErrorCode,
    readonly detail?: string,
  ) {
    super(detail ?? code);
  }
}
