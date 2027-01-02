/**
 * The numbers cooks type into prose: `1`, `1.5`, `1/2`, `1 1/2`, `1-1/2`, `½`
 * and `1½`. Timers and amounts in the method read them the same way, so a step
 * that says "1 1/2 cups" and "1 1/2 hours" means one and a half of each.
 */

const VULGAR: Record<string, number> = {
  '¼': 1 / 4,
  '½': 1 / 2,
  '¾': 3 / 4,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '⅛': 1 / 8,
  '⅜': 3 / 8,
  '⅝': 5 / 8,
  '⅞': 7 / 8,
};

/**
 * The mixed form is tried before a plain integer, so `1-1/2` is one and a half
 * rather than a range from 1 down to ½; `8-12` has no slash and stays a range.
 */
export const NUMBER = String.raw`(?:\d+(?:\.\d+)?(?:(?:\s+|-)\d+\/\d+)?[¼½¾⅓⅔⅛⅜⅝⅞]?|\d+\/\d+|[¼½¾⅓⅔⅛⅜⅝⅞])`;

export function readNumber(raw: string): number | null {
  const text = raw.trim();
  if (text === '') return null;
  const vulgar = text.match(/[¼½¾⅓⅔⅛⅜⅝⅞]$/u)?.[0];
  const rest = vulgar ? text.slice(0, -vulgar.length).trim() : text;

  let value = vulgar ? (VULGAR[vulgar] ?? 0) : 0;
  for (const part of rest.split(/[\s-]+/).filter(Boolean)) {
    const [num, den] = part.split('/');
    value += den === undefined ? Number(num) : Number(num) / Number(den);
  }
  return Number.isFinite(value) ? value : null;
}
