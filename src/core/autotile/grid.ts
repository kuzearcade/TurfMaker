/** Grid accessor so the engine works on row-major editor holes and column-major ROM maps alike. */
export interface WordGrid {
  readonly width: number;
  readonly height: number;
  get(x: number, y: number): number;
  set(x: number, y: number, word: number): void;
}

/** Editor model order: index = y * width + x. */
export function rowMajorGrid(width: number, height: number, cells: Uint16Array): WordGrid {
  return { width, height, get: (x, y) => cells[y * width + x]!, set: (x, y, w) => { cells[y * width + x] = w; } };
}

/** ROM order: index = x * height + y. */
export function columnMajorGrid(width: number, height: number, cells: Uint16Array): WordGrid {
  return { width, height, get: (x, y) => cells[x * height + y]!, set: (x, y, w) => { cells[x * height + y] = w; } };
}
