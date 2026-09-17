export const ownerEmail = "cristian.silva@liderdrywall.com";

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isOwner(email: string): boolean {
  return normalizeEmail(email) === ownerEmail;
}
