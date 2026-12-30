/** Which scenes get a card in the scene browser. Delete a scene's line here to give it a normal card again. */

/** The scene a first visit starts with. */
export const openingSceneId = 'droplets';

/** The best scenes, which the scene browser shows first, in this order. They keep their place on their own shelf. */
export const featuredSceneIds: readonly string[] = [
  'building-fall',
  'tornado',
  'city-collapse',
  'steam-train',
  'petrol-engine',
  'thunder-valley',
  'city-big',
  'grid-gas-blast-wave',
  'grid-gas-district',
  'fridge-cycle',
  'house-two-machines',
  'stirling-engine',
  'fusion-reactor',
  'piston-boiling',
  'wine-glass',
  'sand-chains',
  'avalanche',
  'load-the-ship',
  'radar-harbour',
  'weather-storm',
  'glass-tension',
  'force-lab',
  'save-the-tower',
  'splash-dam-break',
  'light-prism',
  'orbital-beat',
  'city-ground',
  'grid-elastic-earthquake',
  'quake-fault',
  'tree-storm',
  'two-strings',
  'grid-fluid-campfire',
  'grid-lbm-car',
  'grid-gas-sonic-boom',
  'magnet-table',
  'liquids-lava-lamp',
  'grid-heat-sink-fins',
  'water-beach',
  'grid-growth-lightning',
  'chain-reaction',
  'cloud-chamber',
  'gravity-two-galaxies',
  'grid-fluid-room',
  'house-airing',
  'bridge-trucks',
  'grid-crystal-freeze',
];

/** Scenes on the Bad shelf. */
export const badSceneIds: readonly string[] = [
  'kaleido-droplets',
  'nucleus',
  'cluster',
  'noisy-waves',
  'holes',
  'random',
  'vortex',
  'walls',
  'nebula',
  'flow-garden',
  'field-vortex',
  'optical-vortices',
  'wave-pulses',
  'shape-union',
  'shape-depth',
  'shape-lens-crescent',
  'grid-heat-insulator',
  'grid-heat-contact',
  'shape-jelly',
  'shape-liquid-drops',
  'grid-zone-plate',
  'grid-directional-coupler',
  'grid-thin-film-bare',
  'grid-thin-film-coated',
  'quantum-trap',
  'grid-poisson-cut-plate',
  'grid-poisson-seepage',
  'grid-elastic-conversion',
  'grid-oil-and-water',
];

/** Scenes sharing one card, with their button labels. The first scene has the card; the rest are its variants. */
export const sceneVersionGroups: readonly Readonly<Record<string, string>>[] = [
  {
    noise: 'Unsigned',
    'signed-noise': 'Signed',
  },
  {
    terrain: 'Landscape',
    'signed-terrain': 'Flood the pass',
  },
  {
    'crossing-waves': 'Two plane waves',
    waves: 'Plane and radial',
  },
  {
    'charge-dance': 'Six charges',
    dipole: 'Dipole',
    'moving-dipole': 'Moving dipole',
    quadrupole: 'Quadrupole',
  },
  {
    'gravity-sandbox': 'Sandbox',
    'falling-wells': 'Falling wells',
    'gravity-binary-stars': 'Binary stars',
  },
  {
    cyclotron: 'Cyclotron',
    'exb-drift': 'E × B drift',
  },
  {
    'grid-lbm-karman': 'Kármán street',
    'grid-fluid-cylinder': 'Simulated flow',
    'flow-cylinder': 'Potential flow',
  },
  {
    'orbital-beat': '2p + 3d + 4f',
    'orbital-superposition': '1s + 2p',
    'orbital-signed': 'Turning 3d',
    'orbital-4d': '4d',
    'orbital-4s': '4s',
  },
  {
    'orbital-bonding': 'Bonding orbital',
    'orbital-antibonding': 'Antibonding orbital',
  },
  {
    'wifi-dead-spots': 'Two routers',
    'wifi-router': 'One router',
  },
  {
    'grid-double-slit': 'Slits in a wall',
    'wave-two-slits': 'Ideal slits',
    'ripple-interference': 'Three ripples',
  },
  {
    'grid-slit-row': 'One to many slits',
    'wave-grating': 'Ideal grating',
  },
  {
    'grid-prism-gap-narrow': 'Narrow gap',
    'grid-prism-gap-wide': 'Wide gap',
  },
  {
    'grid-sound-two-speakers': 'Two speakers',
    'grid-sound-open-air': 'One speaker',
  },
  {
    'grid-optical-ring-drop': 'Drop',
    'grid-optical-ring-through': 'Through',
  },
  {
    'grid-photonic-crystal-bend': 'Bend',
    'grid-photonic-crystal-pass': 'Pass',
    'grid-photonic-crystal-stop': 'Stop',
  },
  {
    'grid-optical-half-adder': 'Half-adder',
    'grid-optical-two-bit-adder': 'Two-bit adder',
  },
  {
    'grid-lensing': 'Plane wave',
    'grid-lensing-point': 'Point source',
    'grid-lensing-binary': 'Orbiting pair',
  },
  {
    'grid-mach-zehnder': 'Phase plate',
    'grid-mach-zehnder-phase-switch': 'Phase switch',
  },
  {
    'quantum-hits': 'One by one',
    'quantum-double-slit': 'Wave packet',
    'quantum-flux-slit': 'Magnetic flux',
  },
  {
    'spin-curie': 'Curie point',
    'spin-hysteresis': 'Hysteresis',
  },
  {
    'grid-poisson-faraday-cage': 'Faraday cage',
    'grid-poisson-capacitor': 'Capacitor',
  },
  {
    'caustics-pool': 'Pool',
    'caustics-lens': 'Focusing bump',
  },
];

export const isBadScene = (id: string) => badSceneIds.includes(id);

/** The versions sharing this scene's card, main scene first; empty when the scene stands alone. */
export function sceneVersions(id: string) {
  const versions = Object.entries(sceneVersionGroups.find((group) => id in group) ?? {}).map(
    ([value, label]) => ({ value, label }),
  );
  return versions.length > 1 ? versions : [];
}

/** The scene whose card stands for this one. */
export const mainSceneId = (id: string) => sceneVersions(id)[0]?.value ?? id;

/**
 * Scene seconds before a scene has much to show, while its waves cross to where it happens or its stars draw their first
 * round; it runs through them faster.
 */
export const sceneLeads: ReadonlyMap<string, number> = new Map([
  ['grid-glass-lens', 2.4],
  ['grid-paint-wall', 2.4],
  ['grid-double-slit', 2.4],
  ['grid-slit-row', 4],
  ['grid-fibre', 5],
  ['grid-lensing', 2.4],
  ['grid-lensing-point', 2.4],
  ['grid-lensing-binary', 2.4],
  ['grid-sound-open-air', 2],
  ['grid-sound-two-speakers', 4],
  ['gravity-binary-stars', 4],
  ['gravity-figure-eight', 5],
  ['wifi-dead-spots', 3],
  ['wifi-router', 3],
  ['wave-two-slits', 3],
  ['wave-grating', 4],
  ['wave-beam-steering', 3],
  ['grid-optical-ring-drop', 30],
  ['grid-optical-ring-through', 30],
  ['grid-optical-half-adder', 5],
  ['grid-directional-coupler', 5],
  ['grid-mach-zehnder', 6],
  ['grid-mach-zehnder-phase-switch', 6],
]);
