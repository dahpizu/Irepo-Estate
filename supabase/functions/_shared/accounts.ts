// Helpers shared by the account functions.

// Nigerian numbers in any common format -> 234XXXXXXXXXX, or null.
// Must match private.normalize_ng_phone() in the database.
export function normalizePhone(value: unknown): string | null {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (/^234[789][01]\d{8}$/.test(digits)) return digits;
  if (/^0[789][01]\d{8}$/.test(digits)) return "234" + digits.slice(1);
  if (/^[789][01]\d{8}$/.test(digits)) return "234" + digits;
  return null;
}

// Random temporary password with upper case, lower case and a digit, using
// characters that are hard to misread. The person must replace it at first
// sign-in.
export function temporaryPassword(length = 10): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnpqrstuvwxyz";
  const digits = "23456789";
  const all = upper + lower + digits;
  const pick = (set: string) => set[crypto.getRandomValues(new Uint32Array(1))[0] % set.length];

  const chars = [pick(upper), pick(lower), pick(digits)];
  while (chars.length < length) chars.push(pick(all));

  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

// Short temporary password for residents: 6 characters, capital letters and
// digits only (easy to read out or write down), at least one of each.
export function residentTemporaryPassword(): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "23456789";
  const pick = (set: string) => set[crypto.getRandomValues(new Uint32Array(1))[0] % set.length];
  const chars = [pick(letters), pick(digits)];
  while (chars.length < 6) chars.push(pick(letters + digits));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
