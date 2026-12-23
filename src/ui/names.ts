/**
 * In-game name rules, from docs/format/identity.md (Phase 0d):
 * - shortName: the best-score table's fixed 8-character text field (real ROM text).
 * - label: country-style label; only appears in generated artwork (and the AES memory-card
 *   string), 12 characters keeps the generated art readable.
 * The allowed characters are the glyphs the game's fonts have.
 */
export const NAME_RULES = {
  shortName: { max: 8, label: 'In-game name', allowed: /^[A-Z0-9 .\-']*$/, strip: /[^A-Z0-9 .\-']/g, allowedText: "A-Z, 0-9, space and . - '" },
  label: { max: 12, label: 'Country label', allowed: /^[A-Z0-9 .\-'!]*$/, strip: /[^A-Z0-9 .\-'!]/g, allowedText: "A-Z, 0-9, space and . - ' !" },
  /** tournament title banners: generated art only (drawn with the game's big font, squeezed when wide) */
  title: { max: 24, label: 'Tournament title', allowed: /^[A-Z0-9 .\-'!]*$/, strip: /[^A-Z0-9 .\-'!]/g, allowedText: "A-Z, 0-9, space and . - ' !" },
} as const;

/** Union of both fields' characters (kept for callers that show one hint). */
export const NAME_ALLOWED = /^[A-Z0-9 .\-'!]*$/;
export const NAME_ALLOWED_TEXT = "A-Z, 0-9, space and . - ' (the label may also use !)";

export interface NameCheck { ok: boolean; length: number; max: number; errors: string[] }

/** Uppercase and drop characters outside the allowed set (used while typing). */
export function normaliseName(s: string, field: keyof typeof NAME_RULES = 'label'): string {
  return s.toUpperCase().replace(NAME_RULES[field].strip, '');
}

export function checkName(s: string, field: keyof typeof NAME_RULES): NameCheck {
  const rule = NAME_RULES[field];
  const errors: string[] = [];
  if (!s.trim()) errors.push(rule.label + ' must not be empty.');
  if (s.length > rule.max) errors.push(rule.label + ' is ' + s.length + ' characters; the game has room for ' + rule.max + '.');
  if (!rule.allowed.test(s)) errors.push(rule.label + ' may only use ' + rule.allowedText + '.');
  if (s !== s.trim()) errors.push(rule.label + ' should not start or end with a space.');
  return { ok: errors.length === 0, length: s.length, max: rule.max, errors };
}
