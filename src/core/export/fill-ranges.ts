/**
 * Free space in the fixed half of P1 (CPU addresses), taken from the decomp's byte classification
 * (rows of kind "fill" in research/ntm-decomp-main/config/regions/p1/*.tsv that are proven unreferenced).
 * Addresses only. The exporter re-checks at runtime that every byte still holds the fill value
 * in the user's ROM before using a range.
 *
 * Only ranges big enough to be useful for hole blocks are listed. The banked half also has a large
 * zero tail (0x24F884-0x300000) that could be used later if the fixed half runs out.
 */
export interface FillRange { start: number; end: number; value: number; note: string }

export const FIXED_FILL_RANGES: readonly FillRange[] = [
  { start: 0x0ca99c, end: 0x100000, value: 0x00, note: 'zero pad to the end of the fixed window' },
  { start: 0x0864e8, end: 0x088000, value: 0x00, note: 'zero run before the frame bank' },
];
