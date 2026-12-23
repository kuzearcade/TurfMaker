/**
 * Engine limits used for live validation, taken from src/core/course/limits.ts
 * (evidence in docs/format/course.md).
 */
import { LIMITS as CORE, Y_ORDERED_TYPES } from '../core/course/limits';

export const LIMITS = {
  /** hard cap: decoded map RAM at 0x1070A2 up to the next variable */
  maxCells: CORE.maxCellsTheoretical,
  /** largest original hole; above this the editor warns (not yet proven in MAME) */
  maxCellsProven: CORE.maxCellsProven,
  maxWidth: 1024,
  maxHeight: 1024,
  /** one actor slot per object record */
  maxObjects: CORE.maxObjects,
  maxPins: CORE.pinCount,
  maxMounds: CORE.maxMounds,
  borderUnits: CORE.borderUnits,
  yOrderedTypes: [...Y_ORDERED_TYPES] as readonly number[],
};
