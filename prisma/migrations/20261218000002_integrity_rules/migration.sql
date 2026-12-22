-- Regras de integridade que o Prisma não exprime. O Prisma não introspeta CHECK nem
-- triggers, por isso estas regras não geram drift em futuras migrações.

-- 1. Kits de teste só com séries TEST-; séries TEST- nunca como equipamento real.
ALTER TABLE "Kit" ADD CONSTRAINT "Kit_test_serial_check"
  CHECK ("isTest" = ("serial" LIKE 'TEST-%'));

-- 2. Formatos mínimos.
ALTER TABLE "Kit" ADD CONSTRAINT "Kit_serial_format_check"
  CHECK ("serial" ~ '^[A-Z0-9][A-Z0-9-]{2,39}$');
ALTER TABLE "Partner" ADD CONSTRAINT "Partner_code_format_check"
  CHECK ("code" ~ '^[A-Z0-9][A-Z0-9-]{2,39}$');
ALTER TABLE "PartnerUser" ADD CONSTRAINT "PartnerUser_customerGid_format_check"
  CHECK ("customerGid" ~ '^gid://shopify/Customer/[0-9]{1,20}$');
ALTER TABLE "Shop" ADD CONSTRAINT "Shop_domain_format_check"
  CHECK ("domain" ~ '^[a-z0-9][a-z0-9-]*\.myshopify\.com$');
ALTER TABLE "Partner" ADD CONSTRAINT "Partner_coords_check"
  CHECK (("latitude" IS NULL AND "longitude" IS NULL)
      OR ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180));

-- 3. Um kit só pode pertencer a um parceiro da mesma loja.
CREATE FUNCTION rolevo_kit_partner_same_shop() RETURNS trigger AS $$
BEGIN
  IF NEW."partnerId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Partner" p WHERE p."id" = NEW."partnerId" AND p."shopId" = NEW."shopId"
  ) THEN
    RAISE EXCEPTION 'Kit partner belongs to another shop' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Kit_partner_same_shop"
  BEFORE INSERT OR UPDATE OF "partnerId", "shopId" ON "Kit"
  FOR EACH ROW EXECUTE FUNCTION rolevo_kit_partner_same_shop();

-- 4. Auditoria append-only: correções fazem-se com novos registos compensatórios.
CREATE FUNCTION rolevo_audit_log_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'AuditLog is append-only' USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AuditLog_no_update_delete"
  BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION rolevo_audit_log_append_only();

CREATE TRIGGER "AuditLog_no_truncate"
  BEFORE TRUNCATE ON "AuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION rolevo_audit_log_append_only();
