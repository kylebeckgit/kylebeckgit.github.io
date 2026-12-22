export const tools = [
  {
    slug: 'modal-resonator-suite',
    href: '/tools/modal-resonator-suite/',
    title: 'Modal Resonator Suite',
    badge: 'Zebra 3',
    kind: 'modal',
    publicHome: true,
    description: 'Build, visualize, and export modal resonator profiles for Zebra 3 — describe a body, shape partials, or analyze a recording.',
  },
  {
    slug: 'zebra-spline-studio',
    href: '/tools/zebra-spline-studio/',
    title: 'Spline & Curve Studio',
    badge: 'Zebra 3 · Bitwig',
    kind: 'spline',
    publicHome: true,
    description: 'Trace audio loops into Zebra 3 MSEGs and Bitwig .bwcurve files — or sculpt bouncing ball, Euclidean, polyrhythm, step sequencer, and multi-slot curve sets.',
  },
  {
    slug: 'wavetable-bridge',
    href: '/tools/wavetable-bridge/',
    title: 'Wavetable Bridge',
    badge: 'Tonverk · Bitwig · Hive 2 · Zebra 3',
    kind: 'bridge',
    isNew: true,
    publicHome: true,
    description: 'Drop any wavetable, scrub it live in 3D, clean up phase or loops, and export native Tonverk .wav, Bitwig .wt, Hive 2 .uhm, and Zebra 3 OSC splines.',
  },
  {
    slug: 'wavetable-generator',
    href: '/tools/wavetable-generator/',
    title: 'Wavetable Generator',
    badge: 'Hive 2 · Tonverk · Bitwig',
    kind: 'wavetable',
    publicHome: true,
    description: 'Design wavetables with 6 synthesis modes, a 32-partial harmonic painter, AI or audio resynthesis, and modifiers — play live and export .uhm, Tonverk .wav, Bitwig .wt, Serum, Vital, Pigments, and Eurorack.',
  },
  {
    slug: 'sample-forge',
    href: '/tools/sample-forge/',
    title: 'Tonverk Sample Forge',
    badge: 'Tonverk · Digitakt · M8 · SFZ',
    kind: 'forge',
    isNew: true,
    publicHome: true,
    description: 'Slice AI-generated or local audio into equal-grid 48 kHz sample chains, or extract pitch-detected Elektron Tonverk .elmulti multisample instruments.',
  },
  {
    slug: 'design-zebra-theme',
    href: '/design-zebra-theme/',
    title: 'Zebra theme designer',
    badge: 'Zebra 3',
    kind: 'theme',
    publicHome: false,
    description: 'Describe the colors you want and preview a custom dark theme for Zebra 3.',
  },
];

// Public /tools/* apps shown on the homepage (keeps noindex tools like
// /design-zebra-theme/ scoped to /tools/ per deploy workflow checks).
export const homeTools = tools.filter((t) => t.publicHome);
