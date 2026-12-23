-- Portal simplificado (23/12/2026)
--  * Devolução em 3 passos: Recebido -> Em validação -> Disponível | Não conforme
--  * Nome do cliente no pedido (para o parceiro identificar quem levanta o kit)

-- Novo estado do kit (não é usado nesta migração, por isso é seguro dentro da transação)
ALTER TYPE "KitStatus" ADD VALUE IF NOT EXISTS 'RETURN_RECEIVED' AFTER 'HANDED_OVER';

-- Nome do cliente (apenas o nome a apresentar; sem email, telefone ou morada)
ALTER TABLE "Reservation" ADD COLUMN "customerName" TEXT;
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_customerName_check"
  CHECK ("customerName" IS NULL OR char_length("customerName") BETWEEN 1 AND 200);

-- Nova operação do parceiro: início da validação
ALTER TABLE "PartnerOperation" DROP CONSTRAINT "PartnerOperation_kind_check";
ALTER TABLE "PartnerOperation" ADD CONSTRAINT "PartnerOperation_kind_check"
  CHECK ("kind" IN ('HANDOVER', 'RETURN_RECEIVED', 'VALIDATION_STARTED', 'INSPECTION_OK', 'INSPECTION_NOK'));
