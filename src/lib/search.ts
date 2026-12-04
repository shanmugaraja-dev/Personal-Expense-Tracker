import { formatDateShort } from './format';

/**
 * Multi-token case-insensitive search across multiple fields.
 * Every space-separated word in the query must appear in the combined text.
 * Deliberately excludes internal transaction codes (e.g. EXP-0001).
 */
export function matchesSearchQuery(
  query: string,
  fields: Array<string | number | null | undefined>
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;

  const combined = fields
    .filter((f) => f !== null && f !== undefined && f !== '')
    .map((f) => String(f).toLowerCase())
    .join(' ');

  return tokens.every((tok) => combined.includes(tok));
}

export function buildAmountSearchTerms(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(Number(amount))) return '';
  const num = Number(amount);
  const rounded = Math.round(num);
  const formatted = num.toLocaleString('en-IN');
  return `${num} ${rounded} ${formatted} ₹${rounded} ₹${formatted}`;
}

export function buildDateSearchTerms(isoDate: string | null | undefined): string {
  if (!isoDate) return '';
  return `${isoDate} ${formatDateShort(isoDate)}`;
}
