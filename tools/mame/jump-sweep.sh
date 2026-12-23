#!/usr/bin/env bash
# Jump to the tee of every hole of every course slot (run.sh --jump) and check each one (dev only).
# Usage: tools/mame/jump-sweep.sh [--zip PATH] [--out DIR] [--jobs N] [--golfer G] [--slots "0 1 2 3"] [--holes "1 ... 18"]
# Each run must finish ok with the STATE line showing the requested course and hole (shot sequencer
# root 0xEBB2). Writes summary.txt and a contact sheet per slot (sheet_<slot>.png) to the output dir.
# MAME runs headless and muted through run.sh.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../.." && pwd)"
zip="$repo/mame_roms/turfmast.zip"; out="$repo/local/mame/out/jump-sweep"; jobs=6; golfer=0
slots="0 1 2 3"; holes="$(seq -s ' ' 1 18)"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --zip) zip="$(realpath "$2")"; shift 2;;
    --out) out="$(realpath -m "$2")"; shift 2;;
    --jobs) jobs="$2"; shift 2;;
    --golfer) golfer="$2"; shift 2;;
    --slots) slots="$2"; shift 2;;
    --holes) holes="$2"; shift 2;;
    -h|--help) sed -n 2,6p "$0"; exit 0;;
    *) echo "unknown option $1" >&2; exit 1;;
  esac
done
rm -rf "$out"; mkdir -p "$out"
one() {  # slot hole
  local d="$out/s$1_h$(printf %02d "$2")"
  "$here/run.sh" --zip "$zip" --out "$d" --jump "$1:$2:$golfer" > /dev/null 2>&1
  local code=$? st state frame
  st="$(cat "$d/status.txt" 2>/dev/null | cut -f1)"
  state="$(grep -o 'course=[0-9]* hole=[0-9]* root=[0-9A-F]*' "$d/log.txt" 2>/dev/null | tail -1)"
  frame="$(grep 'LOG JUMP tee' "$d/log.txt" 2>/dev/null | awk '{print $1}')"
  local verdict=ok
  [[ $code -eq 0 && "$state" == "course=$1 hole=$2 root=00EBB2" ]] || verdict=FAIL
  echo "$verdict slot=$1 hole=$2 status=${st:-none} tee_frame=${frame:-?} $state"
}
export -f one; export here out zip golfer
for s in $slots; do for h in $holes; do echo "$s $h"; done; done \
  | xargs -P "$jobs" -n 2 bash -c 'one "$0" "$1"' | sort -V -k2,3 > "$out/summary.txt"
for s in $slots; do
  imgs=(); for h in $holes; do f="$out/s${s}_h$(printf %02d "$h")/snap/tee.png"; [[ -f "$f" ]] && imgs+=("$f"); done
  if [[ ${#imgs[@]} -gt 0 ]]; then python3 "$here/contact.py" "$out/sheet_$s.png" "${imgs[@]}" --cols 6 --scale 0.5 2>/dev/null || true; fi
done
fails=$(grep -c '^FAIL' "$out/summary.txt")
total=$(wc -l < "$out/summary.txt")
echo "$((total - fails))/$total ok (summary: $out/summary.txt)"
[[ $fails -eq 0 && $total -gt 0 ]]
