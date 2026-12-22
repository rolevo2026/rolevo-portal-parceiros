-- Fase 2 — regras de integridade (CHECK e triggers; o Prisma não as introspeta => sem drift).

-- 1. Kits reais: série PP-CCC-NNNNN com número coerente; kits de teste sem número.
ALTER TABLE "Kit" ADD CONSTRAINT "Kit_real_serial_format_check"
  CHECK ("isTest" OR ("serial" ~ '^[A-Z]{2}-[A-Z]{3}-[0-9]{5}$'
                      AND "serialNumber" IS NOT NULL
                      AND "serialNumber" = CAST(substring("serial" from 8 for 5) AS INTEGER)));
ALTER TABLE "Kit" ADD CONSTRAINT "Kit_test_serial_number_check"
  CHECK (NOT "isTest" OR "serialNumber" IS NULL);
ALTER TABLE "Kit" ADD CONSTRAINT "Kit_serial_number_range_check"
  CHECK ("serialNumber" IS NULL OR "serialNumber" BETWEEN 1 AND 99999);

-- 2. Ligações reserva<->kit: colunas "active*" preenchidas sse ativa, e iguais às FKs.
--    Atenção: comparações com NULL dão NULL e um CHECK com NULL PASSA. Usar IS NOT DISTINCT FROM.
ALTER TABLE "ReservationKit" ADD CONSTRAINT "ReservationKit_active_columns_check"
  CHECK (("active" AND "activeKitId" IS NOT DISTINCT FROM "kitId"
                   AND "activeReservationId" IS NOT DISTINCT FROM "reservationId" AND "releasedAt" IS NULL)
      OR (NOT "active" AND "activeKitId" IS NULL AND "activeReservationId" IS NULL AND "releasedAt" IS NOT NULL));

-- 3. Reserva e kit da mesma loja; ligação só a reservas da mesma loja.
CREATE FUNCTION rolevo_reservation_kit_same_shop() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Reservation" r WHERE r."id" = NEW."reservationId" AND r."shopId" = NEW."shopId")
     OR NOT EXISTS (SELECT 1 FROM "Kit" k WHERE k."id" = NEW."kitId" AND k."shopId" = NEW."shopId") THEN
    RAISE EXCEPTION 'ReservationKit crosses shops' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ReservationKit_same_shop"
  BEFORE INSERT OR UPDATE OF "reservationId", "kitId", "shopId" ON "ReservationKit"
  FOR EACH ROW EXECUTE FUNCTION rolevo_reservation_kit_same_shop();

CREATE FUNCTION rolevo_reservation_partner_same_shop() RETURNS trigger AS $$
BEGIN
  IF NEW."partnerId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Partner" p WHERE p."id" = NEW."partnerId" AND p."shopId" = NEW."shopId") THEN
    RAISE EXCEPTION 'Reservation partner belongs to another shop' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Reservation_partner_same_shop"
  BEFORE INSERT OR UPDATE OF "partnerId", "shopId" ON "Reservation"
  FOR EACH ROW EXECUTE FUNCTION rolevo_reservation_partner_same_shop();

-- 4. Reserva pronta para entrega ou entregue tem sempre parceiro.
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_partner_required_check"
  CHECK ("status" IN ('PENDING_ASSIGNMENT', 'CANCELLED') OR "partnerId" IS NOT NULL);

-- 5. Movimentos de stock e operações: append-only (reutiliza a função da Fase 1).
CREATE TRIGGER "StockMovement_no_update_delete"
  BEFORE UPDATE OR DELETE ON "StockMovement"
  FOR EACH ROW EXECUTE FUNCTION rolevo_audit_log_append_only();
CREATE TRIGGER "StockMovement_no_truncate"
  BEFORE TRUNCATE ON "StockMovement"
  FOR EACH STATEMENT EXECUTE FUNCTION rolevo_audit_log_append_only();
CREATE TRIGGER "PartnerOperation_no_update_delete"
  BEFORE UPDATE OR DELETE ON "PartnerOperation"
  FOR EACH ROW EXECUTE FUNCTION rolevo_audit_log_append_only();

-- 6. Formatos.
ALTER TABLE "Partner" ADD CONSTRAINT "Partner_contact_email_check"
  CHECK ("contactEmail" IS NULL OR "contactEmail" ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');
ALTER TABLE "PartnerOperation" ADD CONSTRAINT "PartnerOperation_kind_check"
  CHECK ("kind" IN ('HANDOVER', 'RETURN_RECEIVED', 'INSPECTION_OK', 'INSPECTION_NOK'));
