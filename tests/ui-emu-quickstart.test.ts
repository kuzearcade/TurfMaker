import { quickStartLua, GOLFER_COUNT } from '../src/emu/quickstart';
import { defaultChoices, KEY_HELP, GPL_NOTICE } from '../src/emu/panel';

describe('emulator quick start Lua', () => {
  it('embeds the course, hole and options', () => {
    const l = quickStartLua({ course: 2, hole: 7, muted: true });
    expect(l).toContain('local COURSE, HOLE, STOP_AT_SELECT = 2, 7, false');
    expect(l).toContain('local USER_MUTED = true');
    expect(l).toContain('0xEB2E');
    expect(l).not.toMatch(/machine:exit|manager\.machine:exit/);   // never quits the player
  });
  it('clamps bad input', () => {
    const l = quickStartLua({ course: 9, hole: 40 });
    expect(l).toContain('local COURSE, HOLE, STOP_AT_SELECT = 0, 1, false');
    expect(quickStartLua({})).toContain('local COURSE, HOLE, STOP_AT_SELECT = -1, 1, false');
  });
  it('jump mode is the default: eye-catcher skip, fast-forward signal, golfer, tee state for replay', () => {
    const l = quickStartLua({ course: 1, hole: 4, golfer: 3 });
    expect(l).toContain('local GOLFER, JUMP, DRIVE = 3, true, true');
    expect(l).toContain('say("fast " .. (on and "1" or "0"))');
    expect(l).toContain('r:write_u16(0x114');                  // emulated ROM only, never the zip
    expect(l).toContain('machine:save("ntmtee")');
    expect(l).toContain('c == "replay"');
    expect(l).toContain('0xEBB2');
    expect(quickStartLua({ course: 1, golfer: 99 })).toContain('local GOLFER, JUMP, DRIVE = 0, true, true');
    expect(GOLFER_COUNT).toBe(6);
  });
  it('full boot presses nothing; course select stop still drives the menus', () => {
    expect(quickStartLua({ course: 2, hole: 3, jump: false })).toContain('local GOLFER, JUMP, DRIVE = 0, false, false');
    expect(quickStartLua({ hole: 3 })).toContain('local GOLFER, JUMP, DRIVE = 0, true, false');
    expect(quickStartLua({ course: 2, jump: false, stopAtSelect: true })).toContain('local GOLFER, JUMP, DRIVE = 0, false, true');
  });
  it('sanitises the command file path', () => {
    expect(quickStartLua({ commandFile: '/x"; os.execute("rm") --' })).not.toContain('os.execute("rm")');
  });
  it('panel defaults: active course in its preferred slot', () => {
    const mk = (id: string, s?: 0 | 1 | 2 | 3) => ({ id, course: { meta: { preferredSlot: s } } });
    const a = mk('a', 2), b = mk('b', 2), c = mk('c', 3);
    const store = { current: a, courses: [a, b, c] } as never;
    expect(defaultChoices(store)).toEqual([null, null, 'a', 'c']);
    expect(KEY_HELP.length).toBeGreaterThan(5);
    expect(GPL_NOTICE).toMatch(/GNU General Public License/);
  });
});
