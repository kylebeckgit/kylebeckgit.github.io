# Google Flow Music Studio Playbook (`kyle-beck.com`)

This playbook covers the **zero-runtime-API-cost** studio workflows you can run in Google Flow Music (`flowmusic.app`) to level up `kyle-beck.com`'s free starter audio, pack demos, Veo visualizers, and community discovery.

---

## 1. Replace the 7 Free "Flow Source Pool" Starters with Real Lyria 4 Renders

Currently [`src/tools/audio-source/pool.js`](../src/tools/audio-source/pool.js) synthesizes deterministic Web Audio fallbacks when `url` is unset. To upgrade visitors to genuine 48 kHz Flow Music audio at **\$0 per-visitor API cost**:

1. Generate each texture in Flow Music Studio using the prompts below.
2. Export **48 kHz WAV**, trim to 5–12 seconds, and save under `public/audio/flow-pool/<id>.wav`.
3. Add `url: '/audio/flow-pool/<id>.wav'` to the corresponding entry in `FLOW_SOURCE_POOL` inside `src/tools/audio-source/pool.js`.

| Pool ID | Target Tool(s) | Filename | Copy-Paste Flow Music Prompt |
|---|---|---|---|
| `bowed-glass-choir` | Wavetable Generator, Bridge | `bowed-glass-choir.wav` | `Solo sustained C3 bowed glass harmonica morphing smoothly into crystalline choir overtones over 8 seconds, steady pitch, dry studio capture, no drums, no chords` |
| `throat-formant-glide` | Wavetable Generator, Bridge | `throat-formant-glide.wav` | `Solo sustained A2 vocal formant drone gliding slowly through vowels oo, oh, ah, eh, ee with steady pitch, intimate close-mic studio capture, no beat` |
| `temple-bronze-bell` | Modal Resonator Suite | `temple-bronze-bell.wav` | `Solo struck bronze temple bell and resonant singing bowl with crisp felt mallet attack and shimmering inharmonic overtone decay, dry close-mic studio capture` |
| `swung-woodblock-groove` | Spline & Curve Studio | `swung-woodblock-groove.wav` | `Dry 120 BPM syncopated woodblock, rimshot, and ghost-accent studio percussion groove with sharp transients and clean silent valleys between hits, zero reverb` |
| `ceramic-metal-kit` | Tonverk Sample Forge (Chain) | `ceramic-metal-kit.wav` | `16 sparse individual dry close-mic hits of ceramic bowls, wooden clacks, muted frame drum thumps, and brushed metal strikes with clean 300ms silence between each hit` |
| `prepared-piano-harp` | Tonverk Sample Forge (Multisample) | `prepared-piano-harp.wav` | `Solo prepared piano playing 6 slow sustained single notes stepping upward C2, G2, C3, E3, G3, C4, holding each note cleanly for 2 seconds with brief silence between notes` |
| `cathedral-ice-ir` | Tonverk Sample Forge (IR) | `cathedral-ice-ir.wav` | `Single crisp dry impulse clap immediately decaying into a cavernous crystalline ice cathedral reverb tail with shimmering high harmonics, decaying cleanly to silence` |

---

## 2. "Solo vs. In a Mix" Backing Stems for Pack & Tonverk Demos

[`src/components/DemoList.astro`](../src/components/DemoList.astro) now supports synchronized **Solo / In a Mix** toggling whenever a demo entry in `src/data/packs.json` includes `mixFile`:

```json
{
  "name": "Chordspeak — Question & Answer",
  "desc": "Wavefinder sweep on Tonverk",
  "file": "audio/demos/chordspeak-qa-solo.mp3",
  "mixFile": "audio/demos/chordspeak-qa-backing.mp3"
}
```

### Workflow in Flow Music Studio
1. Record a clean 8–16 bar dry riff using your real **Chordspeak** or **Tonverk** instrument (`*-solo.mp3`).
2. Upload that riff into Flow Music as an **Audio Reference**.
3. Prompt: *"Build a warm, restrained dub-techno / ambient rhythmic backing arrangement locked to this riff's exact timing and harmony."*
4. Use Flow Music's **Stem Isolation** to mute/remove the lead and export only the backing stems (`*-backing.mp3`) at the exact same start time and length.
5. Drop both files into `public/audio/demos/` and set `file` + `mixFile` in `src/data/packs.json`. Visitors can now flip between **Solo** and **In a mix** mid-playback!

---

## 3. Veo-Synced Cover-Art Visualizers (`heroVideo`)

[`src/pages/packs/[slug].astro`](../src/pages/packs/[slug].astro) now supports an optional `heroVideo` field in `src/data/packs.json` (renders a muted, looping video using the pack's `cover` image as `poster`):

```json
"heroVideo": "/packs/chordspeak-tonverk/hero-loop.mp4"
```

### Suggested Flow Music + Veo Prompts
- **Chordspeak for Tonverk**: Attach `public/packs/chordspeak-tonverk/cover.webp` + a 10s Chordspeak demo → *"Slow, hypnotic waterfall shimmer and subtle light refractions pulsing gently with the vocal chord swells, locked camera, seamless ambient loop, minimalist analog print aesthetic."*
- **Tau Ceti for Tonverk**: Attach the Tau Ceti cover + a 10s Tau Ceti demo → *"Slow orbital starfield drift and subtle warm radar ring pulses synchronized to the synth modulation, minimalist dark sci-fi print aesthetic, seamless loop."*

---

## 4. Flow Music "Vibe-Code Space" Lead Magnet Starter

Paste this prompt into **Google Flow Music → Vibe-Code Spaces** to publish a lightweight, shareable mini-app that drives curious musicians back to `kyle-beck.com`:

> **Space Prompt:**
> Build a minimal, tactile dark-cream & vermilion-accent interactive **"Chordspeak Vowel & Modal Pad"** mini-app:
> - An X/Y touch pad where X morphs a warm 4-voice chord synth through speech-like vowel formants (`oo → oh → ah → eh → ee`) using dual peaking biquad filters, and Y adjusts modal metallic overtone brightness.
> - 4 preset mood buttons (*Question*, *Statement*, *Whisper*, *Bronze Hull*) inspired by *Chordspeak for Elektron Tonverk*.
> - A clean footer link: **"Free Web Audio synth tools, wavetables & Tonverk packs → kyle-beck.com/tools/"**.
