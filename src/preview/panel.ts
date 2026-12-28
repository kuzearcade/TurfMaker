/**
 * Playtest panel: a self-contained DOM component (no dependency on src/ui) that plays a hole
 * with the ported shot physics, showing a top-down map and the behind-the-ball perspective
 * view. Mount it with mountPreview(container, ports, hole); see docs/format/preview.md.
 *
 * Controls: Left/Right aim, Up/Down club, Q/E curve, Space (or the Swing button) starts the
 * power meter, sets power, then sets accuracy. R restarts the hole.
 */
import type { P1Image } from '../core/rom/p1';
import { SpriteTiles } from '../core/gfx/sprite-tile';
import type { RgbaImage } from '../core/gfx/image';
import type { Hole as ModelHole } from '../core/model/course';
import { TerrainTileCache, renderTerrainRegion } from '../core/catalogue/pixels';
import { columnToRowMajor } from '../core/bridge/hole-bridge';
import { PerspectiveRenderer } from '../core/preview/view';
import { FaithfulViewRenderer } from '../core/preview/faithful';
import { playHoleFromModel, type PlayHole, type PlayHoleOptions } from '../core/preview/adapt';
import type { Hole as CoreHole } from '../core/course/types';
import { shownAt } from '../core/course/height';
import { Round, SURFACE_LABELS } from '../core/preview/round';

export interface PreviewPorts {
  p1: P1Image;
  tiles: SpriteTiles;
  /** custom-texture fill words and custom-object collision for the map, approximate view and physics */
  play?: PlayHoleOptions;
  /**
   * The export-patched image for an edited hole (same planExport run as a real export, custom
   * objects and textures included), so the game view runs the game's code on exactly what the
   * exported ROM will hold. Undefined when the hole cannot be exported yet.
   */
  patched?: (h: ModelHole) => PatchedPreview | undefined;
  /** tiles for the overhead map of a hole with this theme (ground colours); default = the game's own */
  mapTiles?: (theme: string) => TerrainTileCache | undefined;
}

/** One export-patched preview image (src/ui/preview-image.ts builds and caches it). */
export interface PatchedPreview {
  p1: P1Image;
  tiles: SpriteTiles;
  /** the hole as exported (custom object records, planned texture ids) */
  core: CoreHole;
  /** CPU address of its block in p1 */
  holeAddr: number;
  /** hole number in the patched slot */
  holeNumber: number;
}

export interface PreviewOptions {
  golfer?: number;
  pin?: number;
  /** course slot the hole will be exported to (tree collision shape; defaults to the hole's theme) */
  slotCourse?: number;
  wind?: { dir: number; strength: number } | null;
  /** water-crossing band (map-unit y range) when the hole uses one */
  band?: { yLo: number; yHi: number } | null;
  /** perspective view scale (default 2 = 640x448) */
  scale?: number;
  /**
   * 'game' (default): the view is built by running the game's own hole-screen code from the ROM,
   * so it shows exactly what the exported hole will look like (the approximate renderer is used
   * while the ball is in flight, and when the hole cannot be exported yet). 'approx': always the
   * approximate renderer.
   */
  view?: 'game' | 'approx';
}

export interface PreviewHandle {
  setHole(hole: ModelHole | PlayHole): void;
  restart(): void;
  destroy(): void;
  readonly round: Round;
}

/** Build the ports from a loaded RomSet-like object ({ p1(), c1, c2 }). */
export function previewPortsFromRom(rom: { p1(): P1Image; c1: Uint8Array; c2: Uint8Array }): PreviewPorts {
  return { p1: rom.p1(), tiles: new SpriteTiles(rom.c1, rom.c2) };
}

