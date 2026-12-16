#!/usr/bin/env python3
"""Contrast and color-blind check for a Zebra 3 theme script.

Usage:  python3 zt_check.py "path/to/Themes/My Theme/Scripts/Zebra3.txt"
        python3 zt_check.py Zebra3.txt --csv report.csv

Reads the COLOUR lines only. Never writes to the theme.
Exit code 0 = everything passes, 1 = something failed, 2 = a color it needs is missing.
"""
import csv, math, os, re, sys

COLOUR_RE = re.compile(r"^COLOUR name='([^']*)' rgba='([^']*)'", re.M)

def load(path):
    text = open(path, encoding="utf-8", errors="surrogateescape").read()
    # Zebra drops leading zeros: 'ff' is 000000ff (black), '35' is 00000035.
    return {n: v.lower().rjust(8, "0") for n, v in COLOUR_RE.findall(text)}

def rgba(h):
    return [int(h[i:i + 2], 16) for i in (0, 2, 4, 6)]

def over(fg, bg_rgb):
    """Composite an rrggbbaa color over an opaque rgb background."""
    r, g, b, a = rgba(fg)
    a /= 255
    return [c * a + bg_rgb[i] * (1 - a) for i, c in enumerate((r, g, b))]

def lin(c):
    c /= 255
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

def lum(rgb):
    r, g, b = (lin(x) for x in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b

def wcag(a, b):
    hi, lo = sorted((lum(a), lum(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)

# Machado et al. 2009, full severity, applied in linear RGB
CVD = {
    "protan": [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
    "deutan": [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
    "tritan": [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
}

def unlin(v):
    v = min(1, max(0, v))
    return 255 * (v * 12.92 if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055)

def simulate(rgb, mode):
    l = [lin(x) for x in rgb]
    m = CVD[mode]
    return [unlin(sum(m[i][j] * l[j] for j in range(3))) for i in range(3)]

def lab(rgb):
    r, g, b = (lin(x) for x in rgb)
    x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047
    y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
    f = lambda t: t ** (1 / 3) if t > 0.008856 else 7.787 * t + 16 / 116
    return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))]

def de2000(c1, c2):
    L1, a1, b1 = lab(c1); L2, a2, b2 = lab(c2)
    C1, C2 = math.hypot(a1, b1), math.hypot(a2, b2)
    Cb = (C1 + C2) / 2
    G = 0.5 * (1 - math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)))
    a1p, a2p = (1 + G) * a1, (1 + G) * a2
    C1p, C2p = math.hypot(a1p, b1), math.hypot(a2p, b2)
    h1 = math.degrees(math.atan2(b1, a1p)) % 360
    h2 = math.degrees(math.atan2(b2, a2p)) % 360
    dL, dC = L2 - L1, C2p - C1p
    if C1p * C2p == 0:
        dh = 0
    elif abs(h2 - h1) <= 180:
        dh = h2 - h1
    else:
        dh = h2 - h1 - 360 if h2 > h1 else h2 - h1 + 360
    dH = 2 * math.sqrt(C1p * C2p) * math.sin(math.radians(dh / 2))
    Lb, Cbp = (L1 + L2) / 2, (C1p + C2p) / 2
    if C1p * C2p == 0:
        hb = h1 + h2
    elif abs(h1 - h2) <= 180:
        hb = (h1 + h2) / 2
    else:
        hb = (h1 + h2 + 360) / 2 if h1 + h2 < 360 else (h1 + h2 - 360) / 2
    T = (1 - 0.17 * math.cos(math.radians(hb - 30)) + 0.24 * math.cos(math.radians(2 * hb))
         + 0.32 * math.cos(math.radians(3 * hb + 6)) - 0.2 * math.cos(math.radians(4 * hb - 63)))
    SL = 1 + 0.015 * (Lb - 50) ** 2 / math.sqrt(20 + (Lb - 50) ** 2)
    SC, SH = 1 + 0.045 * Cbp, 1 + 0.015 * Cbp * T
    RT = -2 * math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7)) * math.sin(math.radians(60 * math.exp(-((hb - 275) / 25) ** 2)))
    return math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH))

def pick(c, *names):
    for n in names:
        if n in c:
            return n
    raise KeyError(" or ".join(names))

