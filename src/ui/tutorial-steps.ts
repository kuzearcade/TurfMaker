/**
 * The "build your first hole" tutorial: 15 short steps. Each step names the controls to
 * highlight, the tasks that finish it (checked against the tutorial course) and a
 * "Do it for me" action that makes the same edits through the store (undoable).
 */
import type { Hole, HoleObject, Point } from '../core/model/course';
import type { Issue } from './ports';
import type { TutorialStep } from './tutorial';
import { UNITS_PER_CELL } from './units';

/** What the steps need from the editor (implemented in tutorial-host.ts, faked in unit tests). */
export interface TutorialCtx {
  /** hole 1 of the tutorial course (undefined once that course is closed) */
  hole(): Hole | undefined;
  /** cells of a game surface code in the tutorial hole (0 fairway, 1 rough, 3 green, 6 water, 0xB bunker) */
  surfaceCount(surface: number): number;
  /** labels of the undo history of the tutorial course */
  history(): string[];
  /** the map view was zoomed or panned since the tutorial started (counter) */
  viewMoves(): number;
  /** automatic edges (auto-tiling) available: the slope brush needs it */
  hasAutotile(): boolean;
  /** Playtest needs the ROM */
  canPlaytest(): boolean;
  /** Playtest was switched on during the tutorial */
  playtested(): boolean;
  /** the tutorial course was saved to a file and not changed since */
  saved(): boolean;
  /** Checks panel entries for the tutorial hole */
  issues(): Issue[];
  /** the ROM is loaded (export, emulator) */
  hasRom(): boolean;

  // actions ("Do it for me"); all go through the store and can be undone
  paintCells(cells: [number, number][], surface: number, label: string): void;
  paintDab(cx: number, cy: number, radius: number, surface: number, label: string): void;
  slope(cx: number, cy: number, radius: number, dir: number, strength: number): void;
  resize(width: number, height: number): void;
  setTee(p: Point): void;
  setPins(pins: Point[]): void;
  addObjects(objects: HoleObject[]): void;
  /** a tree brush from the catalogue */
  treeObject(p: Point): HoleObject | undefined;
  patchHole(fields: Partial<Pick<Hole, 'name' | 'par' | 'wind'>>, label: string): void;
  zoomDemo(): void;
  fit(): void;
  setPlaytest(on: boolean): void;
  save(): void | Promise<void>;
  openExport(): void;
  openEmulator(): void;
}

export const S = { fairway: 0, rough: 1, green: 3, water: 6, bunker: 0xb } as const;
const U = UNITS_PER_CELL;
/** tutorial layout (cells): the hole is 32 wide; the green near the top, the tee near the bottom */
export const LAYOUT = {
  width: 32, height: 112, startHeight: 128,
  green: { x: 16, y: 11, r: 4 },
  teeRowsFromBottom: 9,
};
const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => {
  const out: [number, number][] = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out.push([x, y]);
  return out;
};
const centre = (c: number) => c * U + U / 2;
const placed = (p: Point | undefined, h: Hole | undefined) => !!p && !!h && !(p.x === 0 && p.y === 0) && p.x >= 0 && p.y >= 0 && p.x < h.width * U && p.y < h.height * U;
const MARKER_TYPES = new Set([0, 3, 6, 7]);
/** placed objects that are not course markers (flag, tee, mound, green marker records) */
export function placedObjects(h: Hole | undefined): HoleObject[] {
  return (h?.objects ?? []).filter(o => !(o.type !== undefined && MARKER_TYPES.has(o.type)) && !/\/obj\/[0367]$/.test(o.asset));
}
const greenPins = (): Point[] => {
  const g = LAYOUT.green; const gx = g.x * U, gy = centre(g.y); const r = 22;
  return [{ x: gx, y: gy }, { x: gx + r, y: gy - 6 }, { x: gx - r, y: gy + 6 }, { x: gx + 4, y: gy - r }];
};
const teePoint = (h: Hole): Point => ({ x: 16 * U, y: centre(h.height - LAYOUT.teeRowsFromBottom) });
const DOCS = 'docs/tips-and-catches.md';

