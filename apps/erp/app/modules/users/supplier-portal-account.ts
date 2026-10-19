export function normalizeSupplierPortalPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  const localDigits =
    digits.length === 13 && digits.startsWith("86") ? digits.slice(2) : digits;

  return /^1\d{10}$/.test(localDigits) ? localDigits : null;
}

export function getSupplierPortalEmailFromPhone(phone: string) {
  const normalizedPhone = normalizeSupplierPortalPhone(phone);
  return normalizedPhone ? `${normalizedPhone}@carbon.local` : null;
}