def contrast_checks(c):
    black = [0, 0, 0]
    panel = over(c[pick(c, "Module Panel")], black)
    bottom = over(c[pick(c, "Bottom Panel")], black)
    display = over(c[pick(c, "Module Display BG")], panel)
    # Stock scripts draw the editors on Bottom Dark Panel with Grp-Osc-100 curves and Spline-MinGrid.
    # The Editor * names are only in themes that add their own editor colors (such as Vol 1).
    well_n = pick(c, "Editor Well", "Bottom Dark Panel")
    well = over(c[well_n], black)
    line_n = pick(c, "Editor Line", "Grp-Osc-100")
    grid_n = pick(c, "Editor Grid", "Spline-MinGrid")
    grid = over(c[grid_n], well)
    rows = []

    def add(check, kind, fg_n, fg, bg_n, bg, need):
        r = wcag(fg, bg)
        rows.append(dict(check=check, kind=kind, fg=fg_n, bg=bg_n, ratio=round(r, 2), need=need, ok=r >= need))

    add("value text on module panel", "text", "Module-Max White", over(c["Module-Max White"], panel), "Module Panel", panel, 4.5)
    add("label text on module panel", "text", "Module-Label White", over(c["Module-Label White"], panel), "Module Panel", panel, 4.5)
    add("label text on bottom panel", "text", "Module-Label White", over(c["Module-Label White"], bottom), "Bottom Panel", bottom, 4.5)
    add("value text on display", "text", "Module-Max White", over(c["Module-Max White"], display), "Module Display BG", display, 4.5)
    for n in ("Grp-Osc-100", "Grp-Filters-100", "Grp-Mixer"):
        add(f"header {n}", "large text", n, over(c[n], panel), "Module Panel", panel, 3)
    add("knob track", "ui", "Knob-Mid", over(c["Knob-Mid"], panel), "Module Panel", panel, 3)
    for n in ("ModColour_LFO", "ModColour_Envelope", "ModColour_MSEG", "ModColour_Mapper", "ModColour_ModMath"):
        add(f"mod chip {n}", "ui", n, over(c[n], bottom), "Bottom Panel", bottom, 3)
    line = over(c[line_n], well)
    add("editor curve on well", "ui", line_n, line, well_n, well, 3)
    add("editor curve on grid", "ui", line_n, line, grid_n, grid, 3)
    add("grid on well", "ui", grid_n, grid, well_n, well, 3)
    add("osc trace on well", "ui", "Grp-Osc-25", over(c["Grp-Osc-25"], well), well_n, well, 3)
    add("MSEG trace on well", "ui", "ModColour_MS25", over(c["ModColour_MS25"], well), well_n, well, 3)
    return rows

MODS = [("LFO", "ModColour_LFO"), ("Env", "ModColour_Envelope"), ("MSEG", "ModColour_MSEG"),
        ("Mapper", "ModColour_Mapper"), ("ModMath", "ModColour_ModMath")]

def cvd_pairs(c):
    cols = {k: rgba(c[n])[:3] for k, n in MODS}
    out = []
    keys = list(cols)
    for mode in ("normal", "protan", "deutan", "tritan"):
        for i in range(len(keys)):
            for j in range(i + 1, len(keys)):
                if keys[i] == "LFO" and keys[j] == "Mapper":
                    continue
                a, b = cols[keys[i]], cols[keys[j]]
                if mode != "normal":
                    a, b = simulate(a, mode), simulate(b, mode)
                out.append(dict(mode=mode, pair=f"{keys[i]}/{keys[j]}", de=round(de2000(a, b), 1)))
    return out

def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    if not os.path.isfile(argv[1]):
        print(f"No file at {argv[1]!r}. Point this at Themes/<Name>/Scripts/Zebra3.txt.")
        return 2
    c = load(argv[1])
    try:
        rows = contrast_checks(c)
        pairs = cvd_pairs(c)
    except KeyError as e:
        print(f"Missing color {e}. Is this a Zebra 3 theme script?")
        return 2
    passed = sum(r["ok"] for r in rows)
    print(f"Contrast: {passed}/{len(rows)} pass  (text 4.5:1, headers and UI 3:1)")
    for r in rows:
        flag = "ok  " if r["ok"] else "FAIL"
        print(f"  {flag} {r['ratio']:>5.2f}:1 need {r['need']}  {r['check']}  [{r['fg']} on {r['bg']}]")
    low = [p for p in pairs if p["de"] < 10]
    print("\nModulator colors, smallest CIEDE2000 difference (need 10+):")
    for mode in ("normal", "protan", "deutan", "tritan"):
        m = min((p for p in pairs if p["mode"] == mode), key=lambda p: p["de"])
        print(f"  {mode:<7} {m['de']:>5.1f}  ({m['pair']})")
    if low:
        print("\nPairs under 10:")
        for p in low:
            print(f"  {p['mode']:<7} {p['pair']:<16} {p['de']}")
    if "--csv" in argv:
        path = argv[argv.index("--csv") + 1]
        with open(path, "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["type", "check", "foreground", "background", "value", "needed", "result"])
            for r in rows:
                w.writerow(["contrast", r["check"], r["fg"], r["bg"], r["ratio"], r["need"], "pass" if r["ok"] else "fail"])
            for p in pairs:
                w.writerow(["color-vision", f"{p['mode']} {p['pair']}", "", "", p["de"], 10, "pass" if p["de"] >= 10 else "fail"])
        print(f"\nWrote {path}")
    return 0 if passed == len(rows) and not low else 1

if __name__ == "__main__":
    sys.exit(main(sys.argv))