/** Fixes what the Checks panel reports for the tutorial hole (step 12's "Do it for me"). */
export function repairHole(c: TutorialCtx): void {
  const h = c.hole(); if (!h) return;
  if (c.surfaceCount(S.green) < 4) c.paintDab(LAYOUT.green.x, LAYOUT.green.y, LAYOUT.green.r, S.green, 'Paint green');
  const issues = () => c.issues();
  const has = (re: RegExp) => issues().some(i => re.test(i.message));
  if (has(/^Place the tee|tee is inside the course border/)) c.setTee(teePoint(h));
  if (has(/at least one pin|pin is outside|pin is on unpainted|Too many pin/)) c.setPins(greenPins());
  if (has(/No terrain painted/)) c.paintCells(rect(4, 3, h.width - 4, h.height - 3), S.rough, 'Paint rough');
  // the green marker record (type 0, no actor) every original hole has near the green
  if (has(/type-0 object/)) { const p = c.hole()!.pins[0] ?? greenPins()[0]!; c.addObjects([{ asset: 'game:usa/obj/0', type: 0, flags: 4, x: p.x, y: p.y }]); }
}

export function tutorialSteps(): TutorialStep<TutorialCtx>[] {
  let navBase = 0;
  return [
    {
      id: 'welcome', title: 'Welcome: what the map is',
      targets: ['[data-tut=map]'],
      body: [
        'This tutorial builds one hole, step by step, on its own "Tutorial course" tab, so your other courses are never touched.',
        'The map is a grid of cells seen from above. The tee is at the bottom and the green at the top; the golfer plays up the screen. One cell is 4 yards (16 map units).',
        'Each step lights up the control to use. Do it yourself, or press "Do it for me". Everything can be undone with Ctrl+Z.',
      ],
    },
    {
      id: 'navigate', title: 'Move around the map',
      targets: ['[data-tut=map]', '[data-tut=minimap]', '[data-tut=strip]', '[data-tut=zoom]'],
      body: [
        'Zoom with the mouse wheel (or + and -). Pan by holding Space and dragging, or drag with the right mouse button. Arrow keys pan when the map has focus.',
        'The minimap on the right shows the whole hole: click it to jump there. The strip at the bottom lists the 18 holes; we only work on hole 1.',
      ],
      enter: c => { navBase = c.viewMoves(); },
      tasks: [{ label: 'Zoom or pan the map once', done: c => c.viewMoves() > navBase }],
      doIt: c => c.zoomDemo(),
    },
    {
      id: 'size', title: 'Set the hole size',
      targets: ['[data-tut=size]'],
      enter: c => c.fit(),
      body: [
        'In the inspector on the right, set Height to ' + LAYOUT.height + ' and press Resize. Width stays ' + LAYOUT.width + '. (32 x 112 cells is 128 x 448 yards.)',
        'Catch: Resize keeps the top-left corner. Rows are added or cut at the bottom (columns on the right), and the tee, pins and objects do not move. Resize first, then place things. More in ' + DOCS + ' (Shaping holes).',
      ],
      tasks: [{ label: 'Resize the hole', done: c => c.history().includes('Resize hole') }],
      doIt: c => c.resize(LAYOUT.width, LAYOUT.height),
    },
    {
      id: 'background', title: 'Paint the rough',
      targets: ['.swatch[data-surface="1"]', '[data-tut=tool-rect]', '[data-tut=map]'],
      body: [
        'New ground starts as out of bounds (OB). A hole is shaped by painting: whatever stays OB is out of play, so the shape is not limited to the rectangle.',
        'Pick Rough in the palette, choose the Rectangle tool (R) and drag a big box over most of the map, leaving a few cells of OB around the edge.',
      ],
      tasks: [{ label: 'Paint a large area of rough', done: c => c.surfaceCount(S.rough) >= 150 }],
      doIt: c => { const h = c.hole(); if (!h) return; c.paintCells(rect(4, 3, h.width - 4, h.height - 3), S.rough, 'Paint rough'); },
    },
    {
      id: 'fairway', title: 'Paint a fairway',
      targets: ['.swatch[data-surface="0"]', '[data-tut=tool-paint]', '[data-tut=tool-rect]', '[data-tut=auto-edges]'],
      body: [
        'Pick Fairway and paint a strip from near the bottom towards the top with the Paint brush (B) or the Rectangle tool (R). A bigger brush size makes it quicker.',
        'Automatic edges (on by default) picks the matching edge and corner pieces, so borders look like the original courses. Turn it off only to place single terrain pieces by hand.',
      ],
      tasks: [{ label: 'Paint some fairway', done: c => c.surfaceCount(S.fairway) >= 40 }],
      doIt: c => { const h = c.hole(); if (!h) return; c.paintCells(rect(11, 18, 21, h.height - 12), S.fairway, 'Paint fairway'); },
    },
    {
      id: 'green', title: 'Paint a green and give it a slope',
      targets: ['.swatch[data-surface="3"]', '[data-tut=tool-slope]'],
      body: c => [
        'Pick Green and paint a round green near the top, at the end of the fairway. The collar (fringe) around it is added automatically.',
        c.hasAutotile()
          ? 'Then choose the Green slope tool (K), pick the downhill direction and strength under the tools, and paint over the green. Putts roll downhill; strength 0 makes it flat.'
          : 'The slope tool needs the automatic edges data from your ROM, so this part is optional here.',
      ],
      tasks: [
        { label: 'Paint a green', done: c => c.surfaceCount(S.green) >= 12 },
        { label: 'Paint a slope on the green', done: c => !c.hasAutotile() || c.history().includes('Green slope') },
      ],
      doIt: c => {
        const g = LAYOUT.green;
        if (c.surfaceCount(S.green) < 12) c.paintDab(g.x, g.y, g.r, S.green, 'Paint green');
        if (c.hasAutotile() && !c.history().includes('Green slope')) c.slope(g.x, g.y, g.r - 1, 8, 1);
      },
    },
    {
      id: 'hazards', title: 'Add a bunker and a water hazard',
      targets: ['.swatch[data-surface="11"]', '.swatch[data-surface="6"]'],
      body: [
        'Pick Bunker and paint a small bunker beside the green. Then pick Water hazard and paint a pond in the rough.',
        'Painted bunkers and ponds also add 3D-view stamps when you export, and those count towards the object limit (see step 10).',
      ],
      tasks: [
        { label: 'Paint a bunker', done: c => c.surfaceCount(S.bunker) >= 2 },
        { label: 'Paint a water hazard', done: c => c.surfaceCount(S.water) >= 3 },
      ],
      doIt: c => {
        if (c.surfaceCount(S.bunker) < 2) c.paintDab(22, 15, 1.6, S.bunker, 'Paint bunker');
        if (c.surfaceCount(S.water) < 3) c.paintCells(rect(5, 46, 9, 56), S.water, 'Paint water hazard');
      },
    },
    {
      id: 'tee', title: 'Place the tee',
      targets: ['.swatch[data-special="tee"]', '[data-tut=map]'],
      body: [
        'Under Course markers in the palette, pick Tee, then click near the bottom of the fairway. There is one tee per hole; clicking again moves it.',
        'Keep it a few cells away from the edge of the map: the game needs that border.',
      ],
      tasks: [{ label: 'Place the tee', done: c => placed(c.hole()?.tee, c.hole()) }],
      doIt: c => { const h = c.hole(); if (h) c.setTee(teePoint(h)); },
    },
    {
      id: 'pins', title: 'Place pins and read the distance',
      targets: ['.swatch[data-special="pin"]', '[data-tut=map]'],
      body: [
        'Pick Pin position and click on the green. A hole can have up to 8 pins; the game picks one per round, so spread them over the green.',
        'A dashed line now runs from the tee to pin 1, labelled in yards (4 yards per cell). The Ruler tool (U) measures any distance.',
      ],
      tasks: [{ label: 'Place at least one pin on the green', done: c => (c.hole()?.pins.length ?? 0) >= 1 }],
      doIt: c => c.setPins(greenPins()),
    },
    {
      id: 'trees', title: 'Place a few trees',
      targets: ['[data-tut=palette] .swatch[data-tree]', '[data-tut=tool-object]'],
      body: [
        'Pick a tree under Objects and click in the rough a few times. Use Select (V) to move or delete one.',
        'Catch: a hole holds at most 45 object records, and that count includes the tee, flag, mounds and the 3D-view stamps the export adds for the green, bunkers and ponds. The Checks panel counts them for you. More than about 20 trees in view at once can halt the game.',
      ],
      tasks: [{ label: 'Place 3 trees (or other objects)', done: c => placedObjects(c.hole()).length >= 3 }],
      doIt: c => {
        const h = c.hole(); if (!h) return;
        const have = placedObjects(h).length;
        const spots: Point[] = [{ x: centre(25), y: centre(30) }, { x: centre(6), y: centre(32) }, { x: centre(25), y: centre(70) }, { x: centre(26), y: centre(84) }];
        const objs = spots.slice(0, Math.max(0, 3 - have)).map(p => c.treeObject(p)).filter((o): o is HoleObject => !!o);
        if (objs.length) c.addObjects(objs);
      },
    },
    {
      id: 'inspector', title: 'Name, par and wind',
      targets: ['[data-tut=hole-name]', '[data-tut=hole-par]', '[data-tut=hole-wind]'],
      autoAdvance: false,
      body: [
        'In the inspector, give the hole a name, choose its par (3, 4 or 5) and decide whether wind blows on this hole.',
        'The course name and the in-game names (8 characters shown in the game) are in Course settings at the top.',
      ],
      tasks: [{ label: 'Give the hole a name', done: c => { const n = c.hole()?.name ?? ''; return n.trim() !== '' && n !== 'Hole 1'; } }],
      doIt: c => c.patchHole({ name: 'My first hole', par: 4, wind: { enabled: true } }, 'Name hole'),
    },
    {
      id: 'checks', title: 'Check for problems',
      targets: ['[data-tut=checks]', '[data-tut=checks-btn]'],
      body: c => {
        const n = c.issues().length;
        return [
          'The Checks panel lists problems (✘, the export refuses them) and warnings (⚠) per hole. Click an entry to jump to the spot on the map.',
          n ? 'Hole 1 has ' + n + ' entr' + (n === 1 ? 'y' : 'ies') + ' right now. Fix them, or press "Do it for me".' : 'Hole 1 has no problems.',
        ];
      },
      tasks: [{ label: 'No problems or warnings for hole 1', done: c => c.issues().length === 0 }],
      doIt: c => repairHole(c),
    },
    {
      id: 'playtest', title: 'Playtest the hole',
      targets: ['[data-tut=mode]'],
      body: c => c.canPlaytest() ? [
        'Switch from Edit to Playtest at the top of the map. Arrow keys aim and pick the club, Q and E add curve, Space swings and R restarts.',
        'It uses the game\'s shot physics, so you can check distances and hazards. Switch back to Edit when you are done.',
      ] : ['Playtest needs your turfmast.zip loaded, so skip this step for now.'],
      tasks: [{ label: 'Open Playtest', done: c => !c.canPlaytest() || c.playtested() }],
      doIt: c => c.setPlaytest(true),
    },
    {
      id: 'save', title: 'Save the course',
      targets: ['[data-tut=file-menu]'],
      enter: c => c.setPlaytest(false),
      body: [
        'File → Save course XML (Ctrl+S) downloads a .ntmcourse.xml file. It holds only your layout and names, no game data, so you can share it and open it again with File → Open.',
        'The editor also autosaves in this browser; the file is your real backup.',
      ],
      tasks: [{ label: 'Save the course XML', done: c => c.saved() }],
      doIt: c => c.save(),
    },
    {
      id: 'next', title: 'Next steps',
      targets: ['[data-tut=export]', '[data-tut=emu]'],
      body: [
        'Export ROM… builds a copy of your turfmast.zip with up to four custom courses: pick which original course slot each one replaces. Your original file is never changed.',
        'Test ▶ plays the export in the built-in emulator when its files are installed. The other 17 holes of a course still need building before export.',
        'Hints and catches (resizing, limits, trees, the 3D view, names) are collected in ' + DOCS + '. The tutorial is in the Help menu whenever you want it again.',
      ],
      actions: [
        { label: 'Open the export dialog', run: c => c.openExport(), enabled: c => c.hasRom() },
        { label: 'Test in emulator', run: c => c.openEmulator(), enabled: c => c.hasRom() },
      ],
    },
  ];
}
