-- Turf Maker MAME harness (dev only; never ships with the editor).
-- Driven by tools/mame/run.sh. Reads a step script (NTMH_SCRIPT) and writes
-- everything to NTMH_OUT: log.txt, status.txt, snap/*.png, RAM dumps.
--
-- Unlike a pure input-replay harness this one MAY write emulated memory
-- (POKE*, GOTO) so tests can jump straight to a course/hole. Scripts that
-- must prove "reachable by a player" should simply not use those steps.
--
-- Step syntax: one step per line, '#' comments, fields split on whitespace.
-- Numbers: decimal, 0x-hex or $-hex. See docs/mame-harness.md.

-- MAME re-runs the autoboot script after a machine reset; keep the first instance only.
if NTMH_LOADED then return end
NTMH_LOADED = true

local OUT    = os.getenv("NTMH_OUT") or "local/mame/out"
local SCRIPT = os.getenv("NTMH_SCRIPT") or ""
local LIMIT  = tonumber(os.getenv("NTMH_LIMIT") or "200000")
local HANG   = tonumber(os.getenv("NTMH_HANG_FRAMES") or "600")
os.execute("mkdir -p '" .. OUT .. "'")

local machine = manager.machine
local cpu = machine.devices[":maincpu"]
local mem = cpu.spaces["program"]
local screen = machine.screens[":screen"]
local frame = 0

local logf = io.open(OUT .. "/log.txt", "w")
local function log(fmt, ...)
  local s = string.format(fmt, ...)
  logf:write(string.format("%7d  %s\n", frame, s)); logf:flush()
  print(string.format("NTMH %d %s", frame, s))
end

local function num(s)
  if s == nil then return nil end
  if s:match("^0[xX]") then return tonumber(s:sub(3), 16) end
  if s:match("^%$") then return tonumber(s:sub(2), 16) end
  return tonumber(s)
end
local function pc() return cpu.state["CURPC"].value end
local function u8(a) return mem:read_u8(a) end
local function u16(a) return mem:read_u16(a) end
local function u32(a) return mem:read_u32(a) end

-- ---------------------------------------------------------------- exit ---
local STATUS = { ok = 0, fail = 1, trap = 2, reset = 3, hang = 4, timeout = 5 }
local finished = false
local function finish(kind, detail)
  if finished then return end
  finished = true
  local f = io.open(OUT .. "/status.txt", "w")
  f:write(string.format("%s\t%d\t%d\t%s\n", kind, STATUS[kind] or 1, frame, detail or ""))
  f:close()
  log("FINISH %s %s", kind, detail or "")
  pcall(function() screen:snapshot("final.png") end)
  machine:exit()
end

-- -------------------------------------------------------------- inputs ---
local ALIAS = {
  A = {":edge:joy:JOY1", "P1 A"}, B = {":edge:joy:JOY1", "P1 B"},
  C = {":edge:joy:JOY1", "P1 C"}, D = {":edge:joy:JOY1", "P1 D"},
  UP = {":edge:joy:JOY1", "P1 Up"}, DOWN = {":edge:joy:JOY1", "P1 Down"},
  LEFT = {":edge:joy:JOY1", "P1 Left"}, RIGHT = {":edge:joy:JOY1", "P1 Right"},
  P2A = {":edge:joy:JOY2", "P2 A"}, P2B = {":edge:joy:JOY2", "P2 B"},
  P2C = {":edge:joy:JOY2", "P2 C"}, P2D = {":edge:joy:JOY2", "P2 D"},
  P2UP = {":edge:joy:JOY2", "P2 Up"}, P2DOWN = {":edge:joy:JOY2", "P2 Down"},
  P2LEFT = {":edge:joy:JOY2", "P2 Left"}, P2RIGHT = {":edge:joy:JOY2", "P2 Right"},
  COIN = {":AUDIO_COIN", "Coin 1"}, COIN2 = {":AUDIO_COIN", "Coin 2"},
  SERVICE = {":AUDIO_COIN", "Service 1"},
  START = {":edge:joy:START", "1 Player Start"}, START2 = {":edge:joy:START", "2 Players Start"},
  TEST = {":TEST", "Service Mode"},
}
-- AES (console) ports: same names, different tags; it has no coin slots.
local AES_TAG = { [":edge:joy:JOY1"] = ":ctrl1:joy:JOY", [":edge:joy:JOY2"] = ":ctrl2:joy:JOY" }
local AES_START = { START = {":ctrl1:joy:START_SELECT", "P1 Start"}, START2 = {":ctrl2:joy:START_SELECT", "P2 Start"},
  SELECT = {":ctrl1:joy:START_SELECT", "P1 Select"} }
local IS_AES = machine.ioport.ports[":edge:joy:JOY1"] == nil
local releases = {}
local function field_of(name)
  local a = ALIAS[name:upper()]
  if IS_AES then
    a = AES_START[name:upper()] or (a and AES_TAG[a[1]] and { AES_TAG[a[1]], a[2] }) or a
  end
  local tag, fname
  if a then tag, fname = a[1], a[2] else tag, fname = name:match("^(.-)|(.+)$") end
  local port = tag and machine.ioport.ports[tag]
  return port and port.fields[fname]
end
local function press(name, dur)
  if IS_AES and (name:upper() == "COIN" or name:upper() == "COIN2") then return true end  -- no coins on AES
  local f = field_of(name)
  if not f then log("ERROR no input %s", name); return false end
  f:set_value(1)
  releases[#releases + 1] = { f = f, at = frame + (dur or 6) }
  return true
end

-- ---------------------------------------------------------- watchdogs ---
-- The game's trap #15 fatal handler spins at 0xE416. Every other exception
-- vector whose handler lies in the cart is watched once the game runs.
taps = {}
local exc_names = { [2]="bus error", [3]="address error", [4]="illegal instruction",
  [5]="divide by zero", [6]="CHK", [7]="TRAPV", [8]="privilege violation",
  [10]="line A", [11]="line F" }
local function watch_exec(addr, label)
  taps[#taps + 1] = mem:install_read_tap(addr, addr + 15, "x" .. addr, function(off)
    if pc() == addr and not finished then finish("trap", string.format("%s at 0x%06X", label, addr)) end
  end)
end
local game_seen = false
local function arm_exception_watch()
  watch_exec(0xE416, "trap #15 fatal halt")
  for v, name in pairs(exc_names) do
    local h = u32(v * 4)
    if h and h >= 0x400 and h < 0x100000 then watch_exec(h, name .. " handler") end
  end
end
reset_note = emu.add_machine_reset_notifier(function()
  if game_seen and not finished then finish("reset", "machine reset (watchdog?)") end
end)

-- hang: CPU inside one 32-byte window AND work RAM unchanged over HANG frames
local hang_pcwin, hang_count, hang_sum = nil, 0, nil
local function ram_sum()
  local s = 0
  for a = 0x100000, 0x10FFFC, 64 do s = (s * 31 + u32(a)) % 4294967291 end
  return s
end
local function hang_check()
  if pc() >= 0x300000 then hang_pcwin, hang_count = nil, 0; return end  -- BIOS waits are legit
  local w = pc() // 32
  if w == hang_pcwin then
    hang_count = hang_count + 1
    if hang_count == HANG // 2 then hang_sum = ram_sum() end
    if hang_count >= HANG then
      if ram_sum() == hang_sum then finish("hang", string.format("PC 0x%06X", pc())) end
      hang_count = 0
    end
  else hang_pcwin, hang_count = w, 0 end
end

-- --------------------------------------------------------------- GOTO ---
-- When hole_start_continue (0xEB2E) executes, overwrite hole_number
-- (0x10D4BC, word, 1..18). The course itself must be chosen on the course
-- select screen (SELECTCOURSE): poking course_index late leaves the select
-- flow's per-course state (leaderboard, palettes) inconsistent and can trap.
local goto_req = nil
local function arm_goto_tap()
  taps[#taps + 1] = mem:install_read_tap(0xEB2E, 0xEB3D, "goto", function(off)
    if goto_req and pc() == 0xEB2E then
      mem:write_u16(0x10D4BC, goto_req.hole)
      log("GOTO applied course=%d hole=%d", u16(0x10D4B8), goto_req.hole)
      if not goto_req.sticky then goto_req = nil end
    end
  end)
end

-- PC landmarks for WAITPC (counts executions of the instruction at addr).
-- The 68000 prefetches: an instruction at X is executing when a fetch inside
-- X..X+15 happens with CURPC == X, so every exec tap spans 16 bytes.
local pc_hits = {}
local function arm_pc(addr)
  if pc_hits[addr] ~= nil then return end
  pc_hits[addr] = 0
  taps[#taps + 1] = mem:install_read_tap(addr, addr + 15, "pc" .. addr, function()
    if pc() == addr then pc_hits[addr] = pc_hits[addr] + 1 end
  end)
end

-- ---------------------------------------------------------- the script ---
local steps = {}
local function load_script(path)
  local fh = io.open(path, "r")
  if not fh then error("cannot open script " .. path) end
  for line in fh:lines() do
    line = line:gsub("#.*$", ""):match("^%s*(.-)%s*$")
    if line ~= "" then
      local p = {}
      for w in line:gmatch("%S+") do p[#p + 1] = w end
      if p[1]:upper() == "INCLUDE" then
        local inc = p[2]
        if not inc:match("^/") then inc = (path:match("^(.*)/") or ".") .. "/" .. inc end
        load_script(inc)
      else steps[#steps + 1] = p end
    end
  end
  fh:close()
end
load_script(SCRIPT)
log("script %s: %d steps", SCRIPT, #steps)

local ip, wait_until, cond, cond_deadline = 1, 0, nil, nil
local autosnap = nil
local watches = {}
local function dump(addr, len, name)
  local f = io.open(OUT .. "/" .. name .. ".bin", "wb")
  local t = {}
  for i = 0, len - 1 do t[#t + 1] = string.char(u8(addr + i)) end
  f:write(table.concat(t)); f:close()
  log("DUMP 0x%06X +0x%X -> %s.bin", addr, len, name)
end

local function exec(p)
  local k = p[1]:upper()
  if k == "WAIT" then wait_until = frame + num(p[2])
  elseif k == "PRESS" then   -- PRESS input [hold=6] [gap=6]
    local d = num(p[3]) or 6
    press(p[2], d); wait_until = frame + d + (num(p[4]) or 6)
  elseif k == "HOLD" then press(p[2], num(p[3]))      -- non-blocking hold
  elseif k == "TAPS" then   -- TAPS input count [every=20]
    local c, e = num(p[3]), num(p[4]) or 20
    for i = 0, c - 1 do releases[#releases + 1] = { press_at = frame + i * e, name = p[2], dur = 4 } end
    wait_until = frame + c * e
  elseif k == "SNAP" then screen:snapshot((p[2] or ("f" .. frame)) .. ".png"); log("SNAP %s", p[2] or "")
  elseif k == "AUTOSNAP" then   -- AUTOSNAP every [prefix] | AUTOSNAP off
    if p[2] == "off" then autosnap = nil else autosnap = { every = num(p[2]), prefix = p[3] or "auto" } end
  elseif k == "DUMP" then dump(num(p[2]), num(p[3]), p[4] or string.format("ram_%06x", num(p[2])))
  elseif k == "POKE8" then mem:write_u8(num(p[2]), num(p[3]))
  elseif k == "POKE16" then mem:write_u16(num(p[2]), num(p[3]))
  elseif k == "POKE32" then mem:write_u32(num(p[2]), num(p[3]))
  elseif k == "PEEK" then
    local a = num(p[2]); log("PEEK 0x%06X = %02X %04X %08X", a, u8(a), u16(a & ~1), u32(a & ~1))
  elseif k == "WAITB" then  -- addr mask value [timeout]
    local a, m, v = num(p[2]), num(p[3]), num(p[4])
    cond = function() return (u8(a) & m) == v end; cond_deadline = frame + (num(p[5]) or 3600)
  elseif k == "WAITW" then
    local a, v = num(p[2]), num(p[3])
    cond = function() return u16(a) == v end; cond_deadline = frame + (num(p[4]) or 3600)
  elseif k == "WAITL" then
    local a, v = num(p[2]), num(p[3])
    cond = function() return u32(a) == v end; cond_deadline = frame + (num(p[4]) or 3600)
  elseif k == "TAPWAITL" then  -- TAPWAITL input every addr value [timeout]: tap until u32(addr) == value
    local inp, e, a, v = p[2], num(p[3]), num(p[4]), num(p[5])
    local start = frame
    cond = function()
      if u32(a) == v then return true end
      if (frame - start) % e == 0 then press(inp, 4) end
      return false
    end
    cond_deadline = frame + (num(p[6]) or 3600)
  elseif k == "WAITPC" then   -- addr [timeout]
    local a = num(p[2]); arm_pc(a); local base = pc_hits[a]
    cond = function() return pc_hits[a] > base end; cond_deadline = frame + (num(p[3]) or 3600)
  elseif k == "WAITGAME" then
    cond = function() return game_seen end; cond_deadline = frame + (num(p[2]) or 3600)
  elseif k == "GOTO" then   -- GOTO hole [sticky]: next hole start loads this hole of the selected course
    goto_req = { hole = num(p[2]), sticky = (p[3] == "sticky") }
    log("GOTO armed hole=%d", goto_req.hole)
  elseif k == "DEVFLAGS" then mem:write_u16(0x100000, num(p[2]))
  elseif k == "SAVE" then machine:save(p[2]); log("SAVE %s", p[2])
  elseif k == "LOAD" then machine:load(p[2]); log("LOAD %s", p[2])
  elseif k == "LOG" then log("LOG %s", table.concat(p, " ", 2))
  elseif k == "STATE" then
    log("STATE phase=%02X mode=%02X demo=%02X course=%d hole=%d root=%06X pc=%06X mvs=%02X country=%02X",
      u8(0x10EBBE), u8(0x102EBA), u8(0x102EBB), u16(0x10D4B8), u16(0x10D4BC), u32(0x100160), pc(),
      u8(0x10FD82), u8(0x10FD83))
  elseif k == "WATCH" then   -- WATCH addr [size=4]: log every change of the value
    watches[#watches + 1] = { addr = num(p[2]), size = num(p[3]) or 4, last = nil }
  elseif k == "SELECTCOURSE" then
    -- On the course select screen: move the cursor to the card that holds course N
    -- (slot tables 0x6B156/0x6B15E/0x6B166 by BIOS country code; slot bit 0 = row,
    -- bit 1 = column) and confirm with A. Expands into PRESS steps.
    local want, cc = num(p[2]), u8(0x10FD83)
    local base = (cc == 0 and 0x6B156) or (cc == 1 and 0x6B15E) or 0x6B166
    local slot = nil
    for s = 0, 3 do if u16(base + 2 * s) == want then slot = s end end
    if not slot then finish("fail", "SELECTCOURSE: course not in slot table"); return end
    local ins = {}
    if slot & 1 == 1 then ins[#ins + 1] = { "PRESS", "DOWN", "6", "20" } end
    if slot & 2 == 2 then ins[#ins + 1] = { "PRESS", "RIGHT", "6", "20" } end
    ins[#ins + 1] = { "WAIT", "20" }
    ins[#ins + 1] = { "PRESS", "A" }
    for i = #ins, 1, -1 do table.insert(steps, ip, ins[i]) end
    log("SELECTCOURSE %d -> slot %d (country %d)", want, slot, cc)
  elseif k == "FASTBOOT" then
    -- cart header byte 0x114 = 2 in the emulated ROM only (no BIOS eye-catcher animation); put it
    -- first in the script. The zip on disk is not touched.
    local r = machine.memory.regions[":cslot1:maincpu"]
    if r then r:write_u16(0x114, (r:read_u16(0x114) & 0x00FF) | 0x0200); log("FASTBOOT eye-catcher off") end
  elseif k == "JUMP" then
    -- JUMP course hole [golfer=0]: after WAITGAME, the fast route to the tee (same as the browser
    -- panel's "Jump straight to this hole", src/emu/quickstart.ts): coin, START as soon as the title
    -- takes it, tap A through mode select, golfer by position (RIGHT taps), course on the select
    -- screen, GOTO the hole, tap A through the leaderboard and the pre-hole screen until the shot
    -- sequencer runs (root 0xEBB2).
    local c, h, g = num(p[2]), num(p[3]), num(p[4]) or 0
    local ins = { { "POKE8", "0x10FD90", "1" } }
    if not IS_AES then ins[#ins + 1] = { "PRESS", "COIN", "4", "4" } end
    ins[#ins + 1] = { "TAPWAITL", "START", "20", "0x100160", "0xE884", "3000" }
    ins[#ins + 1] = { "TAPWAITL", "A", "20", "0x102EB0", "0xE8D4", "1200" }
    ins[#ins + 1] = { "WAIT", "24" }
    for _ = 1, g do ins[#ins + 1] = { "PRESS", "RIGHT", "4", "10" } end
    ins[#ins + 1] = { "TAPWAITL", "A", "20", "0x102EB0", "0xE968", "1200" }
    ins[#ins + 1] = { "WAIT", "30" }
    ins[#ins + 1] = { "GOTO", tostring(h) }
    ins[#ins + 1] = { "SELECTCOURSE", tostring(c) }
    ins[#ins + 1] = { "TAPWAITL", "A", "20", "0x100160", "0xEBB2", "3000" }
    ins[#ins + 1] = { "LOG", "JUMP", "tee" }
    for i = #ins, 1, -1 do table.insert(steps, ip, ins[i]) end
    log("JUMP course=%d hole=%d golfer=%d", c, h, g)
  elseif k == "PORTS" then   -- log every input port/field (helps when the system is not MVS)
    for tag, port in pairs(machine.ioport.ports) do
      for fname, _ in pairs(port.fields) do log("PORT %s|%s", tag, fname) end
    end
  elseif k == "EXIT" then finish(p[2] or "ok", table.concat(p, " ", 3))
  else log("ERROR unknown step %s", k); finish("fail", "unknown step " .. k) end
end

frame_note = emu.add_machine_frame_notifier(function()
  if finished then return end
  frame = frame + 1
  local keep = {}
  for _, r in ipairs(releases) do
    if r.press_at then
      if frame >= r.press_at then press(r.name, r.dur) else keep[#keep + 1] = r end
    elseif frame >= r.at then r.f:set_value(0) else keep[#keep + 1] = r end
  end
  releases = keep
  if not game_seen and pc() >= 0x400 and pc() < 0x100000 then
    game_seen = true; log("game entry at PC 0x%06X", pc())
    arm_exception_watch(); arm_goto_tap()
  end
  if game_seen then hang_check() end
  for _, w in ipairs(watches) do
    local v = (w.size == 1 and u8(w.addr)) or (w.size == 2 and u16(w.addr)) or u32(w.addr)
    if v ~= w.last then log("WATCH 0x%06X = 0x%X", w.addr, v); w.last = v end
  end
  if autosnap and frame % autosnap.every == 0 then
    screen:snapshot(string.format("%s_%07d.png", autosnap.prefix, frame))
  end
  if frame >= LIMIT then finish("timeout", "frame limit"); return end
  while not finished do
    if cond then
      if cond() then cond = nil
      elseif frame >= cond_deadline then finish("timeout", "wait at step " .. (ip - 1)); return
      else return end
    end
    if frame < wait_until then return end
    if ip > #steps then finish("ok", "script end"); return end
    local p = steps[ip]; ip = ip + 1
    exec(p)
  end
end)
