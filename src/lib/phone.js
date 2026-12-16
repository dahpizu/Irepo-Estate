// Nigerian phone numbers in any common format -> 234XXXXXXXXXX, or null.
// Must match private.normalize_ng_phone() and the activation edge function.
export function normalizePhone(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  if (/^234[789][01]\d{8}$/.test(digits)) return digits
  if (/^0[789][01]\d{8}$/.test(digits)) return '234' + digits.slice(1)
  if (/^[789][01]\d{8}$/.test(digits)) return '234' + digits
  return null
}

// Residents sign in with phone + password; the login behind it is this address.
export function residentLoginEmail(phone) {
  const normalized = normalizePhone(phone)
  return normalized ? `${normalized}@residents.irepo.invalid` : null
}

export function formatPhone(value) {
  const normalized = normalizePhone(value)
  if (!normalized) return value || ''
  const local = '0' + normalized.slice(3)
  return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`
}
