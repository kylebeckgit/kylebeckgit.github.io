export const labsHeading = 'Sound Laboratory';
export const labsLede = 'Things I build for fun that may break or behave oddly. Use for your enjoyment, but at your own risk!';
export const labsHomeNote = 'Things I build for fun that may break or behave oddly.';

export const labs = [
  {
    slug: 'style-room',
    href: '/labs/style-room/',
    external: false,
    title: 'Style room',
    platform: 'Audio stream',
    status: 'Work in progress',
    tags: ['6 morphable styles', 'AI companion stem'],
    cta: 'Open Style room',
    description: 'An endless Web Audio stream trained on my YouTube jams — morph smoothly across 6 styles, or generate an AI companion stem as a member.',
    homeDescription: 'An endless Web Audio stream trained on my YouTube jams, with 6 morphable styles and an AI companion stem studio.',
    kind: 'style-room',
  },
  {
    slug: 'unusual-instruments',
    href: 'https://kyle-instruments.kbsound.workers.dev/',
    external: true,
    title: 'Unusual instruments',
    platform: 'Browser synths',
    status: '17 instruments',
    tags: ['Web Audio', 'MIDI'],
    cta: 'Explore the instruments',
    description: '15 standalone Web Audio instruments built from physics, geometry, and odd tunings, plus 2 live Wasatch weather pages. Playable offline with MIDI support.',
    homeDescription: '15 standalone Web Audio instruments built from physics, geometry, and odd tunings, plus 2 live Wasatch weather pages.',
    kind: 'instruments',
  },
];

export const featuredInstruments = [
  {
    slug: 'gravity-arp',
    title: 'Gravity Arp',
    category: 'Physics',
    href: 'https://kyle-instruments.kbsound.workers.dev/gravity-arp.html',
    accent: '#e07a3f',
    description: 'Tempo-synced balls fall onto draggable bars whose lengths set scale-quantized pitches, turning physics into arpeggios.',
  },
  {
    slug: 'wasatch-scene',
    title: 'Wasatch Scene',
    category: 'Live weather',
    href: 'https://kyle-instruments.kbsound.workers.dev/wasatch-scene.html',
    accent: '#5ca4d4',
    description: 'An animated view of the Cottonwood ridges driven by live National Weather Service data, with music that follows snow, cloud, wind, sun, and moon.',
  },
  {
    slug: 'catenary-harp',
    title: 'Catenary Harp',
    category: 'Geometry',
    href: 'https://kyle-instruments.kbsound.workers.dev/catenary-harp.html',
    accent: '#c9a24b',
    description: 'Cables hang between two posts as catenaries; pitch comes from sag and span as you drag posts and midpoints.',
  },
  {
    slug: 'voronoi-vessels',
    title: 'Voronoi Vessels',
    category: 'Resonators',
    href: 'https://kyle-instruments.kbsound.workers.dev/voronoi-vessels.html',
    accent: '#78b88a',
    description: 'Coupled resonators shaped by a Voronoi diagram — cell area sets pitch, and a strike leaks energy across shared edges.',
  },
  {
    slug: 'thermal-keys',
    title: 'Thermal Keys',
    category: 'Physical model',
    href: 'https://kyle-instruments.kbsound.workers.dev/thermal-keys.html',
    accent: '#d9534f',
    description: 'A keyboard with thermal mass: playing injects heat that conducts to neighbors, flattening pitch and stretching partials as keys cool.',
  },
  {
    slug: 'fracture-tuning',
    title: 'Fracture Tuning',
    category: 'Microtonal · MPE',
    href: 'https://kyle-instruments.kbsound.workers.dev/fracture-tuning.html',
    accent: '#a47cd9',
    description: 'Additive polysynth that morphs every held note between 5-limit just intonation and a stretched, sour tuning, with MIDI and MPE input.',
  },
];