const CSS = [
  '.ntm-pv{display:flex;gap:12px;font:13px system-ui,sans-serif;color:var(--fg,#e8e8e8);background:var(--bg,#15181a);padding:10px;border-radius:6px;outline:none;flex-wrap:wrap}',
  '.ntm-pv canvas{image-rendering:pixelated;background:#000;border-radius:3px}',
  '.ntm-pv .side{display:flex;flex-direction:column;gap:6px;min-width:200px}',
  '.ntm-pv .row{display:flex;gap:6px;align-items:center}',
  '.ntm-pv button,.ntm-pv select{background:var(--panel2,#2a2f33);color:var(--fg,#eee);border:1px solid var(--line-strong,#444);border-radius:4px;padding:3px 8px}',
  '.ntm-pv button:hover{background:var(--menu-hover,#3a4045)}',
  '.ntm-pv .meter{position:relative;height:16px;background:var(--meter-bg,#222);border:1px solid var(--line-strong,#555);border-radius:3px}',
  '.ntm-pv .meter .fill{position:absolute;left:0;top:0;bottom:0;background:linear-gradient(90deg,#2b8,#fd3,#e43)}',
  '.ntm-pv .meter .mark{position:absolute;top:-3px;bottom:-3px;width:3px;background:var(--fg,#fff)}',
  '.ntm-pv .meter .centre{position:absolute;top:0;bottom:0;left:calc(50% - 1px);width:2px;background:#6cf}',
  '.ntm-pv .big{font-size:16px;font-weight:600}',
  '.ntm-pv .msg{min-height:20px;color:var(--text-warn,#fd6)}',
  '.ntm-pv .help{color:var(--muted,#999);font-size:11px}',
].join('\n');

const WIND_ARROWS = [0x2193, 0x2199, 0x2190, 0x2196, 0x2191, 0x2197, 0x2192, 0x2198].map(c => String.fromCodePoint(c));

function toCanvas(img: RgbaImage, c?: HTMLCanvasElement): HTMLCanvasElement {
  const cv = c ?? document.createElement('canvas');
  if (cv.width !== img.width) cv.width = img.width;
  if (cv.height !== img.height) cv.height = img.height;
  cv.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return cv;
}

