#!/usr/bin/env python3
"""Apply a palette file to a Zebra 3 theme script, changing color values only.

Usage:  python3 zt_apply.py palette.json "Themes/My Theme/Scripts/Zebra3.txt"            (dry run)
        python3 zt_apply.py palette.json "Themes/My Theme/Scripts/Zebra3.txt" --write    (writes)

Palette file: see starter-palette.json. Rules:
  - "colors": {"Exact Color Name": "rrggbb" or "rrggbbaa"}
      6 digits keeps the alpha already in the file, 8 digits replaces it.
  - "mod_families": {"LFO"|"Env"|"MSEG"|"Mapper"|"ModMath": "rrggbb"}
      sets the hue of the whole family (main color plus its 75/50/25 tiers) and keeps each tier's alpha.
Safety: unknown color names stop the run, only the rgba='...' part of existing COLOUR lines changes,
every other line is checked to be byte-identical, and a timestamped backup is written next to the file.
"""
import json, re, shutil, sys, time

FAMILIES = {
    "LFO": ["ModColour_LFO"],
    "Env": ["ModColour_Envelope", "ModColour_Env75", "ModColour_Env50", "ModColour_Env25"],
    "MSEG": ["ModColour_MSEG", "ModColour_MS75", "ModColour_MS50", "ModColour_MS25", "ModColour_MS10", "Knob-MSEG-CM"],
    "Mapper": ["ModColour_Mapper", "ModColour_Map75", "ModColour_Map50", "ModColour_Map25"],
    "ModMath": ["ModColour_ModMath", "ModColour_Ma75", "ModColour_Ma50", "ModColour_Ma25"],
}
LINE_RE = re.compile(r"^(COLOUR name='([^']*)' rgba=')([^']*)(')", re.M)
HEX_RE = re.compile(r"^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$")

def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 2
    pal = json.load(open(argv[1], encoding="utf-8"))
    path, write = argv[2], "--write" in argv
    raw = open(path, "rb").read()
    text = raw.decode("utf-8", errors="surrogateescape")
    current = {m.group(2): m.group(3).lower().rjust(8, "0") for m in LINE_RE.finditer(text)}

    wanted = {}
    for fam, hexv in (pal.get("mod_families") or {}).items():
        if fam.startswith("_"):
            continue
        if fam not in FAMILIES:
            print(f"Unknown modulator family '{fam}'. Use one of {list(FAMILIES)}.")
            return 2
        for n in FAMILIES[fam]:
            if n in current:
                wanted[n] = hexv[:6]
    wanted.update({k: v for k, v in (pal.get("colors") or pal.get("colours") or {}).items() if not k.startswith("_")})

    bad = [n for n in wanted if n not in current]
    if bad:
        print("These names are not in the script (check spelling, spaces and capitals):")
        for n in bad:
            print("  ", repr(n))
        return 2
    for n, v in wanted.items():
        if not HEX_RE.match(v):
            print(f"Bad color for {n!r}: {v!r}. Use rrggbb or rrggbbaa.")
            return 2

    final = {}
    for n, v in wanted.items():
        v = v.lower()
        new = v if len(v) == 8 else v + current[n][6:]
        if new != current[n]:
            final[n] = new

    def swap(m):
        n = m.group(2)
        return m.group(1) + final[n] + m.group(4) if n in final else m.group(0)

    out = LINE_RE.sub(swap, text)
    # Everything except COLOUR values must be unchanged.
    strip = lambda s: LINE_RE.sub(lambda m: m.group(1) + m.group(4), s)
    if strip(out) != strip(text) or out.count("\n") != text.count("\n"):
        print("Safety check failed: something other than a color value would change. Nothing written.")
        return 3

    for n, v in final.items():
        print(f"  {n}: {current[n]} -> {v}")
    print(f"{len(final)} color(s) would change." if not write else f"{len(final)} color(s) changed.")
    if not write:
        print("Dry run. Add --write to save.")
        return 0
    if final:
        backup = f"{path}.bak-{time.strftime('%Y%m%d-%H%M%S')}"
        shutil.copy2(path, backup)
        open(path, "wb").write(out.encode("utf-8", errors="surrogateescape"))
        print(f"Backup: {backup}")
    print("Close the Zebra window and open it again to see the change.")
    return 0

if __name__ == "__main__":
    sys.exit(main(sys.argv))
