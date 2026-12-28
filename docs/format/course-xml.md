# Shareable files: .ntmcourse.xml, .ntmset.xml and .ntmassets.xml

None of these file types ever holds game data. A course file can be shared on its own;
anyone opening it needs their own turfmast.zip to see game graphics.

## .ntmcourse.xml (src/core/xml/course-xml.ts)

- Root <course xmlns="https://turfmaker.invalid/ns/course/1" formatVersion="1">.
- <meta>: name, shortName (in-game), label (country-style, replaces "USA" etc.), author, licence,
  created/modified (ISO 8601), editorVersion, optional preferredSlot (0-3, a hint only), <description>.
- <artwork featuredHole cameraAngle>: <override picture=".." asset="user:.."/> per replaced picture.
  Generated artwork is NOT stored; it is rebuilt from the course and the user's ROM at export.
- <holes>: exactly 18 <hole number name par width height theme wind>, each with <notes>, <tee x y/>,
  <pins><pin x y/>…</pins>, <mounds><mound x y/>…</mounds>, <objects><object asset type? flags x y/>…</objects>,
  <terrain encoding="rle-hex"> — space-separated tokens "value" or "value*count" (hex), width*height
  game terrain word values, and optional <extra key value/> for forward compatibility.
- <assets>: <ref id sha256/> for user assets supplied separately, <embedded id sha256>…</embedded>
  holding an escaped <asset> element from the asset-pack schema.

Asset references: "game:<course>/<kind>/<n>" (resolved against the user's ROM catalogue),
"user:<id>", "pack:<packId>/<assetId>".

Parsing rules: DOCTYPE/ENTITY declarations are refused, 16 MiB size cap, every number range-checked,
terrain length must equal width*height, files from newer format versions are refused with a message.
The writer is deterministic: save -> load -> save gives identical text.

Songs: the optional attribute `song` on `<themes>` (whole course) and `<hole>` (one hole) names a music asset, for example `user:my-song`. Older versions of the
editor ignore it and play the original music. See [music.md](music.md).

Scorecard background: `scorecard` on `<themes>` is one of the four course names or `slot` (the export slot's own). Without it the export
chooses by itself. Older versions of the editor refuse a file with `slot`, but not one without the attribute.

## .ntmset.xml (src/core/xml/set-xml.ts)

One to four courses in one file.

- Root <courseSet xmlns="https://turfmaker.invalid/ns/courseset/1" formatVersion="1" name author licence>, <description>.
- <sharedAssets>: <embedded id sha256>…</embedded> for every asset that two or more courses embed with the same id and hash.
- <entry slot="0-3"> (USA, Germany, Japan, Australia; each at most once) holding one <course> element as above. There an
  <embedded id sha256 shared="true"/> stands for the entry in <sharedAssets>; a missing one is an error.

Same parsing rules, with a 64 MiB cap. A set is read completely or not at all, and the writer is deterministic too.
On opening, each course's preferredSlot is set to its entry's slot. Sets in courses/*/ are built into the page.

## .ntmassets.xml (src/core/xml/asset-xml.ts)

- Root <assetPack xmlns="https://turfmaker.invalid/ns/assets/1" formatVersion id name version author licence>,
  <description>, then <asset> elements.
- <asset id name author licence kind dither transparent?>: kind = object | terrain | backdrop | artwork | emblem;
  <behaviour kind="obstacle|decoration" gameType=".."/> or kind="surface" surface=".." or kind="picture";
  <anchor x y/>, optional <collision x y w h/>, one or more <frame duration>base64 PNG</frame>,
  optional <piece name frame/> for terrain edge/corner sets.
- Future project packs use the same format plus a signed manifest (see docs/PLAN.md, Phase 2d).
