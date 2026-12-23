/**
 * Deterministic trigonometry for the picture generators. Math.sin/cos/atan2/hypot/pow are
 * "implementation-approximated" in JavaScript, so a browser and Node (or two browsers) may differ in the
 * last bit, which can move a generated picture by a pixel and change the exported ROM. These use only
 * +, -, *, / and Math.sqrt (exactly rounded everywhere), so every engine gets the same bits.
 */
const PI = 3.141592653589793, TWO_PI = 6.283185307179586, HALF_PI = 1.5707963267948966;

/** sin on [-pi/2, pi/2]: Taylor series to x^17 (error < 1e-15 there). */
function sinCore(x: number): number {
  const x2 = x * x;
  let t = x, s = x;
  for (let n = 1; n <= 8; n++) { t = -t * x2 / ((2 * n) * (2 * n + 1)); s += t; }
  return s;
}

export function dsin(x: number): number {
  if (!isFinite(x)) return NaN;
  let r = x - TWO_PI * Math.floor((x + PI) / TWO_PI); // [-pi, pi)
  if (r > HALF_PI) r = PI - r; else if (r < -HALF_PI) r = -PI - r;
  return sinCore(r);
}

export function dcos(x: number): number { return dsin(x + HALF_PI); }

/** atan on [0, 1] via two half-angle reductions and a Taylor series. */
function atanCore(x: number): number {
  // atan(x) = 2 atan(x / (1 + sqrt(1 + x^2))), twice: argument <= tan(pi/16)
  const y1 = x / (1 + Math.sqrt(1 + x * x));
  const y = y1 / (1 + Math.sqrt(1 + y1 * y1));
  const y2 = y * y;
  let t = y, s = y;
  for (let n = 1; n <= 12; n++) { t = -t * y2; s += t / (2 * n + 1); }
  return 4 * s;
}

export function datan2(y: number, x: number): number {
  if (x === 0 && y === 0) return 0;
  const ax = Math.abs(x), ay = Math.abs(y);
  const a = ay <= ax ? atanCore(ay / ax) : HALF_PI - atanCore(ax / ay);
  const q = x < 0 ? PI - a : a;
  return y < 0 ? -q : q;
}

export function dhypot(x: number, y: number): number { return Math.sqrt(x * x + y * y); }
