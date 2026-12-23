#!/usr/bin/env python3
"""Make a labelled contact sheet from harness snapshots (dev only, output stays in local/).
usage: contact.py OUT.png IMG... [--cols N] [--scale S]"""
import sys
from PIL import Image, ImageDraw

def main(argv):
    cols, scale, files, out = 4, 1.0, [], None
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == '--cols': cols = int(argv[i + 1]); i += 2; continue
        if a == '--scale': scale = float(argv[i + 1]); i += 2; continue
        if out is None: out = a
        else: files.append(a)
        i += 1
    if not files: sys.exit('no images')
    ims = [Image.open(f).convert('RGB') for f in files]
    w, h = int(ims[0].width * scale), int(ims[0].height * scale)
    rows = (len(ims) + cols - 1) // cols
    sheet = Image.new('RGB', (cols * w, rows * (h + 12)), (40, 40, 40))
    d = ImageDraw.Draw(sheet)
    for k, (im, f) in enumerate(zip(ims, files)):
        x, y = (k % cols) * w, (k // cols) * (h + 12)
        sheet.paste(im.resize((w, h)), (x, y + 12))
        d.text((x + 2, y), f.rsplit('/', 1)[-1][:40], fill=(255, 255, 0))
    sheet.save(out)

if __name__ == '__main__':
    main(sys.argv[1:])
