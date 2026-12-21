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
    badge: 'Zebra 3 · Hive 2 · Tonverk',
    kind: 'spline',
    isNew: true,
    publicHome: true,
    description: '1-click MSEG curves for Zebra 3, Zebra 3 wavetable exports to Hive 2 .uhm / 64-frame Tonverk .wav, and .uhm-to-spline keyframes.',
  },
  {
    slug: 'uhm-generator',
    href: '/tools/uhm-generator/',
    title: 'Hive 2 wavetable generator',
    badge: 'Hive 2',
    kind: 'wavetable',
    publicHome: true,
    description: 'Design a wavetable for u-he Hive 2 in the browser, play it live, and download the .uhm script Hive reads.',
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