export function mountPreview(container: HTMLElement, ports: PreviewPorts, hole: ModelHole | PlayHole, opts: PreviewOptions = {}): PreviewHandle {
  if (!document.getElementById('ntm-pv-css')) {
    const st = document.createElement('style'); st.id = 'ntm-pv-css'; st.textContent = CSS; document.head.appendChild(st);
  }
  const scale = opts.scale ?? 2;
  const persp = new PerspectiveRenderer(ports.p1, ports.tiles);
  const baseFaithful = new FaithfulViewRenderer(ports.p1, ports.tiles);
  let faithful = baseFaithful;
  let patched: PatchedPreview | undefined;
  const patchedRenderers = new WeakMap<P1Image, FaithfulViewRenderer>();
  let viewMode: 'game' | 'approx' = opts.view ?? 'game';
  let faithfulKey = '';
  let tileCache = new TerrainTileCache(ports.p1, ports.tiles);

  const root = document.createElement('div'); root.className = 'ntm-pv'; root.tabIndex = 0;
  const mapCv = document.createElement('canvas');
  const viewCv = document.createElement('canvas'); viewCv.width = 320; viewCv.height = 224;
  viewCv.style.width = 320 * scale + 'px'; viewCv.style.height = 224 * scale + 'px';
  const side = document.createElement('div'); side.className = 'side';
  side.innerHTML = [
    '<div class="big" data-k="title"></div>',
    '<div class="row"><span>Strokes</span><b data-k="strokes"></b><span>Par</span><b data-k="par"></b></div>',
    '<div class="row"><span>To pin</span><b data-k="topin"></b></div>',
    '<div class="row"><span>Lie</span><b data-k="lie"></b></div>',
    '<div class="row"><span>Wind</span><b data-k="wind"></b></div>',
    '<div class="row"><span>Club</span><select data-k="club"></select></div>',
    '<div class="row"><span>Aim</span><button data-a="left">&#9664;</button><button data-a="right">&#9654;</button><button data-a="pin">Pin</button></div>',
    '<div class="row"><span>Curve</span><button data-a="hook">&#9664;</button><b data-k="curve"></b><button data-a="slice">&#9654;</button></div>',
    '<div class="meter" title="power"><div class="fill" data-k="pfill"></div></div>',
    '<div class="meter" title="accuracy"><div class="centre"></div><div class="mark" data-k="amark"></div></div>',
    '<div class="row"><button data-a="swing" class="big">Swing</button><button data-a="restart">Restart</button></div>',
    '<div class="row"><span>View</span><button data-a="view" data-k="view"></button></div>',
    '<div class="msg" data-k="msg"></div>',
    '<div data-k="last"></div>',
    '<div class="help">Left/Right aim, Up/Down club, Q/E curve, Space swing (power, then accuracy), R restart.</div>',
  ].join('');
  root.append(mapCv, viewCv, side);
  container.appendChild(root);
  const q = (k: string) => side.querySelector('[data-k="' + k + '"]') as HTMLElement;
  const clubSel = q('club') as HTMLSelectElement;

  let play!: PlayHole;
  let round!: Round;
  let mapImg: HTMLCanvasElement | null = null;
  let mapScale = 1;
  let phase: 'aim' | 'power' | 'accuracy' | 'flight' | 'done' = 'aim';
  let meterT = 0, power = 0, accuracy = 0;
  let raf = 0, frame = 0, alive = true;
  let msg = '';

  function setup(h: ModelHole | PlayHole): void {
    patched = undefined; faithful = baseFaithful;
    if ('view' in h) play = h;
    else {
      try { patched = ports.patched?.(h); } catch (e) { console.warn('patched preview unavailable', e); patched = undefined; }
      play = playHoleFromModel(h, patched ? undefined : ports.p1, ports.play);
      if (patched) {
        play.core = patched.core;
        let r = patchedRenderers.get(patched.p1);
        if (!r) { r = new FaithfulViewRenderer(patched.p1, patched.tiles); patchedRenderers.set(patched.p1, r); }
        faithful = r;
      }
    }
    root.dataset.image = patched ? 'export' : 'original';
    faithfulKey = '';
    round = new Round(ports.p1, play, { golfer: opts.golfer, pin: opts.pin, slotCourse: opts.slotCourse, wind: opts.wind, band: opts.band });
    const v = play.view;
    const rows = columnToRowMajor(v.map, v.width, v.height);
    if (typeof h.theme === 'string') tileCache = ports.mapTiles?.(h.theme) ?? tileCache; // a restart passes the converted hole: keep
    const px = renderTerrainRegion(tileCache, rows, v.width, v.height, 0, 0, v.width, v.height);
    for (let i = 0; i < px.length; i += 4) if (px[i]! > 200 && px[i + 1]! < 60 && px[i + 2]! > 200) { px[i] = 24; px[i + 1] = 40; px[i + 2] = 24; }
    mapImg = toCanvas({ width: v.width * 16, height: v.height * 16, data: px });
    mapScale = (224 * scale) / (v.height * 16);
    mapCv.width = Math.max(1, Math.round(v.width * 16 * mapScale)); mapCv.height = 224 * scale;
    clubSel.innerHTML = '';
    for (const b of round.bag()) {
      const o = document.createElement('option'); o.value = String(b.slot);
      o.textContent = (b.slot === 13 ? 'Putter' : 'Club ' + (b.slot + 1)) + ' - ' + b.yards + 'y';
      clubSel.appendChild(o);
    }
    phase = 'aim'; msg = ''; power = 0; accuracy = 0;
    draw(true);
  }

  function meterValue(t: number): number { const p = t % 2; return p < 1 ? p : 2 - p; }

  function swingKey(): void {
    if (phase === 'aim') { phase = 'power'; meterT = 0; msg = ''; }
    else if (phase === 'power') { power = meterValue(meterT); phase = 'accuracy'; meterT = 0; }
    else if (phase === 'accuracy') {
      accuracy = meterValue(meterT) * 2 - 1; // -1..1, 0 = centre
      phase = 'flight';
      round.swing(power, accuracy);
    } else if (phase === 'done') restart();
  }

  function restart(): void { setup(play); }

  function act(a: string): void {
    if (phase === 'flight') return;
    if (a === 'left') round.aim -= Math.PI / 64;
    else if (a === 'right') round.aim += Math.PI / 64;
    else if (a === 'pin') round.aimAtPin();
    else if (a === 'hook') round.curve = Math.max(0, round.curve - 1);
    else if (a === 'slice') round.curve = Math.min(8, round.curve + 1);
    else if (a === 'swing') swingKey();
    else if (a === 'restart') restart();
    else if (a === 'view') { viewMode = viewMode === 'game' ? 'approx' : 'game'; faithfulKey = ''; }
    draw(true);
  }

  side.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest('[data-a]') as HTMLElement | null;
    if (b) { act(b.dataset.a!); root.focus(); }
  });
  clubSel.addEventListener('change', () => { round.slot = Number(clubSel.value); draw(true); root.focus(); });
  root.addEventListener('keydown', e => {
    const k = e.key;
    if (k === 'ArrowLeft') act('left');
    else if (k === 'ArrowRight') act('right');
    else if (k === 'ArrowUp' || k === 'ArrowDown') {
      if (phase === 'flight') return;
      const bag = round.bag(); const i = bag.findIndex(b => b.slot === round.slot);
      round.slot = bag[Math.max(0, Math.min(bag.length - 1, i + (k === 'ArrowUp' ? -1 : 1)))]!.slot; draw(true);
    } else if (k === 'q' || k === 'Q') act('hook');
    else if (k === 'e' || k === 'E') act('slice');
    else if (k === ' ') act('swing');
    else if (k === 'r' || k === 'R') act('restart');
    else return;
    e.preventDefault();
  });

  function draw(full: boolean): void {
    const ball = round.ballNow;
    // perspective: from behind the shot origin while flying, from behind the ball otherwise
    const origin = round.flight ? round.path[0]! : ball;
    const eye = persp.eyeForBall(origin, round.aim16);
    let shown = false;
    if (viewMode === 'game' && play.core && !round.flight) {
      // the game's own view of the ball at rest; rebuilt only when something it depends on changes
      const key = [ball.x, ball.y, round.aim, round.lie, round.pin.x, round.pin.y].join(',');
      if (key === faithfulKey) shown = true;
      else {
        try {
          const img = faithful.render(play.core, {
            course: opts.slotCourse ?? play.theme, holeNumber: patched?.holeNumber ?? play.number, ball, target: round.pin, aim: round.aim, pin: round.pin, lie: round.lie, band: opts.band,
            ...(patched ? { holeAddr: patched.holeAddr } : {}),
          });
          toCanvas(img, viewCv); faithfulKey = key; shown = true;
        } catch { faithfulKey = ''; }
      }
    }
    if (!shown && (full || frame % 2 === 0)) {
      faithfulKey = '';
      const img = persp.render(play.view, eye, round.aim16, { theme: play.theme, ball, pin: shownAt(play.mounds, round.pin) });
      toCanvas(img, viewCv);
    }
    const g = mapCv.getContext('2d')!;
    g.imageSmoothingEnabled = true;
    if (mapImg) g.drawImage(mapImg, 0, 0, mapCv.width, mapCv.height);
    const s = mapScale;
    if (!round.flight && !round.holed) {
      const club = round.bag().find(b => b.slot === round.slot);
      const len = Math.min((club?.yards ?? 100), round.putting ? round.toPin : 1e9) * 4;
      g.strokeStyle = 'rgba(255,255,255,.8)'; g.setLineDash([4, 3]); g.beginPath();
      g.moveTo(ball.x * s, ball.y * s);
      g.lineTo((ball.x + Math.sin(round.aim) * len) * s, (ball.y - Math.cos(round.aim) * len) * s); g.stroke(); g.setLineDash([]);
    }
    if (round.path.length > 1) {
      g.strokeStyle = '#ffeb3b'; g.lineWidth = 1.5; g.beginPath();
      round.path.forEach((p, i) => (i ? g.lineTo(p.x * s, p.y * s) : g.moveTo(p.x * s, p.y * s))); g.stroke();
    }
    const flag = shownAt(play.mounds, round.pin), low = shownAt(play.mounds, ball);
    g.fillStyle = '#ff3b3b'; g.fillRect(flag.x * s - 1, flag.y * s - 8, 2, 8); g.fillRect(flag.x * s + 1, flag.y * s - 8, 5, 3);
    g.fillStyle = 'rgba(0,0,0,.5)'; g.beginPath(); g.arc(low.x * s, low.y * s, 2.5, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(ball.x * s, (low.y - ball.z * 0.5) * s, 2.5, 0, 7); g.fill();
    if (!full) return;
    q('title').textContent = 'Playtest - par ' + play.par;
    q('strokes').textContent = String(round.strokes);
    q('par').textContent = String(play.par);
    q('topin').textContent = round.toPin.toFixed(1) + ' y';
    q('lie').textContent = SURFACE_LABELS[round.lie] ?? 'Surface ' + round.lie;
    if (round.wind.strength) {
      const t = round.tables.trig, a = round.wind.dir << 8;
      const wx = t.sin(a), wy = t.cos(a);
      const i = ((Math.round(Math.atan2(-wx, wy) / (Math.PI / 4)) % 8) + 8) % 8;
      q('wind').textContent = WIND_ARROWS[i] + ' ' + round.wind.strength;
    } else q('wind').textContent = 'calm';
    clubSel.value = String(round.slot);
    q('curve').textContent = round.curve === 4 ? 'straight' : round.curve < 4 ? 'hook ' + (4 - round.curve) : 'slice ' + (round.curve - 4);
    q('msg').textContent = msg;
    q('view').textContent = viewMode === 'game' ? (play.core ? 'game (exact)' : 'game (n/a: approx)') : 'approximate';
    const l = round.last;
    q('last').textContent = l ? 'Last shot: carry ' + l.carry.toFixed(1) + ' y, total ' + l.total.toFixed(1) + ' y' : '';
  }

  function meters(): void {
    const pf = q('pfill'), am = q('amark');
    const pv = phase === 'power' ? meterValue(meterT) : power;
    pf.style.width = (pv * 100).toFixed(1) + '%';
    const av = phase === 'accuracy' ? meterValue(meterT) : (accuracy + 1) / 2;
    am.style.left = 'calc(' + (av * 100).toFixed(1) + '% - 1px)';
  }

  function loop(): void {
    if (!alive) return;
    frame++;
    if (phase === 'power') meterT += 1 / 70;
    if (phase === 'accuracy') meterT += 1 / 40;
    if (phase === 'flight') {
      const moving = round.tick(1);
      draw(false);
      if (!moving) {
        const l = round.last!;
        if (round.holed) { msg = 'Holed! ' + round.strokes + ' strokes - ' + round.scoreName(); phase = 'done'; }
        else { msg = l.penalty ?? ''; phase = 'aim'; }
        power = 0; accuracy = 0;
        draw(true);
      }
    }
    meters();
    raf = requestAnimationFrame(loop);
  }

  setup(hole);
  raf = requestAnimationFrame(loop);
  root.focus();

  return {
    setHole: h => setup(h),
    restart,
    destroy: () => { alive = false; cancelAnimationFrame(raf); root.remove(); },
    get round() { return round; },
  };
}
