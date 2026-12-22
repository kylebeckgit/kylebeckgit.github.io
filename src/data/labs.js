export const labsHeading = 'Sound Laboratory';
export const labsLede = 'Things I build for fun. They may break or behave oddly.';
export const labsHomeNote = 'Things I build for fun. They may break or behave oddly.';

export const labs = [
  {
    slug: 'style-room',
    href: '/labs/style-room/',
    external: false,
    title: 'Style room',
    platform: 'Audio stream',
    status: 'WIP',
    tags: ['6 morphable styles', 'AI companion stem'],
    cta: 'Open Style room',
    description: 'An endless browser stream trained on my YouTube jams. Morph across 6 styles, or make an AI companion stem as a member.',
    homeDescription: 'An endless browser stream from my YouTube jams, with 6 styles and an AI companion stem.',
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
    cta: 'Explore all 17 instruments',
    description: '17 browser instruments and live Wasatch weather scenes, built from physics, geometry, and odd tunings. They play offline and take MIDI.',
    homeDescription: '17 browser instruments and live Wasatch weather scenes, built from physics, geometry, and odd tunings.',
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
    description: 'Balls fall onto bars you drag. Bar length sets the pitch.',
  },
  {
    slug: 'wasatch-scene',
    title: 'Wasatch Scene',
    category: 'Live weather',
    href: 'https://kyle-instruments.kbsound.workers.dev/wasatch-scene.html',
    accent: '#5ca4d4',
    description: 'Cottonwood ridges drawn from live weather, with music that follows snow, cloud, wind, and sun.',
  },
  {
    slug: 'catenary-harp',
    title: 'Catenary Harp',
    category: 'Geometry',
    href: 'https://kyle-instruments.kbsound.workers.dev/catenary-harp.html',
    accent: '#c9a24b',
    description: 'Cables hang between two posts. Drag them to change the pitch.',
  },
  {
    slug: 'voronoi-vessels',
    title: 'Voronoi Vessels',
    category: 'Resonators',
    href: 'https://kyle-instruments.kbsound.workers.dev/voronoi-vessels.html',
    accent: '#78b88a',
    description: 'Resonators laid out as a Voronoi diagram. Cell size sets pitch, and a strike leaks into neighbors.',
  },
  {
    slug: 'thermal-keys',
    title: 'Thermal Keys',
    category: 'Physical model',
    href: 'https://kyle-instruments.kbsound.workers.dev/thermal-keys.html',
    accent: '#d9534f',
    description: 'A keyboard that heats up as you play. Neighboring keys warm too, and the pitch sags as they cool.',
  },
  {
    slug: 'fracture-tuning',
    title: 'Fracture Tuning',
    category: 'Microtonal · MPE',
    href: 'https://kyle-instruments.kbsound.workers.dev/fracture-tuning.html',
    accent: '#a47cd9',
    description: 'A polysynth that morphs held notes between just intonation and a stretched tuning. MIDI and MPE work.',
  },
];
