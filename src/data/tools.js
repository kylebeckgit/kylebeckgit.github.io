export const tools = [
  {
    slug: 'modal-resonator-suite',
    href: '/tools/modal-resonator-suite/',
    title: 'Modal Resonator Suite',
    badge: 'Zebra 3',
    kind: 'modal',
    publicHome: true,
    description: 'Shape modal resonator profiles for Zebra 3. Describe a body, edit partials, or analyze a recording.',
  },
  {
    slug: 'zebra-spline-studio',
    href: '/tools/zebra-spline-studio/',
    title: 'Spline & Curve Studio',
    badge: 'Zebra 3 · Bitwig',
    kind: 'spline',
    publicHome: true,
    description: 'Trace audio into Zebra 3 MSEGs and Bitwig .bwcurve files, or build bouncing-ball, Euclidean, and step curves.',
  },
  {
    slug: 'wavetable-bridge',
    href: '/tools/wavetable-bridge/',
    title: 'Wavetable Bridge',
    badge: 'Tonverk · Bitwig · Hive 2 · Zebra 3',
    kind: 'bridge',
    isNew: true,
    publicHome: true,
    description: 'Drop a wavetable, preview it, clean up phase or loops, and export Tonverk, Bitwig, Hive 2, and Zebra 3 files.',
  },
  {
    slug: 'wavetable-generator',
    href: '/tools/wavetable-generator/',
    title: 'Wavetable Generator',
    badge: 'Hive 2 · Tonverk · Bitwig',
    kind: 'wavetable',
    publicHome: true,
    description: 'Design wavetables with synthesis modes, a harmonic painter, or audio resynthesis. Play them, then export .uhm, Tonverk .wav, and Bitwig .wt.',
  },
  {
    slug: 'sample-forge',
    href: '/tools/sample-forge/',
    title: 'Tonverk Sample Forge',
    badge: 'Tonverk · Digitakt · M8 · SFZ',
    kind: 'forge',
    isNew: true,
    publicHome: true,
    description: 'Slice audio into 48 kHz sample chains, or extract Tonverk .elmulti multisample instruments.',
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
