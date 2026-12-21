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
    title: 'Zebra 3 Spline Studio',
    badge: 'Zebra 3',
    kind: 'spline',
    isNew: true,
    publicHome: true,
    description: '1-click Euclidean, bouncing ball, polyrhythm, sidechain pump, and audio-traced MSEG curves you can paste straight into Zebra 3.',
  },
  {
    slug: 'wavetable-bridge',
    href: '/tools/wavetable-bridge/',
    title: 'Wavetable Bridge',
    badge: 'Tonverk · Bitwig · Hive 2 · Zebra 3',
    kind: 'wavetable',
    isNew: true,
    publicHome: true,
    description: 'Drop any wavetable, scrub it live in 3D, clean up phase or loops, and export native Tonverk .wav, Bitwig .wt, Hive 2 .uhm, and Zebra 3 OSC splines.',
  },
  {
    slug: 'uhm-generator',
    href: '/tools/uhm-generator/',
    title: 'Wavetable generator',
    badge: 'Hive 2 · Tonverk · Bitwig',
    kind: 'wavetable',
    publicHome: true,
    description: 'Design wavetables with 6 synthesis modes, a 32-partial harmonic painter, AI or audio resynthesis, and animated modifiers — play live and export .uhm, Tonverk .wav, and Bitwig .wt.',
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
