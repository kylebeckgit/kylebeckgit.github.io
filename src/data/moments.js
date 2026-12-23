export const momentsWaitlistMailto =
  'mailto:kyle@kyle-beck.com?subject=Moments%20TestFlight%20waitlist&body=Hi%20Kyle%2C%0A%0AI%27d%20love%20to%20join%20the%20TestFlight%20beta%20for%20Moments%20when%20it%27s%20ready.%0A%0ADevices%20(iPhone%20%2F%20iPad%20%2F%20Apple%20Watch)%3A%20';

export const momentsMeta = {
  name: 'Moments',
  tagline: 'A retrospective pocket sampler and groove instrument for iPhone, iPad, and Apple Watch.',
  shortPitch:
    'Catch what just happened from your wrist or phone, auto-slice it on-device, explore your sounds on a 2D Sound Map, and turn field recordings into playable grooves.',
  status: 'In development · Coming soon',
  platforms: 'iPhone · iPad · Apple Watch',
  requirements: 'iOS 18 · iPadOS 18 · watchOS 11',
  audioFormat: '48 kHz, 16-bit PCM WAV',
  waitlistHref: momentsWaitlistMailto,
  waitlistLabel: 'Join TestFlight waitlist',
  contactEmail: 'kyle@kyle-beck.com',
};

export const sampleRoles = [
  { id: 'kick', label: 'Kick', light: '#C13816', dark: '#F07B59', note: 'Thumps, knocks, low impacts' },
  { id: 'snare', label: 'Snare', light: '#B87325', dark: '#E2A453', note: 'Claps, snaps, sharp transients' },
  { id: 'hat', label: 'Hat', light: '#3A6F78', dark: '#73B2BD', note: 'Keys, ticks, metallic clicks' },
  { id: 'perc', label: 'Perc', light: '#6E7838', dark: '#A8B568', note: 'Wood taps, rim hits, percussion' },
  { id: 'tonal', label: 'Tonal', light: '#6F4E7C', dark: '#B38FC2', note: 'Bells, voice, humming, chimes' },
  { id: 'texture', label: 'Texture', light: '#4E7358', dark: '#85B391', note: 'Rain, room air, ambient beds' },
];

export const grooveStyles = ['House', 'Broken', 'Halftime', 'Euclidean', 'Ambient'];

export const workflowSteps = [
  {
    number: '01',
    title: 'Catch what just happened',
    summary:
      'Arm a rolling 15s, 30s, or 60s pre-roll buffer when you want to listen. Tap Catch on your Apple Watch or iPhone to save the moment that just passed plus 3 seconds of post-roll as a clean 48 kHz WAV.',
  },
  {
    number: '02',
    title: 'Auto-slice and name like a field notebook',
    summary:
      'On-device DSP slices every catch into trimmed, normalized one-shots while Apple SoundAnalysis labels what it heard — naming moments like "Keys & Knocking" or "Rain" automatically with zero cloud upload.',
  },
  {
    number: '03',
    title: 'Explore on a 2D Sound Map',
    summary:
      'Every slice is analyzed for spectral brightness, attack, decay, and pitch, then placed into an interactive 2D similarity map color-coded by musical role. Tap to audition, scrub neighbors, or swap any drum for a nearby match.',
  },
  {
    number: '04',
    title: 'Jam and bounce straight to your rig',
    summary:
      'Paint patterns on a tactile 16-step ink-dot sequencer across five groove styles, dial in Density, Swing, and Color, then bounce 2-bar WAV loops or raw slices via AirDrop, Files, or your own iCloud Drive folder.',
  },
];

export const highlights = [
  {
    title: 'Watch Remote-Only & Fallback modes',
    body: 'Keep the Apple Watch mic off for near-zero battery drain while triggering your armed iPhone over WatchConnectivity — or arm the Watch buffer too for automatic fallback when your phone is out of reach.',
  },
  {
    title: 'iPad Studio Desk layout',
    body: 'On iPad, Moments opens into a two-pane studio desk: waveform, 16-step sequencer, and front-panel dials on the left, live 2D Sound Map and field-notebook index on the right.',
  },
  {
    title: 'Built for hardware samplers & DAWs',
    body: 'Every catch, slice, and 2-bar groove bounce is standard 48 kHz 16-bit PCM WAV — ready to drop straight into Elektron Tonverk, Digitakt, Bitwig Studio, Ableton Live, or any sampler.',
  },
  {
    title: '100% on-device, zero lock-in',
    body: 'All slicing, timbre analysis, and sound classification run locally on your device. Optional iCloud Drive folder sync mirrors your catches, slices, and bounces to a normal folder you own.',
  },
];

export const specs = [
  ['Platforms', 'iPhone (iOS 18+), iPad (iPadOS 18+), Apple Watch (watchOS 11+)'],
  ['Pre-roll buffer', 'Explicitly armed 15s, 30s, or 60s rolling buffer + 3s post-roll'],
  ['Audio format', '48 kHz mono 16-bit PCM WAV (Default or Measurement mic mode)'],
  ['On-device analysis', 'Accelerate / vDSP onset slicing, acoustic timbre features, Apple SoundAnalysis naming'],
  ['Sound Map', '2D similarity projection across 6 roles: Kick, Snare, Hat, Perc, Tonal, Texture'],
  ['Groove engine', '16-step multi-lane sequencer, 5 styles (House, Broken, Halftime, Euclidean, Ambient), scale-quantized tonal chops'],
  ['Export & sync', '2-bar WAV loop bounce, individual slices, AirDrop, Files, optional iCloud Drive folder mirror'],
  ['Status', 'In active development — TestFlight beta opening soon'],
];

export const faqs = [
  {
    q: 'Is Moments always recording in the background?',
    a: 'No. Capture is always explicitly armed by you, with a clear live listening state on screen. When you disarm, the rolling buffer stops immediately and nothing is kept unless you tap Catch.',
  },
  {
    q: 'Do I need an Apple Watch to use Moments?',
    a: 'No. Moments works standalone on iPhone and iPad, including importing existing audio files from Files or Voice Memos. Apple Watch is an optional wrist remote (and fallback recorder) for catching sounds without pulling out your phone.',
  },
  {
    q: 'Does it require a subscription or cloud account?',
    a: 'All audio processing, slicing, and neural labeling run completely on-device with no account required. Sync uses a regular iCloud Drive folder you choose in the Files picker, so your WAVs stay yours.',
  },
  {
    q: 'When will the beta be available?',
    a: 'Moments is currently being tested on real hardware (iPhone, iPad, and Apple Watch). Email kyle@kyle-beck.com via the TestFlight waitlist button to get an invite when the first public TestFlight opens.',
  },
];

export const momentsJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'Moments',
  operatingSystem: 'iOS 18, iPadOS 18, watchOS 11',
  applicationCategory: 'MusicApplication',
  description: momentsMeta.shortPitch,
  url: 'https://kyle-beck.com/moments/',
  author: {
    '@type': 'Person',
    name: 'Kyle Beck',
    url: 'https://kyle-beck.com',
  },
};
