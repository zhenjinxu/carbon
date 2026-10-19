-- Supplier mobile phone numbers are used as supplier portal login identifiers.
-- Keep them unique within a company, ignoring display formatting from PhoneInput.
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_companyId_phone_unique"
  ON "supplier" (
    "companyId",
    (regexp_replace("phone", '[^0-9+]', '', 'g'))
  )
  WHERE "phone" IS NOT NULL AND btrim("phone") <> '';
