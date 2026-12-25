#!/usr/bin/env bash
# Run turfmast in MAME under the Turf Maker harness (dev only).
# Usage: tools/mame/run.sh [options] SCRIPT
#   --zip PATH        game zip to test (any name; staged as turfmast.zip). Default mame_roms/turfmast.zip
#   --bios-zip PATH   Neo Geo BIOS zip. Default mame_roms/neogeo.zip
#   --system mvs|aes  default mvs. aes builds a local aes.zip from the BIOS zip's Universe BIOS + 000-lo
#   --bios NAME       BIOS option (mvs: us, euro, japan, asia-mv1c, unibios40...; aes: unibios40). Default: us / unibios40
#   --out DIR         output dir (log.txt, status.txt, snap/, dumps). Default local/mame/out/<script name>
#   --frames N        hard frame limit (default 200000)
#   --hang N          frames before a stuck CPU counts as a hang (default 600)
#   (MAME always runs headless and muted: -video none -sound none)
#   --nvram DIR       reuse an nvram dir (soft DIPs, best scores); default fresh per run
#   --wav FILE        also write the game's sound to a WAV file (still muted; WAVs of the original music are game data: local/ only)
#   --mame PATH       MAME binary. Default /usr/games/mame
#   --jump C:H[:G]    no SCRIPT needed: fast route to the tee of course C (0-3), hole H (1-18), golfer G (0-5),
#                     snapshot snap/tee.png, exit ok (same route as the browser panel's "Jump straight to this hole")
# Exit code: 0 ok, 1 fail, 2 trap, 3 reset, 4 hang, 5 timeout (see status.txt).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
zip="$repo/mame_roms/turfmast.zip"; bioszip="$repo/mame_roms/neogeo.zip"
system=mvs; bios=""; out=""; frames=200000; hang=600; nvram=""; wav=""; mame=/usr/games/mame; script=""; jump=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --zip) zip="$(realpath "$2")"; shift 2;;
    --bios-zip) bioszip="$(realpath "$2")"; shift 2;;
    --system) system="$2"; shift 2;;
    --bios) bios="$2"; shift 2;;
    --out) out="$2"; shift 2;;
    --frames) frames="$2"; shift 2;;
    --hang) hang="$2"; shift 2;;
    --nvram) nvram="$(realpath -m "$2")"; shift 2;;
    --wav) wav="$(realpath -m "$2")"; shift 2;;
    --mame) mame="$2"; shift 2;;
    --jump) jump="$2"; shift 2;;
    -h|--help) sed -n 2,18p "$0"; exit 0;;
    -*) echo "unknown option $1" >&2; exit 1;;
    *) script="$(realpath "$1")"; shift;;
  esac
done
if [[ -n "$jump" ]]; then
  [[ "$jump" =~ ^[0-3]:([1-9]|1[0-8])(:[0-5])?$ ]] || { echo "--jump wants COURSE:HOLE[:GOLFER], e.g. 0:5 or 2:18:3" >&2; exit 1; }
  IFS=: read -r jc jh jg <<< "$jump"
  [[ -n "$out" ]] || out="$repo/local/mame/out/jump_${jc}_${jh}"
  script="__jump__"
fi
[[ -n "$script" ]] || { echo "usage: $0 [options] SCRIPT" >&2; exit 1; }
[[ -f "$zip" ]] || { echo "no game zip: $zip" >&2; exit 1; }
[[ -f "$bioszip" ]] || { echo "no BIOS zip: $bioszip" >&2; exit 1; }
name="$(basename "$script" .ntmh)"
[[ -n "$out" ]] || out="$repo/local/mame/out/$name"
out="$(realpath -m "$out")"
rm -rf "$out"; mkdir -p "$out/snap" "$out/cfg" "$out/state" "$out/home"
[[ -n "$nvram" ]] || nvram="$out/nvram"; mkdir -p "$nvram"
if [[ "$script" == __jump__ ]]; then
  script="$out/jump.ntmh"
  printf 'FASTBOOT\nWAITGAME 3000\nJUMP %s %s %s\nWAIT 90\nSTATE\nSNAP tee\nEXIT ok\n' "$jc" "$jh" "${jg:-0}" > "$script"
fi

# staged rompath: always local, gitignored; symlinks only (plus a generated aes.zip)
rp="$out/rompath"; mkdir -p "$rp/neogeo"
ln -sf "$zip" "$rp/turfmast.zip"; ln -sf "$zip" "$rp/neogeo/turfmast.zip"; ln -sf "$bioszip" "$rp/neogeo.zip"
if [[ "$system" == aes ]]; then
  [[ -n "$bios" ]] || bios=unibios40
  cache="$repo/local/mame/aes-cache"; mkdir -p "$cache"
  if [[ ! -f "$cache/aes.zip" ]]; then
    tmp="$(mktemp -d)"; (cd "$tmp" && unzip -q "$bioszip" uni-bios_4_0.rom 000-lo.lo && zip -q "$cache/aes.zip" uni-bios_4_0.rom 000-lo.lo); rm -rf "$tmp"
  fi
  ln -sf "$cache/aes.zip" "$rp/aes.zip"
  sysargs=(aes -cart turfmast -bios "$bios" -hashpath /usr/share/games/mame/hash)
else
  [[ -n "$bios" ]] || bios=us
  sysargs=(turfmast -bios "$bios")
fi
vargs=(-video none -sound none -nothrottle -seconds_to_run 36000)   # always headless + muted (project rule)
[[ -z "$wav" ]] || vargs+=(-wavwrite "$wav")

NTMH_OUT="$out" NTMH_SCRIPT="$script" NTMH_LIMIT="$frames" NTMH_HANG_FRAMES="$hang" \
"$mame" "${sysargs[@]}" -rompath "$rp" -noreadconfig "${vargs[@]}" -skip_gameinfo -nomouse \
  -cfg_directory "$out/cfg" -nvram_directory "$nvram" -state_directory "$out/state" \
  -snapshot_directory "$out/snap" -homepath "$out/home" -diff_directory "$out/home" \
  -autoboot_script "$here/harness.lua" -autoboot_delay 0 > "$out/mame.log" 2>&1 || true
if [[ ! -f "$out/status.txt" ]]; then echo "fail (no status; see $out/mame.log)"; tail -5 "$out/mame.log"; exit 1; fi
read -r kind code fr detail < "$out/status.txt" || true
echo "$kind code=$code frame=$fr $detail  (out: $out)"
exit "$code"
