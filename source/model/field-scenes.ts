import { withMotionRelease } from '../composition';
import type { CompositionMotion } from '../composition';
import {
  defaultMotionSettings,
  gravityConstant,
  orbitalPosition,
  type MotionSettings,
  type OrbitPath,
} from '../field';
import type { Blend } from '../fields/shape-field';
import {
  patchLook,
  remapLookFieldRefs,
  type Look,
  type LookPatch,
  type LookReference,
  type QuantityRef,
  warmBloom,
} from '../looks';
import { createScene } from '../scenes';
import { airScale } from './air';
import { avalancheSceneCatalogue, avalancheSceneParts, type AvalancheSceneId } from './avalanche-scene';
import { bridgeSceneCatalogue, bridgeSceneParts, type BridgeSceneId } from './bridge-scenes';
import { buildingSceneCatalogue, buildingSceneParts, type BuildingSceneId } from './building-scene';
import { citySceneCatalogue, citySceneParts, type CitySceneId } from './city-scenes';
import {
  cloudChamberSceneCatalogue,
  cloudChamberSceneParts,
  type CloudChamberSceneId,
} from './cloud-chamber-scene';
import { identityOrbitalOrientation, defaultOrbitalSlice } from './complex-field';
import type { Axes3, ComplexProducer, EmitterProducer, Vec3 } from './complex-field';
import { creatureCatalogue, creatureScene, type CreatureSceneId } from './creature-scenes';
import { createCrystalScene, crystalScenePresets, type CrystalSceneId } from './crystal-scenes';
import { directionalCouplerIds, directionalCouplerSceneId } from './directional-coupler';
import { districtScene, districtSceneId } from './district-scene';
import { dropSceneCatalogue, dropSceneParts, type DropSceneId } from './drop-scene';
import { defaultEmitterDetail, openSpaceSpeed } from './emitter';
import { faultSceneCatalogue, faultSceneParts, type FaultSceneId } from './fault-scene';
import {
  fieldDocumentVersion,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type GridFieldObject,
} from './field-document';
import { allocateFieldSubtreeIds } from './field-ids';
import {
  defaultMainWorkspace,
  defaultScalarPolicy,
  subjectPolicy,
  viewQuantities,
  withPolicy,
  withLoop,
  withZoom,
  type MainWorkspace,
  type ViewQuantities,
  type WorkspaceView,
} from './field-workspace';
import { fireMicrophone } from './fire-sound';
import { jupiter, kmPerSecond } from './flyby';
import { blastScene, blastSceneId } from './gas-blast-scene';
import { boomMach, boomScene, boomSceneId } from './gas-boom-scene';
import { bubbleDensity, bubbleScene, bubbleSceneId } from './gas-bubble-scene';
import { bulletScene, bulletSceneId, bulletTopMach } from './gas-bullet-scene';
import { tubeScene, tubeSceneId } from './gas-tube-scene';
import { glassSceneCatalogue, glassSceneParts, type GlassSceneId } from './glass-scene';
import {
  defaultGridDefinition,
  gridBandCells,
  gridLattice,
  isingCriticalTemperature,
  crowdEvent,
  particleEvent,
  quantumHbarOverMass,
  xyTransitionTemperature,
  type GridDefinition,
} from './grid-field';
import { growthScene, growthSceneCatalogue, type GrowthSceneId } from './growth-scenes';
import { harbourScene, harbourSceneCatalogue, type HarbourSceneId } from './harbour-scene';
import { heatPumpSceneCatalogue, heatPumpSceneParts, type HeatPumpSceneId } from './heat-pump-scene';
import { heatSceneCatalogue, heatScenes, type HeatSceneId } from './heat-scenes';
import { houseSceneCatalogue, houseSceneId } from './house-scene';
import { lagrangeLimit, lagrangeStarts, testBody } from './lagrange';
import { lightLook, lightSceneCatalogue, lightScenes, type LightSceneId } from './light-scenes';
import { liquidScene, liquidSceneCatalogue, type LiquidSceneId } from './liquid-scenes';
import {
  machZehnderCarrier,
  machZehnderLaunchProfile,
  machZehnderPhaseSwitchIds,
  machZehnderPhaseSwitchSceneId,
  machZehnderCenter,
  machZehnderPoint,
  machZehnderWavelength,
} from './mach-zehnder-phase-switch';
import { magnetSceneCatalogue, magnetTable, type MagnetSceneId } from './magnet-scenes';
import { microphoneAt } from './microphone';
import { motorSceneCatalogue, motorSceneParts, type MotorSceneId } from './motor-scene';
import { nuclearSceneCatalogue, nuclearSceneParts, type NuclearSceneId } from './nuclear-scenes';
import {
  opticalHalfAdderCalibration,
  opticalHalfAdderFixture,
  opticalHalfAdderGuideValues,
} from './optical-half-adder';
import {
  opticalRing,
  opticalRingCatalogue,
  opticalRingSceneIds,
  type OpticalRingSceneId,
} from './optical-ring-scene';
import {
  opticalTwoBitAdderAssemblyId,
  opticalTwoBitAdderFixture,
  opticalTwoBitAdderSceneId,
  opticalTwoBitStageAssembly,
  opticalTwoBitStages,
} from './optical-two-bit-adder';
import { coupledWaveguideGeometry, coupledWaveguideLaunchProfile } from './optical-waveguides';
import { createPaintedPattern, paintedPatterns } from './painted-patterns';
import { petrolSceneCatalogue, petrolSceneParts, type PetrolSceneId } from './petrol-scene';
import {
  photonicCrystal,
  photonicCrystalCatalogue,
  photonicCrystalSceneIds,
  type PhotonicCrystalSceneId,
} from './photonic-crystal-scene';
import { pistonSceneCatalogue, pistonSceneParts, type PistonSceneId } from './piston-scene';
import { plantCamera } from './plant-view';
import { plasticSceneCatalogue, plasticSceneParts, type PlasticSceneId } from './plastic-scene';
import {
  poissonSceneCatalogue,
  poissonSceneMedia,
  type PoissonSceneId as PoissonExampleSceneId,
  type PoissonShown,
} from './poisson-scenes';
import { quakeScene, quakeSceneCatalogue, type QuakeSceneId } from './quake-scenes';
import { radarScene, radarSceneCatalogue, type RadarSceneId } from './radar-scene';
import { rainScene, rainSceneCatalogue, type RainSceneId } from './rain-scene';
import { sandSceneCatalogue, sandSceneParts, type SandSceneId } from './sand-scene';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';
import { convertSceneDefinition } from './scene-document';
import { lightColour, lines, ribbons, startEvent, trails, waves, type ScenePlay } from './scene-play';
import {
  roomAc,
  roomCelsius,
  roomDepth,
  roomHaste,
  roomSeatSpot,
  roomMetres,
  roomWindow,
  type DecorProp,
  type ObjectAppearance,
  type SceneCallout,
} from './scene-presentation';
import { sceneTilt } from './scene-relief';
import { seaScene, seaSceneCatalogue, type SeaSceneId } from './sea-scenes';
import { shipSceneCatalogue, shipSceneParts, type ShipSceneId } from './ship-scene';
import { solarWindSceneCatalogue, solarWindSceneParts, type SolarWindSceneId } from './solar-wind-scene';
import { steamSceneCatalogue, steamSceneParts, type SteamSceneId } from './steam-scene';
import { steamCamera } from './steam-view';
import { stirlingSceneCatalogue, stirlingSceneParts, type StirlingSceneId } from './stirling-scene';
import { stringsSceneCatalogue, stringsSceneParts, type StringsSceneId } from './strings-scene';
import { thunderScene, thunderSceneCatalogue, thunderSceneId } from './thunder-scene';
import { moonPieces, nearestMoon, pieceMass, tidePlanetRadius } from './tide';
import { tokamakSceneCatalogue, tokamakSceneParts, type TokamakSceneId } from './tokamak-scene';
import { pitches, toneMicrophones } from './tone-sound';
import { tornadoSceneCatalogue, tornadoSceneParts, type TornadoSceneId } from './tornado-scene';
import { towerSceneCatalogue, towerSceneParts, type TowerSceneId } from './tower-scene';
import { treeSceneCatalogue, treeSceneParts, type TreeSceneId } from './tree-scene';
import {
  machineRoomSceneCatalogue,
  machineRoomSceneParts,
  type MachineRoomSceneId,
} from './two-machines-scene';
import { vesselSceneCatalogue, vesselSceneParts, type VesselSceneId } from './vessel-scenes';
import type { ViewPoint } from './view-transform';
import { centimetres, floorLine } from './water-lens';
import { splashScene, splashSceneCatalogue, type SplashSceneId } from './water-scenes';
import { glassAppearance } from './wave-glass';
import { fibre, fibreBends, fibreGlass, slitRow, slitRowPieces } from './wave-shapes';
import { labCamera, labSetup } from './wind-lab';
import { windSceneCatalogue, windSceneParts, type WindSceneId } from './wind-scenes';
import { wineSceneCatalogue, wineSceneParts, type WineSceneId } from './wine-scene';

/** The room's air in world units: 16:9 with the floor's thickness below it. */
const roomAir = { left: 0.5 - 8 / 9, right: 0.5 + 8 / 9, floor: 0.943 };
const room = airScale(roomMetres);
/** The radiator's body in world units, half its width and height. */
const radiator = { halfWidth: 0.15, halfHeight: 0.1 } as const;
/** The radiator warms the air in its body over the room's depth: air holds 1.2 kg/m³ and 1005 J/(kg·K). */
const radiatorWarming =
  (roomHaste * 1500) /
  (1.2 * 1005 * roomDepth * (2 * radiator.halfWidth * roomMetres) * (2 * radiator.halfHeight * roomMetres)) /
  roomCelsius.perUnit;
/**
 * Half the outlet's width across the blow in world units: at 1 m/s the 12 °C air cools a 22 °C room with
 * `roomHaste` times 1.7 kW, a real unit's 500 m³/h.
 */
const roomOutlet = (roomHaste * 1700) / (1.2 * 1005 * roomDepth * 1 * 10) / roomMetres / 2;
/** A box as high as a room, 2.5 m. */
const heaterBox = airScale(2.5);
/** A fire in a picture 2 m high, its logs 90 cm long. */
const camp = airScale(2);
/** A smoke channel on a table, half a metre to the unit: the cylinder is 7 cm across. */
const smokeChannel = airScale(0.5);

/** A spin scene fills a 16:9 window. The nodes, 480 by 272, are even in number, so the checkerboard has no seam where the edges wrap. */
const spinExtent = { width: 1.875, height: 1.0625 } as const;

const singleOrbitalPlay: ScenePlay = {
  sliders: [
    {
      label: 'Speed',
      role: 'rate',
      of: 'orbital-3d-wavefunction',
      range: [1, 60],
      scale: 'log',
      ends: ['slow', 'fast'],
    },
    { label: 'Lean the atom', role: 'tilt', of: 'orbital-3d-wavefunction', unit: '°' },
    {
      label: 'Turn the atom',
      role: 'turn',
      of: 'orbital-3d-wavefunction',
      range: [-179, 179],
      unit: '°',
    },
  ],
};
/**
 * `carriesViews`: loading sets the workspace’s views, each with its output and Look, instead of keeping
 * yours (fx-4udlg); without it a scene's single view only supplies the output and Look the load rule applies.
 */
export type FieldScene = Readonly<{ document: FieldDocument; workspace: MainWorkspace; carriesViews?: true }>;
/** `fixed` names objects a drag in the default tool leaves alone: without them in place the scene falls apart. `whole` names groups it moves as one. */
export const fieldScenePresets = [
  {
    id: 'field-vortex',
    name: 'Vortex flow',
    group: 'Flow fields',
    tryThis: 'Drag the vortex: the flow goes with it, fastest round the middle.',
  },
  {
    id: 'flow-curl-currents',
    name: 'Curl currents',
    group: 'Flow fields',
    tryThis: 'Make the eddies smaller, then speed up. The flow is a made-up pattern, not water.',
    play: {
      sliders: [
        {
          label: 'Eddies',
          role: 'size',
          of: 'curl-currents-flow',
          range: [0.3, 2.5],
          scale: 'log',
          ends: ['small', 'big'],
        },
        {
          label: 'Current',
          role: 'strength',
          of: 'curl-currents-flow',
          range: [0, 3],
          ends: ['slow', 'fast'],
        },
        ribbons(),
      ],
    },
  },
  {
    id: 'flow-cylinder',
    fixed: ['cylinder-flow', 'cylinder-core'],
    name: 'Potential flow around a cylinder',
    group: 'Flow fields',
    tryThis: 'Raise the wind: fastest above and below. This air has no friction, so no wake.',
    play: {
      sliders: [
        {
          label: 'Wind',
          role: 'strength',
          of: ['cylinder-uniform', 'cylinder-doublet'],
          range: [0.05, 2.5],
          ends: ['slow', 'fast'],
        },
        ribbons(),
      ],
    },
  },
  {
    id: 'orbital-superposition',
    name: 'Moving orbital superposition',
    group: 'Complex fields',
    tryThis: 'Speed it up and watch the electron cloud slosh from side to side.',
    play: {
      sliders: [
        {
          label: 'Speed',
          role: 'rate',
          of: 'orbital-wavefunction',
          range: [0.2, 10],
          scale: 'log',
          ends: ['slow', 'fast'],
        },
        { label: 'Lean the atom', role: 'tilt', of: 'orbital-wavefunction', unit: '°' },
        { label: 'Turn the atom', role: 'turn', of: 'orbital-wavefunction', range: [-179, 179], unit: '°' },
      ],
    },
  },
  {
    id: 'orbital-beat',
    name: 'Electron cloud of an atom',
    group: 'Complex fields',
    tryThis: 'Turn the atom and watch the electron cloud change shape.',
    play: {
      sliders: [
        {
          label: 'Speed',
          role: 'rate',
          of: 'orbital-beat-wavefunction',
          range: [2, 80],
          scale: 'log',
          ends: ['slow', 'fast'],
        },
        { label: 'Lean the atom', role: 'tilt', of: 'orbital-beat-wavefunction', unit: '°' },
        {
          label: 'Turn the atom',
          role: 'turn',
          of: 'orbital-beat-wavefunction',
          range: [-179, 179],
          unit: '°',
        },
      ],
    },
  },
  {
    id: 'orbital-signed',
    name: 'Turning 3d orbital',
    group: 'Complex fields',
    tryThis: 'Click Tilt to see the whole electron cloud.',
    play: singleOrbitalPlay,
  },
  {
    id: 'orbital-4d',
    name: 'Electron cloud: 4d',
    group: 'Complex fields',
    tryThis: 'Switch Cut open off and on. No electron where the colour flips.',
    play: singleOrbitalPlay,
  },
  {
    id: 'orbital-4s',
    name: 'Electron cloud: 4s',
    group: 'Complex fields',
    tryThis: 'Switch Cut open off and on: four shells, one inside the other.',
    play: singleOrbitalPlay,
  },
  {
    id: 'orbital-bonding',
    name: 'Bonding orbital',
    group: 'Complex fields',
    tryThis: 'Drag an atom away and watch the cloud between them thin out.',
    play: {
      sliders: [
        {
          label: 'Atoms',
          role: 'size',
          of: ['bond-a', 'bond-b'],
          range: [0.4, 1.8],
          scale: 'log',
          ends: ['small', 'big'],
        },
        { label: 'Brightness', role: '@look.brightness', range: [0.3, 2], ends: ['dim', 'bright'] },
      ],
      switches: [
        { label: 'Left atom', of: 'bond-a' },
        { label: 'Right atom', of: 'bond-b' },
      ],
    },
  },
  {
    id: 'orbital-antibonding',
    name: 'Antibonding orbital',
    group: 'Complex fields',
    tryThis: 'Drag an atom and watch the empty line between them follow.',
    play: {
      sliders: [
        {
          label: 'Atoms',
          role: 'size',
          of: ['bond-a', 'bond-b'],
          range: [0.4, 1.8],
          scale: 'log',
          ends: ['small', 'big'],
        },
        { label: 'Brightness', role: '@look.brightness', range: [0.3, 2], ends: ['dim', 'bright'] },
      ],
      switches: [
        { label: 'Left atom', of: 'bond-a' },
        { label: 'Right atom', of: 'bond-b' },
      ],
    },
  },
  {
    id: 'optical-vortices',
    name: 'Optical vortices',
    group: 'Complex fields',
    tryThis: 'Watch the small whirls form a lattice.',
  },
  {
    id: 'wifi-router',
    name: 'Router in open space',
    group: 'Wi-Fi',
    description:
      'The left half is worked out from the formula of a wave, the right half step by step, as it spreads from the router. Both come to the same.',
    tryThis: 'Drag the router to move its signal.',
    play: {
      sliders: [
        {
          label: 'Frequency',
          role: 'frequency',
          of: 'router',
          range: [1.5, 6],
          scale: 'log',
          unit: 'GHz',
          times: 1.2,
        },
        {
          label: 'Signal',
          role: 'strength',
          of: 'router',
          range: [0.01, 0.5],
          scale: 'log',
          ends: ['weak', 'strong'],
        },
      ],
    },
  },
  {
    id: 'wifi-dead-spots',
    name: 'Two routers and dead spots',
    group: 'Wi-Fi',
    description:
      'Left are the waves of two routers, right how good their signal is: bright is good, a dark spot is dead. There are no walls here.',
    tryThis: 'Drag a router and the dead spots on the right move.',
    play: {
      sliders: [
        {
          label: 'Frequency',
          role: 'frequency',
          of: 'wifi-dead-spots-sources',
          range: [1.5, 6],
          scale: 'log',
          unit: 'GHz',
          times: 1.2,
        },
      ],
      switches: [
        { label: 'Router A', of: 'router-a' },
        { label: 'Router B', of: 'router-b' },
      ],
    },
  },
  {
    id: 'wave-pulses',
    name: 'Pulse, burst and chirp',
    group: 'Wave patterns',
    tryThis: 'Replay it: a short pulse, a burst and a rising chirp set off one after another.',
  },
  {
    id: 'wave-two-slits',
    name: 'Two slits',
    group: 'Wave patterns',
    description: 'Two points send out the same wave, as two very narrow slits would.',
    tryThis: 'Close one slit and the stripes disappear.',
    play: {
      sliders: [waves('wave-two-slits-sources')],
      switches: [
        { label: 'First slit', of: 'slit-1' },
        { label: 'Second slit', of: 'slit-2' },
      ],
    },
  },
  {
    id: 'wave-grating',
    name: 'Grating',
    group: 'Wave patterns',
    description: 'Nine points send out the same wave, as a row of very narrow slits would.',
    tryThis: 'Make the waves shorter and the beams draw together.',
    play: { sliders: [waves('wave-grating-sources')] },
  },
  {
    id: 'wave-beam-steering',
    name: 'Beam steering',
    group: 'Wave patterns',
    description:
      'Eight antennas send the same wave, each a little later than the one before. Together they make one beam, and the delay turns it.',
    tryThis: 'Make the beam sweep faster or slower.',
    play: {
      sliders: [
        {
          label: 'Sweep',
          role: 'phaseRate',
          of: 'wave-beam-steering-sources',
          range: [0.05, 4],
          scale: 'log',
          ends: ['slow', 'fast'],
        },
        waves('wave-beam-steering-sources'),
      ],
    },
  },
  {
    id: 'wave-chladni',
    name: 'Chladni mode',
    group: 'Wave patterns',
    description:
      'An idealized plate that shakes in one of its patterns. You hear it 440 times as high as it shakes in the picture.',
    tryThis: 'Watch an idealized plate shake up and down. The lines between its patches stay still.',
    play: {
      sliders: [
        {
          label: 'Shaking',
          role: 'rate',
          of: [
            'plane-1-1',
            'plane-1-2',
            'plane-1-3',
            'plane-1-4',
            'plane-2-1',
            'plane-2-2',
            'plane-2-3',
            'plane-2-4',
          ],
          range: [0.5, 20],
          scale: 'log',
          unit: 'Hz',
          // It turns by so many radians a second.
          times: pitches.plate / (2 * Math.PI),
        },
        lines(),
      ],
    },
  },
  {
    id: 'wave-doppler',
    name: 'Doppler effect',
    group: 'Wave patterns',
    description:
      'A speaker goes round and round, slower than its sound. The waves bunch up ahead of it and spread out behind. You hear what reaches the microphone, 65 times as high as in the picture.',
    tryThis: 'Drag the microphone close to the path and hear the pitch drop as the speaker passes.',
    play: {
      sliders: [
        {
          label: 'Pitch',
          role: 'frequency',
          of: 'moving-emitter',
          range: [1.5, 9],
          scale: 'log',
          unit: 'Hz',
          times: pitches.passing,
        },
        lines(),
      ],
    },
  },
  {
    id: 'shape-union',
    name: 'Smooth union',
    group: 'Shape fields',
    tryThis: 'Drag one circle through the other and watch a smooth bridge form.',
  },
  {
    id: 'shape-depth',
    name: 'Shapes',
    group: 'Shape fields',
    tryThis: 'Drag a shape and watch the lines around it follow.',
  },
  {
    id: 'shape-lens-crescent',
    name: 'Moon phases',
    group: 'Shape fields',
    tryThis: 'Drag a circle of the left lens and watch its shape change.',
  },
  {
    id: 'shape-jelly',
    name: 'Jelly',
    group: 'Shape fields',
    tryThis: 'Drag the jelly and watch its outline.',
  },
  {
    id: 'shape-liquid-drops',
    name: 'Liquid drops',
    group: 'Shape fields',
    tryThis: 'Drag one drop into the other and watch them join.',
  },
  ...paintedPatterns.map(({ id, label }) => ({
    id: `paint-${id}` as const,
    name: label,
    group: 'Paint patterns',
    tryThis: 'Draw in the field with the brush.',
    play: {
      sliders: [{ label: 'Brightness', role: '@look.brightness', range: [0.3, 2], ends: ['dim', 'bright'] }],
    } satisfies ScenePlay,
  })),
  {
    id: 'grid-paint-wall',
    name: 'Paint a wave wall',
    group: 'Wave experiments',
    tryThis: 'Draw a wall across the waves with the brush.',
    play: { sliders: [waves('grid-paint-wall-emitters')], switches: [{ label: 'Wall', of: 'paint-wall' }] },
  },
  {
    id: 'grid-double-slit',
    name: 'Double slit in a wall',
    group: 'Wave experiments',
    tryThis: 'Drag the wall between the slits and watch the stripes move.',
    play: {
      sliders: [
        waves('grid-double-slit-emitters'),
        {
          label: 'Wall between',
          role: 'size',
          of: 'wall-middle',
          // Wider would close both slits.
          range: [0.04, 0.15],
          scale: 'log',
          ends: ['narrow', 'wide'],
        },
      ],
      switches: [{ label: 'Middle wall', of: 'wall-middle' }],
    },
  },
  {
    id: 'grid-glass-lens',
    name: 'Glass lens',
    group: 'Wave experiments',
    tryThis: 'Drag the lens and watch the bright spot follow.',
    play: {
      sliders: [
        { label: 'Glass', role: 'strength', of: 'lens', range: [0, 12], ends: ['thin', 'dense'] },
        waves('grid-glass-lens-emitters'),
      ],
      switches: [{ label: 'Lens', of: 'lens' }],
    },
  },
  {
    id: 'grid-whispering-gallery',
    name: 'Whispering gallery',
    group: 'Wave experiments',
    description:
      'A source close to the round wall sends out a wave. It runs along the wall and leaves the middle of the room quiet.',
    tryThis: 'Send a wave and see it keep to the round wall.',
    play: {
      events: [{ buttons: [{ label: 'Send a wave', event: startEvent }] }],
      sliders: [
        waves('grid-whispering-gallery-emitters', [1, 4]),
        {
          label: 'Room',
          role: 'size',
          of: 'gallery-inner',
          range: [0.2, 0.39],
          scale: 'log',
          ends: ['small', 'big'],
        },
      ],
    },
  },
  {
    id: 'grid-zone-plate',
    name: 'Zone plate',
    group: 'Wave experiments',
    description:
      'A plate of rings records how waves from a point source interfere with a straight wave. Lit by the straight wave alone, it focuses it like a lens, by diffraction instead of glass.',
    tryThis: 'Watch the rings gather the waves in one point.',
  },
  {
    id: 'grid-fibre',
    name: 'Glass fibre bend',
    group: 'Wave experiments',
    tryThis: 'Bend the fibre tighter and watch the light leak out.',
    play: {
      sliders: [
        {
          label: 'Bend',
          role: 'bend',
          of: 'fibre-index',
          range: [fibreBends.tight, fibreBends.gentle],
          ends: ['tight', 'gentle'],
        },
        { label: 'Glass', role: 'strength', of: 'fibre-index', range: [0, 2], ends: ['thin', 'dense'] },
        waves('grid-fibre-emitters', [2, 5]),
      ],
    },
  },
  {
    id: 'grid-prism-gap-narrow',
    name: 'Prism tunneling · Narrow gap',
    group: 'Wave experiments',
    description:
      'The light meets the gap so flat that the glass should turn all of it back. If the second prism is close enough, part of it gets across.',
    tryThis: 'Send a pulse. Part of it jumps the narrow gap into the second prism.',
    play: {
      events: [{ buttons: [{ label: 'Send a pulse', event: startEvent }] }],
      sliders: [
        { ...lightColour('grid-prism-gap-narrow-emitters', [1.2, 4]), replay: true },
        {
          label: 'Glass',
          role: 'strength',
          of: 'prism-index',
          range: [0, 1.5],
          ends: ['thin', 'dense'],
          replay: true,
        },
      ],
    },
  },
  {
    id: 'grid-prism-gap-wide',
    name: 'Prism tunneling · Wide gap',
    group: 'Wave experiments',
    description: 'The same pulse meets a gap four times as wide, and hardly any of it gets across.',
    tryThis: 'Send a pulse. The wide gap turns nearly all of it back.',
    play: {
      events: [{ buttons: [{ label: 'Send a pulse', event: startEvent }] }],
      sliders: [
        { ...lightColour('grid-prism-gap-wide-emitters', [1.2, 4]), replay: true },
        {
          label: 'Glass',
          role: 'strength',
          of: 'prism-index',
          range: [0, 1.5],
          ends: ['thin', 'dense'],
          replay: true,
        },
      ],
    },
  },
  {
    id: directionalCouplerSceneId,
    name: 'Directional coupler',
    group: 'Wave experiments',
    description:
      'Light goes in at the upper left. Where the two glass guides run close together, it crosses from one to the other.',
    tryThis: 'Change how long the guides run close, and more light takes the other exit.',
  },
  {
    id: 'grid-sound-open-air',
    name: 'Sound in open air',
    group: 'Wave experiments',
    description:
      'A speaker sends a pulse to a microphone half a metre away. At 343 m/s the trip takes only 1.46 ms, so it is slowed to about one second, while you hear the pulse at its real pitch.',
    tryThis: 'Watch the pulse arrive. Then drag the microphone or the speaker.',
    play: {
      sliders: [
        {
          label: 'Pitch',
          role: 'frequency',
          of: 'open-air-speaker',
          range: [0.2, 1],
          unit: 'Hz',
          times: 1372,
          replay: true,
        },
      ],
    },
  },
  {
    id: 'grid-sound-two-speakers',
    name: 'Two speakers in open air',
    group: 'Wave experiments',
    description:
      'Two speakers play the same 686 Hz tone, and their waves add up in some places and cancel in others. Colours show how loud each place is, and you hear what reaches the microphone at its real pitch.',
    tryThis: 'Drag the microphone over the dark lines. Then flip the right speaker.',
    play: {
      sliders: [
        {
          label: 'Pitch',
          role: 'frequency',
          of: 'grid-sound-two-speakers-emitters',
          range: [0.2, 1],
          unit: 'Hz',
          times: 1372,
        },
      ],
      switches: [
        { label: 'Left speaker', of: 'left-speaker' },
        { label: 'Right speaker', of: 'right-speaker' },
        { label: 'Flip right speaker', reverse: 'right-speaker' },
      ],
    },
  },
  ...opticalRingCatalogue,
  ...photonicCrystalCatalogue,
  {
    id: 'grid-optical-half-adder',
    fixed: ['optical-half-adder-emitters'],
    name: 'Optical half-adder',
    group: 'Wave experiments',
    description:
      'A circuit that adds with light. One input alone sends light to both exits, which counts as 1. Both inputs together send it all to the lower exit, the carry, which counts as 2.',
    tryThis: 'Switch on input B too. The light gathers in the lower exit: 1 + 1 = 2.',
    play: { sliders: [lightColour('optical-half-adder-emitters', [2.6, 3.8])] },
  },
  {
    id: opticalTwoBitAdderSceneId,
    fixed: ['low', 'high', 'restored'].map((stage) => `${stage}-optical-half-adder-emitters`),
    name: 'Two-bit optoelectronic adder',
    group: 'Wave experiments',
    description:
      'Three light circuits add two numbers from 0 to 3. The top one adds the ones, the middle one the twos, and the bottom one adds what the top one carries. In between, the light is measured and sent out afresh.',
    tryThis: 'It opens with 2 + 1 = 3. Switch on another input and read the new sum.',
    play: {
      sliders: [
        lightColour(
          [
            'low-optical-half-adder-emitters',
            'high-optical-half-adder-emitters',
            'restored-optical-half-adder-emitters',
          ],
          [2.6, 3.8],
        ),
      ],
    },
  },
  {
    id: 'grid-lensing',
    name: 'Gravitational lensing',
    group: 'Wave experiments',
    tryThis: 'Drag the dark mass. An optical stand-in: denser glass bends waves as gravity would.',
    play: {
      sliders: [
        { label: 'Mass', role: 'strength', of: 'lens-mass', range: [0, 3], ends: ['light', 'heavy'] },
        waves('grid-lensing-emitters'),
      ],
    },
  },
  {
    id: 'grid-lensing-point',
    name: 'Lensing a point source',
    group: 'Wave experiments',
    tryThis: 'Drag the dark mass past the star. Here denser glass stands in for gravity.',
    play: {
      sliders: [
        { label: 'Mass', role: 'strength', of: 'lens-mass', range: [0, 3], ends: ['light', 'heavy'] },
        waves('grid-lensing-point-emitters'),
      ],
    },
  },
  {
    id: 'grid-lensing-binary',
    name: 'Lensing binary (optical analogy)',
    group: 'Wave experiments',
    tryThis: 'Watch the bands swing as two dark masses circle. Denser glass stands in for gravity.',
    play: {
      sliders: [
        {
          label: 'Masses',
          role: 'strength',
          of: ['primary', 'companion'],
          range: [0.05, 3],
          ends: ['light', 'heavy'],
        },
        waves('grid-lensing-binary-emitters', [2, 8]),
        {
          label: 'Gravity',
          role: 'motion.forceStrength',
          of: 'lens-binary-index',
          range: [0, 3],
          ends: ['weak', 'strong'],
        },
      ],
    },
  },
  {
    id: 'grid-slit-row',
    name: 'One slit to many',
    group: 'Wave experiments',
    description:
      'One slit fans the wave out, two draw stripes, and many weave a carpet: at twice the slit distance squared over the wavelength, the picture of the slits comes back.',
    tryThis: 'Add slits one by one and watch the fan turn into stripes, then into Talbot’s carpet.',
    play: {
      sliders: [
        { label: 'Slits', role: 'slits', of: 'walls', range: [1, slitRow.most], ends: ['one', 'many'] },
        waves('grid-slit-row-emitters', [5, 13]),
        {
          label: 'Walls',
          role: 'size',
          of: slitRowPieces(slitRow.most)
            .slice(1, -1)
            .map(({ id }) => id),
          // Wider would close the slits.
          range: [0.018, 0.041],
          scale: 'log',
          ends: ['narrow', 'wide'],
        },
      ],
    },
  },
  {
    id: 'grid-thin-film-bare',
    name: 'Thin film · Bare glass',
    group: 'Wave experiments',
    description: 'The incoming light and its reflection form bright and dark bands in front of bare glass.',
    tryThis: 'Watch the glass send part of the waves back.',
  },
  {
    id: 'grid-thin-film-coated',
    name: 'Thin film · Coated glass',
    group: 'Wave experiments',
    description: 'A quarter-wave coating makes the reflections from its two faces nearly cancel.',
    tryThis: 'Watch the coating swallow the waves the glass would send back.',
  },
  {
    id: 'grid-mach-zehnder',
    name: 'Mach–Zehnder interferometer',
    group: 'Wave experiments',
    description:
      'Light comes from the left, is split onto two paths and meets again. Glass on one path holds the light back by half a wave, and that decides which exit is bright.',
    tryThis: 'Drag the glass plate into the lower beam. The light moves to the upper exit.',
    play: {
      sliders: [lightColour('grid-mach-zehnder-emitters', [2.2, 2.8])],
      switches: [
        { label: 'Upper mirror', of: 'mach-zehnder-upper-mirror' },
        { label: 'Lower mirror', of: 'mach-zehnder-lower-mirror' },
      ],
    },
  },
  {
    id: machZehnderPhaseSwitchSceneId,
    name: 'Mach–Zehnder · Phase switch',
    group: 'Wave experiments',
    description:
      'Two beams go in, from the left and from below. Whether their waves go up together or in turn decides which exit is bright.',
    tryThis: 'Flip the lower beam and the light changes exits.',
    play: {
      sliders: [lightColour('grid-mach-zehnder-phase-switch-emitters', [2.2, 2.8])],
      switches: [
        { label: 'Upper mirror', of: 'mach-zehnder-upper-mirror' },
        { label: 'Lower mirror', of: 'mach-zehnder-lower-mirror' },
      ],
    },
  },
  // First in the browser's Simulations.
  ...splashSceneCatalogue,
  ...liquidSceneCatalogue,
  {
    id: 'grid-fluid-room',
    fixed: [
      'room-walls',
      'room-outside',
      ...Object.values(roomWindow.sashes),
      'room-wall-above',
      'room-wall-below',
      'room-outdoors',
      'room-glass',
    ],
    name: 'Room with an air conditioner',
    group: 'Air and smoke',
    description:
      'A living room with a wall unit, a radiator and a window. Cold air falls and spreads over the floor; two sensors at the armchair read it at ankles and head. The room changes 3 times faster than a real one; flow and heat are those of a real unit.',
    tryThis:
      'Raise the fan until the air conditioner takes out 2 kW. Then drag it or the armchair: how close can head and ankles stay?',
    play: {
      sliders: [
        { label: 'AC air', role: '@input:vents.mapping.supply', unit: '°C' },
        {
          label: 'Fan',
          role: '@input:vents.mapping.speed',
          range: [0, room.speed(3)],
          times: room.metresPerSecond,
          unit: 'm/s',
        },
        { label: 'Outside', role: '@input:leaks.mapping.outside', unit: '°C' },
      ],
      switches: [
        { label: 'Air conditioner', of: 'room-ac' },
        { label: 'Radiator', of: 'room-radiator' },
      ],
      choices: [
        {
          label: 'Window',
          options: [
            { label: 'Shut', of: roomWindow.sashes.shut },
            { label: 'Tilted', of: roomWindow.sashes.tilted },
            { label: 'Open', of: roomWindow.sashes.open },
          ],
        },
      ],
    },
  },
  houseSceneCatalogue,
  {
    id: 'grid-fluid-campfire',
    fixed: ['night-air'],
    name: 'Campfire',
    group: 'Air and smoke',
    description:
      'Hot air races up from the logs and drags the flames along until the evening air cools them away.',
    tryThis: 'Drag a log and its flames follow. Drag the microphone near or away.',
    play: {
      sliders: [
        { label: 'Fire', role: '@input:dyeSource.mapping.scale', range: [14, 80], ends: ['small', 'big'] },
        { label: 'Flames', role: '@grid.params.buoyancy', range: [0, 4], ends: ['lazy', 'fierce'] },
        { label: 'Evening air', role: '@input:leaks.mapping.rate', range: [0.6, 4], ends: ['mild', 'cold'] },
      ],
    },
  },
  {
    id: 'grid-heat-insulator',
    name: 'Heat round an insulator',
    group: 'Heat and patterns',
    tryThis: 'Drag the wall to open or close the gap for the heat.',
    play: {
      sliders: [
        {
          label: 'Spreading',
          role: '@grid.params.diffusivity',
          range: [0.0003, 0.02],
          scale: 'log',
          ends: ['slow', 'fast'],
        },
        {
          label: 'Walls',
          role: 'size',
          of: ['wall-low', 'wall-high'],
          range: [0.2, 0.425],
          scale: 'log',
          ends: ['short', 'long'],
        },
      ],
    },
  },
  {
    id: 'grid-heat-contact',
    name: 'Heat between solids',
    group: 'Heat and patterns',
    tryThis: 'Drag the cold block away from the hot one, then bring it back.',
    play: {
      sliders: [
        { label: 'Hot block', role: '@input:held.mapping.scale', range: [0, 2], ends: ['cold', 'hot'] },
        {
          label: 'Spreading',
          role: '@grid.params.diffusivity',
          range: [0.0005, 0.03],
          scale: 'log',
          ends: ['slow', 'fast'],
        },
      ],
    },
  },
  ...heatSceneCatalogue,
  {
    id: 'grid-barkley-spiral',
    name: 'Spiral from a broken front',
    group: 'Heat and patterns',
    tryThis: 'Drag the yellow wave to curl a new spiral, like waves in heart muscle.',
    play: {
      sliders: [
        {
          label: 'Waves',
          role: '@grid.params.epsilon',
          range: [0.003, 0.02],
          scale: 'log',
          ends: ['eager', 'tired'],
        },
        {
          label: 'Spreading',
          role: '@grid.params.diffusivity',
          range: [5e-5, 0.001],
          scale: 'log',
          ends: ['slow', 'fast'],
        },
      ],
    },
  },
  {
    id: 'grid-gray-scott-coral',
    name: 'Gray-Scott coral',
    group: 'Heat and patterns',
    tryThis: 'Drag a seed to grow the coral from a new place.',
    play: {
      sliders: [
        { label: 'Food', role: '@grid.params.feed', range: [5, 13], ends: ['little', 'plenty'] },
        { label: 'Decay', role: '@grid.params.kill', range: [11, 13.2], ends: ['slow', 'fast'] },
      ],
    },
  },
  {
    id: 'grid-smoothlife-blobs',
    name: 'SmoothLife blobs',
    group: 'Heat and patterns',
    tryThis: 'Drag a blob to start new life in another place.',
    play: {
      sliders: [
        { label: 'Speed', role: '@grid.params.rate', range: [0.5, 30], scale: 'log', ends: ['slow', 'fast'] },
        { label: 'Creatures', role: '@grid.params.radius', ends: ['small', 'big'] },
      ],
    },
  },
  {
    id: 'grid-oil-and-water',
    name: 'Slow separation',
    group: 'Heat and patterns',
    tryThis: 'Change the mix and watch it slowly come apart by itself, with nothing flowing.',
    play: {
      sliders: [
        { label: 'Oil', role: '@grid.params.mean', range: [-0.3, 0.3], ends: ['less', 'more'], replay: true },
        { label: 'Drops', role: '@grid.params.gamma', range: [1.5, 8], ends: ['small', 'big'] },
        { label: 'Speed', role: '@grid.params.rate', range: [0.5, 30], scale: 'log', ends: ['slow', 'fast'] },
      ],
    },
  },
  ...creatureCatalogue,
  {
    id: 'grid-fluid-cylinder',
    name: 'Flow past a cylinder',
    group: 'Air and smoke',
    tryThis: 'Drag the cylinder up or down and its wake follows. Drag elsewhere to stir.',
    play: {
      sliders: [
        {
          label: 'Flow',
          role: '@grid.params.inflow',
          range: [0, 4],
          times: smokeChannel.metresPerSecond,
          unit: 'm/s',
        },
        {
          label: 'Cylinder',
          role: 'size',
          of: 'cylinder-disc',
          range: [0.02, 0.15],
          scale: 'log',
          ends: ['small', 'big'],
        },
        ribbons(),
      ],
    },
  },
  {
    id: 'grid-fluid-splitter',
    fixed: ['nozzle', 'inlet'],
    name: 'Smoke splitter',
    group: 'Air and smoke',
    tryThis: 'Drag the gate across to send the smoke the other way, or stir it.',
    play: {
      sliders: [
        {
          label: 'Flow',
          role: '@grid.params.inflow',
          range: [0, 3],
          times: smokeChannel.metresPerSecond,
          unit: 'm/s',
        },
        {
          label: 'Gate',
          role: 'size',
          of: 'gate',
          range: [0.03, 0.22],
          scale: 'log',
          ends: ['small', 'big'],
        },
        { label: 'Smoke', role: '@grid.params.dyeFade', range: [0, 2], ends: ['lingers', 'fades'] },
      ],
    },
  },
  {
    id: 'grid-fluid-heater',
    name: 'Heater in a box',
    group: 'Air and smoke',
    tryThis: 'Drag the heater or stir the air, and watch the warm air rise.',
    play: {
      sliders: [
        { label: 'Rising', role: '@grid.params.buoyancy', range: [-0.5, 0.5], ends: ['sinks', 'rises'] },
        { label: 'Heat', role: '@input:dyeSource.mapping.scale', range: [0, 300], ends: ['off', 'hot'] },
        { label: 'Fading', role: '@grid.params.dyeFade', range: [0, 0.6], ends: ['slow', 'fast'] },
      ],
      switches: [{ label: 'Heater', of: 'heater-strip' }],
    },
  },
  ...seaSceneCatalogue,
  {
    id: 'quantum-tunnel',
    name: 'Tunnelling through a barrier',
    group: 'Quantum',
    description:
      'The wave has too little energy to climb the barrier, yet a part of it comes out behind. The per cents are measured from the wave itself.',
    tryThis: 'Send a wave, then lower the barrier: more of the next one gets through.',
    play: {
      events: [{ buttons: [{ label: 'Send a wave', event: startEvent }] }],
      sliders: [
        {
          label: 'Barrier',
          role: '@input:potential.mapping.max',
          range: [0, 40],
          ends: ['low', 'high'],
          replay: true,
        },
        { label: 'Speed', role: '@grid.params.momentumX', range: [30, 140], ends: ['slow', 'fast'] },
        { label: 'Packet', role: '@grid.params.packetWidth', range: [0.03, 0.15], ends: ['narrow', 'wide'] },
      ],
      switches: [{ label: 'Keep firing', role: '@grid.params.fireRepeatedly' }],
    },
  },
  {
    id: 'quantum-double-slit',
    name: 'Double slit for a wave packet',
    group: 'Quantum',
    tryThis: 'Send a wave. Drag the wall between the slits to send another.',
    play: {
      events: [{ buttons: [{ label: 'Send a wave', event: startEvent }] }],
      sliders: [
        { label: 'Speed', role: '@grid.params.momentumX', range: [30, 140], ends: ['slow', 'fast'] },
        {
          label: 'Slits',
          role: 'size',
          of: 'wall-middle',
          range: [0.04, 0.3],
          scale: 'log',
          ends: ['close', 'far apart'],
          replay: true,
        },
        { label: 'Packet', role: '@grid.params.packetWidth', range: [0.04, 0.16], ends: ['narrow', 'wide'] },
      ],
      switches: [{ label: 'Keep firing', role: '@grid.params.fireRepeatedly' }],
    },
  },
  {
    id: 'quantum-hits',
    name: 'Double slit one particle at a time',
    group: 'Quantum',
    description:
      'A particle crosses both slits as a wave and lands as one dot. No dot tells where the next will be, but many make stripes.',
    tryThis: 'Send a particle and see where it lands. Then send 100 more: the dots make stripes.',
    play: {
      events: [
        {
          buttons: [
            { label: 'Send a particle', event: particleEvent },
            { label: '100 more', event: crowdEvent },
          ],
        },
      ],
      sliders: [
        { label: 'Speed', role: '@grid.params.momentumX', range: [30, 140], ends: ['slow', 'fast'] },
        {
          label: 'Slits',
          role: 'size',
          of: 'wall-middle',
          range: [0.04, 0.3],
          scale: 'log',
          ends: ['close', 'far apart'],
          replay: true,
        },
      ],
      switches: [{ label: 'Keep firing', role: '@grid.params.fireRepeatedly' }],
    },
  },
  {
    id: 'quantum-trap',
    name: 'Packet in a trap',
    group: 'Quantum',
    tryThis: 'Drag the trap to catch the packet off centre.',
  },
  {
    id: 'quantum-scars',
    fixed: ['stadium-wall'],
    name: 'Stadium scars',
    group: 'Quantum',
    description:
      'A wave runs up and down between the walls of a stadium. Average density adds up where it has been.',
    tryThis: 'Move the start and the wave takes another path.',
    play: {
      sliders: [
        {
          label: 'Start',
          role: '@grid.params.packetX',
          range: [0.25, 0.75],
          ends: ['left', 'right'],
          replay: true,
        },
        {
          label: 'Speed',
          role: '@grid.params.momentumY',
          range: [30, 140],
          ends: ['slow', 'fast'],
          replay: true,
        },
        { label: 'Packet', role: '@grid.params.packetWidth', range: [0.03, 0.12], ends: ['narrow', 'wide'] },
      ],
    },
  },
  {
    id: 'quantum-flux-slit',
    name: 'Aharonov-Bohm double slit',
    group: 'Quantum',
    description:
      'The magnet is shut inside the wall, where the wave never goes. It still moves the stripes on the screen.',
    tryThis: 'Send a wave, then turn up the hidden magnet: the stripes on the screen move.',
    play: {
      events: [{ buttons: [{ label: 'Send a wave', event: startEvent }] }],
      sliders: [
        {
          label: 'Hidden magnet',
          role: '@grid.params.flux',
          range: [0, 1],
          ends: ['off', 'full turn'],
          replay: true,
        },
        { label: 'Speed', role: '@grid.params.momentumX', range: [30, 140], ends: ['slow', 'fast'] },
      ],
    },
  },
  {
    id: 'spin-curie',
    fixed: ['start-strip'],
    name: 'Ising magnet through the Curie point',
    group: 'Atomic magnets',
    description:
      'Every dot is an atom that points up or down and likes to point as its neighbours do. Heat turns them at random.',
    tryThis: 'Warm the magnet until its pull is gone. Then cool it again: it splits into two camps.',
    play: {
      sliders: [
        {
          label: 'Temperature',
          role: '@grid.params.temperature',
          range: [1, 4],
          ends: ['cold', 'hot'],
          mark: { at: isingCriticalTemperature, label: `${isingCriticalTemperature}: the pull ends` },
        },
        { label: 'Magnet nearby', role: '@grid.params.field', range: [-2, 2], ends: ['down', 'up'] },
        {
          label: 'Speed',
          role: '@grid.params.sweeps',
          range: [5, 500],
          scale: 'log',
          ends: ['slow', 'fast'],
        },
      ],
    },
  },
  {
    id: 'spin-hysteresis',
    fixed: ['sweep-wave'],
    name: 'Hysteresis loop',
    group: 'Atomic magnets',
    description:
      'A magnet remembers: without a push it keeps the way it was last pushed. That is why the two ways of the loop differ.',
    tryThis: 'Push fully up, down, then up again: the magnet flips late, which draws a loop.',
    play: {
      sliders: [
        { label: 'Push', role: '@grid.params.field', range: [-1, 1], ends: ['down', 'up'] },
        {
          label: 'Swing by itself',
          role: '@input:field.mapping.scale',
          range: [0, 1],
          ends: ['off', 'wide'],
        },
        {
          label: 'Temperature',
          role: '@grid.params.temperature',
          range: [1, 4],
          ends: ['cold', 'hot'],
          mark: { at: isingCriticalTemperature, label: 'no loop above' },
        },
        {
          label: 'Speed',
          role: '@grid.params.sweeps',
          range: [5, 500],
          scale: 'log',
          ends: ['slow', 'fast'],
        },
      ],
    },
  },
  {
    id: 'spin-kt',
    fixed: ['ramp-strip'],
    name: 'KT transition',
    group: 'Atomic magnets',
    description:
      'Every dot is a needle that can point any way in the plane. Marks are whirls: in the cold they stay in pairs, in the heat they come apart.',
    tryThis: 'Warm the left side: its calm colours break up into whirls.',
    play: {
      sliders: [
        {
          label: 'Left side',
          role: '@grid.params.temperature',
          range: [0.05, 2],
          ends: ['cold', 'hot'],
          mark: { at: xyTransitionTemperature, label: 'whirls come apart' },
        },
        {
          label: 'Right side warmer by',
          role: '@input:temperature.mapping.scale',
          range: [0, 2],
          times: spinExtent.width,
          ends: ['nothing', 'a lot'],
        },
        {
          label: 'Speed',
          role: '@grid.params.sweeps',
          range: [5, 500],
          scale: 'log',
          ends: ['slow', 'fast'],
        },
      ],
    },
  },
  {
    id: 'grid-gas-box',
    fixed: ['left-strip', 'wall-top', 'wall-bottom', 'gate'],
    name: 'Gas through a gap',
    group: 'Gas',
    description:
      'Atoms fill the left half of a box behind a shut gate. Open it and they fly through the gap, each by chance, until both sides push alike.',
    tryThis: 'Open the gate and watch the pressures meet. Shut it on the way.',
    play: {
      sliders: [
        {
          label: 'Temperature',
          role: '@grid.params.temperature',
          range: [20, 60],
          ends: ['cold', 'hot'],
          wordsOnly: true,
          replay: true,
        },
        {
          label: 'Atoms',
          role: '@grid.params.count',
          range: [200, 2000],
          ends: ['few', 'many'],
          replay: true,
        },
      ],
      switches: [{ label: 'Gate shut', of: 'gate' }],
      again: 'Fill the left again',
    },
  },
  {
    id: tubeSceneId,
    fixed: ['left-gas'],
    name: 'Shock tube',
    group: 'Shocks and blasts',
    description:
      'A diaphragm bursts and dense gas rushes into thin gas. The shock ahead squeezes and heats the gas, the fan behind thins and cools it, and the curves follow the exact solution.',
    tryThis: 'Burst the diaphragm. More pressure on the left makes a faster shock.',
    play: {
      events: [{ buttons: [{ label: 'Burst the diaphragm', event: startEvent }] }],
      sliders: [
        {
          label: 'Left pressure',
          role: '@input:pressure.mapping.value',
          range: [0.002, 0.1],
          scale: 'log',
          times: 1000,
          unit: '× the right',
          replay: true,
        },
        {
          label: 'Left density',
          role: '@input:density.mapping.value',
          range: [0.125, 4],
          scale: 'log',
          times: 8,
          unit: '× the right',
          replay: true,
        },
      ],
    },
  },
  {
    id: bulletSceneId,
    name: 'Faster than sound',
    group: 'Shocks and blasts',
    description:
      'A bullet in flight, as a knife-edge camera sees the air around it. Past the speed of sound the air has no warning, and the bow wave folds back to the Mach angle.',
    tryThis: 'Take the speed past 1, the speed of sound. Then try a ball.',
    play: {
      choices: [
        {
          label: 'Shape',
          options: [
            { label: 'Bullet', of: 'bullet' },
            { label: 'Wedge', of: 'wedge' },
            { label: 'Ball', of: 'ball' },
          ],
        },
      ],
      sliders: [
        {
          label: 'Speed',
          role: '@grid.params.inflowSpeed',
          range: [0.4, bulletTopMach],
          times: 1,
          unit: '× sound',
        },
        { label: 'Tilt', role: 'rotation', of: 'bodies', range: [-20, 20], unit: '°' },
      ],
    },
  },
  {
    id: boomSceneId,
    fixed: ['ground'],
    name: 'Sonic boom',
    group: 'Shocks and blasts',
    description:
      'A jet flying faster than sound drags two shocks along, from nose and tail, and whoever they sweep over hears a double bang. Beside the jet the air thins and cools, and its water shows as a cloud.',
    tryThis: 'Slow the jet below sound and the bangs stop. Shown 17 times slower.',
    play: {
      sliders: [
        {
          label: 'Speed',
          role: '@grid.params.inflowSpeed',
          range: boomMach,
          times: 1,
          unit: '× sound',
        },
        {
          label: 'Humidity',
          role: '@grid.params.humidity',
          range: [0, 0.98],
          times: 100,
          unit: '%',
        },
      ],
    },
  },
  {
    id: bubbleSceneId,
    fixed: ['walls'],
    name: 'Shock and bubble',
    group: 'Shocks and blasts',
    description:
      'A shock runs over bubbles in a tube. It races through a light one and turns it inside out into two whirls, while a heavy one bends it to a point behind. Light and heavy here mean hot and cold air.',
    tryThis: 'Send a shock over the bubbles. Click to blow more, then send another.',
    play: {
      events: [{ buttons: [{ label: 'Send a shock', event: 'shock' }] }],
      sliders: [
        {
          label: 'Bubbles',
          role: '@grid.params.burstDensity',
          range: bubbleDensity,
          scale: 'log',
          ends: ['light', 'heavy'],
          words: [
            [0, 'hot, like helium'],
            [0.25, 'hot and light'],
            [0.75, 'like the air'],
            [1.33, 'cold and heavy'],
            [3.5, 'very cold'],
          ],
        },
        { label: 'Shock', role: '@grid.params.shock', range: [1.1, 2], times: 1, unit: '× sound' },
      ],
    },
  },
  {
    id: blastSceneId,
    fixed: ['ground'],
    name: 'Blast wave',
    group: 'Shocks and blasts',
    description:
      'A charge goes off above the ground. Its shock front and the echo from the ground join into one stronger front, the Mach stem, and a wall takes the worst of it. Behind the front the air thins and cools, and in damp air a cloud shows there for a moment.',
    tryThis: 'Set it off, or click for another charge. The wall can save windows from a small one.',
    play: {
      events: [{ buttons: [{ label: 'Set it off', event: startEvent }] }],
      sliders: [
        {
          label: 'Charge',
          role: '@grid.params.burstRadius',
          range: [0.01, 0.08],
          ends: ['small', 'big'],
          wordsOnly: true,
        },
        {
          label: 'Humidity',
          role: '@grid.params.humidity',
          range: [0, 0.98],
          times: 100,
          unit: '%',
        },
      ],
      switches: [
        { label: 'Wall', of: 'shelter-wall' },
        { label: 'House', of: 'house' },
      ],
    },
  },
  {
    id: districtSceneId,
    name: 'City from above',
    group: 'Shocks and blasts',
    description:
      'A charge goes off in an invented district. A narrow street holds the wave together, an open square lets it spread, and a large house shelters what lies behind it.',
    tryThis: 'Set it off, or click anywhere. Drag the ear gauge behind the hall.',
    play: {
      events: [{ buttons: [{ label: 'Set it off', event: startEvent }] }],
      sliders: [
        {
          label: 'Charge',
          role: '@grid.params.burstRadius',
          range: [0.01, 0.04],
          ends: ['small', 'big'],
          wordsOnly: true,
        },
      ],
    },
  },
  {
    id: 'grid-poisson-capacitor',
    name: 'Capacitor fringe field',
    group: 'Steady fields',
    tryThis: 'Drag a plate and the lines between them bend. Each line joins places of equal voltage.',
    play: {
      sliders: [
        {
          label: 'Plates',
          role: 'size',
          of: ['live-strip', 'ground-strip'],
          range: [0.12, 0.42],
          scale: 'log',
          ends: ['short', 'long'],
        },
        { label: 'Upper plate', role: 'rotation', of: 'live-strip', range: [60, 120], unit: '°' },
        lines([4, 30]),
      ],
    },
  },
  ...poissonSceneCatalogue,
  ...growthSceneCatalogue,
  ...lightSceneCatalogue,
  ...windSceneCatalogue,
  ...vesselSceneCatalogue,
  ...pistonSceneCatalogue,
  ...citySceneCatalogue,
  ...bridgeSceneCatalogue,
  ...towerSceneCatalogue,
  ...tornadoSceneCatalogue,
  ...treeSceneCatalogue,
  ...stringsSceneCatalogue,
  ...avalancheSceneCatalogue,
  ...buildingSceneCatalogue,
  ...glassSceneCatalogue,
  ...wineSceneCatalogue,
  ...dropSceneCatalogue,
  ...plasticSceneCatalogue,
  ...motorSceneCatalogue,
  ...stirlingSceneCatalogue,
  ...petrolSceneCatalogue,
  ...tokamakSceneCatalogue,
  ...heatPumpSceneCatalogue,
  ...steamSceneCatalogue,
  ...sandSceneCatalogue,
  ...cloudChamberSceneCatalogue,
  ...shipSceneCatalogue,
  ...magnetSceneCatalogue,
  ...nuclearSceneCatalogue,
  {
    id: 'gravity-rutherford',
    name: 'Rutherford scattering',
    group: 'Nuclei',
    tryThis: 'Drag the nucleus across the beam. Both are positive, so it pushes paths away.',
    play: {
      sliders: [
        { label: 'Charge', role: 'strength', of: 'nucleus', range: [0, 4], ends: ['small', 'large'] },
        { ...ribbons([100, 1500]), label: 'Beam' },
      ],
    },
  },
  ...thunderSceneCatalogue,
  ...radarSceneCatalogue,
  ...harbourSceneCatalogue,
  ...rainSceneCatalogue,
  ...quakeSceneCatalogue,
  ...faultSceneCatalogue,
  ...machineRoomSceneCatalogue,
  ...solarWindSceneCatalogue,
  {
    id: 'gravity-solar-system',
    name: 'Solar system',
    group: 'Gravity',
    tryThis: 'Drag a planet and let go to throw it onto a new path.',
    play: {
      sliders: [
        { label: 'Sun', role: 'strength', of: 'sun', range: [0.1, 3], ends: ['light', 'heavy'] },
        {
          label: 'Gravity',
          role: 'motion.forceStrength',
          of: 'gravity-solar-system-system',
          range: [0, 3],
          ends: ['weak', 'strong'],
        },
        trails([0.25, 8]),
      ],
    },
  },
  {
    id: 'gravity-binary-stars',
    name: 'Binary stars',
    group: 'Gravity',
    tryThis: 'Drag a star and let go to throw it: both paths change, as each star pulls the other.',
    play: {
      sliders: [
        { label: 'Big star', role: 'strength', of: 'primary', range: [0.05, 3], ends: ['light', 'heavy'] },
        {
          label: 'Small star',
          role: 'strength',
          of: 'companion',
          range: [0.05, 3],
          ends: ['light', 'heavy'],
        },
        trails(),
      ],
    },
  },
  {
    id: 'gravity-two-galaxies',
    name: 'Two galaxies',
    group: 'Gravity',
    tryThis: 'Throw one galaxy past the other to tear long tails. Stars are pulled but don’t pull.',
    play: {
      sliders: [
        {
          label: 'Left galaxy',
          role: 'strength',
          of: 'galaxy-a',
          range: [0.05, 4],
          ends: ['light', 'heavy'],
        },
        {
          label: 'Right galaxy',
          role: 'strength',
          of: 'galaxy-b',
          range: [0.05, 4],
          ends: ['light', 'heavy'],
        },
        { ...ribbons(), label: 'Stars' },
        trails(),
      ],
    },
  },
  {
    id: 'gravity-tidal-breakup',
    name: 'Tidal breakup',
    group: 'Gravity',
    tryThis: 'Click near the planet or farther out to let a moon go there. Where does it survive?',
    play: {
      sliders: [
        {
          label: 'Distance',
          role: 'moonDistance',
          of: 'gravity-tidal-breakup-system',
          range: [nearestMoon, 4 * tidePlanetRadius],
          times: 1 / tidePlanetRadius,
          unit: 'planet radii',
          replay: true,
        },
        {
          label: 'Planet',
          role: 'moonPlanet',
          of: 'gravity-tidal-breakup-system',
          range: [0.3, 3],
          scale: 'log',
          ends: ['light', 'heavy'],
          replay: true,
        },
        trails(),
      ],
      again: 'Whole again',
    },
  },
  {
    id: 'gravity-figure-eight',
    name: 'Figure-eight',
    group: 'Gravity',
    tryThis: 'Drag one star a little and the dance falls apart. Reset puts all three back.',
    play: {
      sliders: [
        {
          label: 'Gravity',
          role: 'motion.forceStrength',
          of: 'gravity-figure-eight-system',
          range: [0, 3],
          ends: ['weak', 'strong'],
        },
        {
          label: 'Stars',
          role: 'strength',
          of: ['first', 'second', 'third'],
          range: [0.5, 5],
          ends: ['light', 'heavy'],
        },
        trails(),
      ],
    },
  },
  {
    id: 'gravity-slingshot',
    name: 'Slingshot',
    group: 'Gravity',
    tryThis: 'Pull the probe back like a slingshot and let go: can you make it leave faster still?',
    fixed: ['planet'],
    play: {
      sliders: [
        {
          label: "Planet's speed",
          role: 'flybySpeed',
          of: 'planet',
          range: [0, 0.2],
          times: kmPerSecond,
          unit: 'km/s',
          replay: true,
        },
        {
          label: 'Planet',
          role: 'strength',
          of: 'planet',
          range: [0, 0.75],
          times: 1 / jupiter.mass,
          unit: '× Jupiter',
          replay: true,
        },
      ],
    },
  },
  {
    id: 'gravity-lagrange',
    name: 'Lagrange points',
    group: 'Gravity',
    tryThis: 'Click near a mark to drop a small body. It stays at L4 and L5, else drifts off.',
    fixed: ['sun', 'planet', 'swing'],
    play: {
      sliders: [
        {
          label: 'Planet',
          role: 'planetRatio',
          of: 'planet',
          range: [0.002, 0.2],
          scale: 'log',
          times: 100,
          unit: '% of the Sun',
          mark: { at: lagrangeLimit, label: 'limit 4 %' },
          replay: true,
        },
        trails(),
      ],
      again: 'Put them back',
    },
  },
  {
    id: 'gravity-sandbox',
    name: 'Gravity sandbox',
    group: 'Gravity',
    tryThis: 'Click beside the star to set planets circling. The massless dust only follows.',
    play: {
      sliders: [
        { label: 'Star', role: 'strength', of: 'star', range: [0, 10], ends: ['light', 'heavy'] },
        { ...ribbons(), label: 'Dust' },
        trails(),
      ],
    },
  },
  {
    id: 'caustics-pool',
    name: 'Sunny pool',
    group: 'Caustics',
    tryThis: 'Make the water deeper and watch the net of light change.',
    play: {
      sliders: [
        {
          label: 'Water',
          role: '@look.caustics.depth',
          range: [0.02, 0.8],
          scale: 'log',
          ends: ['shallow', 'deep'],
        },
        {
          label: 'Ripples',
          role: 'strength',
          of: 'caustics-pool-emitters',
          range: [0.0005, 0.02],
          scale: 'log',
          ends: ['gentle', 'strong'],
        },
        { label: 'Sunlight', role: '@look.caustics.strength', range: [0.02, 0.6], ends: ['dim', 'bright'] },
      ],
    },
  },
  {
    id: 'caustics-lens',
    name: 'Focusing bump',
    group: 'Caustics',
    tryThis: 'Deepen the water until the light gathers in one point on the floor.',
    play: {
      sliders: [
        {
          label: 'Water depth',
          role: '@look.caustics.depth',
          range: [0.05, 0.5],
          times: centimetres,
          unit: 'cm',
        },
        {
          label: 'Hump height',
          role: 'strength',
          of: 'bump',
          range: [0, 0.15],
          times: centimetres,
          unit: 'cm',
        },
        {
          label: 'Hump width',
          role: 'size',
          of: 'bump',
          range: [0.05, 0.3],
          scale: 'log',
          times: centimetres,
          unit: 'cm',
        },
      ],
    },
  },
  ...crystalScenePresets,
] as const;
export type FieldSceneId = (typeof fieldScenePresets)[number]['id'];

const identityFrame = { x: 0.5, y: 0.5, size: 1, rotation: 0 } as const;

function copyAxis(axis: Vec3): Vec3 {
  return [axis[0], axis[1], axis[2]];
}

function copyAxes(axes: Axes3): Axes3 {
  return [copyAxis(axes[0]), copyAxis(axes[1]), copyAxis(axes[2])];
}

function validateSeed(seed: number): void {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error('Field scene seed must be an unsigned 32-bit integer');
  }
}

function group(
  id: string,
  name: string,
  children: readonly FieldObjectDefinition[],
  aggregate: FieldGroupDefinition['aggregate'],
): FieldGroupDefinition {
  return {
    ...scalarObjectDefaults(id),
    name,
    frame: { ...identityFrame },
    motion: { mode: 'still' },
    kind: 'group',
    children,
    aggregate,
    memberMotion: { mode: 'still' },
  };
}

function recipe(
  id: FieldSceneId,
  seed: number,
  scalarAggregate: FieldGroupDefinition,
  quantities: ViewQuantities,
  selection: readonly string[],
  look: Look,
): FieldScene {
  return sceneRecipe(id, seed, [scalarAggregate], scalarAggregate.id, quantities, selection, look);
}

/** `recipe` over any scene children; a null `scalarAggregate` uses the supplied view. */
export function sceneRecipe(
  id: FieldSceneId,
  seed: number,
  children: readonly FieldObjectDefinition[],
  scalarAggregate: string | null,
  quantities: ViewQuantities,
  selection: readonly string[],
  look: Look,
): FieldScene {
  const document: FieldDocument = {
    format: 'nablab',
    version: fieldDocumentVersion,
    root: group('$document', 'Scene', children, null),
  };
  const workspace = defaultMainWorkspace(
    scalarAggregate,
    patchLook(look, { frame: { objects: 'skins' } }),
    quantities,
  );
  return {
    document,
    workspace: {
      ...workspace,
      selection: [...selection],
      viewState: {
        ...workspace.viewState,
        provenance: { kind: 'preset', id, seed },
        views: [{ ...workspace.viewState.views[0], lookId: 'color-field', ...quantities }],
      },
    },
  };
}

/** A scalar scene's own Look: the Color heatmap with the scene's palette and lines. */
function recommendedFieldLook(id: FieldSceneId): Look {
  // The Original Look of a scene, not the plain preset, so it keeps the default swirl: no hidden Ribbons tuning.
  const base: Look = {
    layers: [{ kind: 'field', draw: 'palette' }],
    scales: [{ quantity: { from: 'view' }, palette: 'viridis' }],
    frame: { objects: 'skins', readout: true },
  };
  const look = (patch: LookPatch) => patchLook(base, patch);
  return id.startsWith('grid-') ||
    id.startsWith('water-') ||
    id === 'wifi-router' ||
    id === 'wave-beam-steering'
    ? look({ scale: { palette: 'berlin' } })
    : id in singleOrbitals || id === 'wave-chladni' || id === 'wave-doppler'
      ? look({ scale: { palette: 'berlin' }, layers: { contours: { levels: {} } } })
      : id.startsWith('shape-')
        ? look({ scale: { palette: 'berlin' }, layers: { contours: { threshold: {}, levels: {} } } })
        : base;
}
/** A Flow scene that opens on its Speed view: bright where it runs fast, with ribbons drifting along. */
function speedLook(): Look {
  const speed: QuantityRef = { from: 'view', derive: [{ op: 'magnitude' }] };
  return {
    layers: [
      { kind: 'field', quantity: speed, draw: 'palette' },
      { kind: 'ribbons', quantity: { from: 'view' }, follow: 'true', count: 1400, swirl: 0 },
    ],
    scales: [{ quantity: speed, palette: 'viridis', colorRange: 'field' }],
    frame: { objects: 'skins', readout: true },
  };
}
/** A complex scene's own Look: phase colours dimmed by density, brightness over `weightBounds` unless it fits them. */
export function phaseLook(
  weightBounds: readonly [number, number],
  weightFit: boolean,
  patch: LookPatch = {},
): Look {
  const phase = { from: 'view', derive: [{ op: 'phase' }] } as const;
  return patchLook(
    {
      layers: [{ kind: 'field', quantity: phase, draw: 'cyclic' }],
      scales: [{ quantity: phase, weightBounds, ...(weightFit ? {} : { weightFit: false }) }],
      frame: { readout: true },
    },
    patch,
  );
}

/**
 * The scene opens on its own views (fx-4udlg): `extraObjects` joins the scene beside its group, and
 * `views` follow A, each with its own output and Look. A carried preset `lookId` is rebuilt for the scene on load,
 * so A names `recommended` (the scene's Look) rather than the plain preset `recipe` stamps.
 */
function withCarriedViews(
  scene: FieldScene,
  extraObjects: readonly FieldObjectDefinition[],
  views: readonly (ViewQuantities & Pick<WorkspaceView, 'lookId'> & Partial<Pick<WorkspaceView, 'look'>>)[],
): FieldScene {
  const { root } = scene.document,
    { workspace } = scene,
    a = { ...workspace.viewState.views[0], lookId: 'recommended' };
  return {
    carriesViews: true,
    document: {
      ...scene.document,
      root: {
        ...root,
        children: [...root.children, ...extraObjects],
      },
    },
    workspace: {
      ...workspace,
      viewState: {
        ...workspace.viewState,
        views: [a, ...views.map((view, index) => ({ ...a, ...view, id: index + 1 }))],
      },
    },
  };
}

/** A native prescribed vortex with ribbons riding its velocity, and its actual speed magnitude output. */
export function createFlowVortexScene(seed = 17): FieldScene {
  validateSeed(seed);
  const flow: FieldObjectDefinition = {
    ...scalarObjectDefaults('vortex-flow'),
    name: 'Vortex velocity',
    frame: { ...identityFrame },
    motion: { mode: 'still' },
    kind: 'vector-field',
    producer: { kind: 'velocity', kernel: 'vortex', strength: 1.2, scale: 0.9, seed: 17 },
  };
  const scalarAggregate = group('vortex-speed', 'Vortex speed', [flow], {
    kind: 'scalar',
    method: 'sum',
    units: 'world/scene-second',
    gain: 1,
    offset: 0,
    childOutputs: {
      [flow.id]: { output: 'velocity', derive: [{ op: 'magnitude' }] },
    },
  });
  return recipe(
    'field-vortex',
    seed,
    scalarAggregate,
    viewQuantities({ object: flow.id, output: 'velocity', meaning: 'velocity' }),
    [flow.id],
    speedLook(),
  );
}

/** A stationary seeded curl-noise velocity field, shown by its speed and ribbons moving with it. */
export function createFlowCurlCurrentsScene(seed = 17): FieldScene {
  validateSeed(seed);
  const flow: FieldObjectDefinition = {
    ...scalarObjectDefaults('curl-currents-flow'),
    name: 'Curl-current velocity',
    frame: { ...identityFrame },
    motion: { mode: 'still' },
    kind: 'vector-field',
    producer: { kind: 'velocity', kernel: 'curl', strength: 1.1, scale: 0.58, seed },
  };
  const speed = group('curl-currents-speed', 'Curl-current speed', [flow], {
    kind: 'scalar',
    method: 'sum',
    units: 'world/scene-second',
    gain: 1,
    offset: 0,
    childOutputs: {
      [flow.id]: { output: 'velocity', derive: [{ op: 'magnitude' }] },
    },
  });
  return recipe(
    'flow-curl-currents',
    seed,
    speed,
    viewQuantities({ object: flow.id, output: 'velocity', meaning: 'velocity' }),
    [flow.id],
    speedLook(),
  );
}

/** Uniform flow plus a matched doublet: exact potential flow outside the cylinder. */
export function createFlowCylinderScene(seed = 17): FieldScene {
  validateSeed(seed);
  const strength = 0.74,
    coreRadius = 0.23;
  const uniform: FieldObjectDefinition = {
      ...scalarObjectDefaults('cylinder-uniform'),
      name: 'Uniform flow',
      frame: { ...identityFrame },
      motion: { mode: 'still' },
      kind: 'vector-field',
      producer: { kind: 'velocity', kernel: 'uniform', strength, scale: 1, seed: 17 },
    },
    doublet: FieldObjectDefinition = {
      ...scalarObjectDefaults('cylinder-doublet'),
      name: 'Cylinder doublet',
      frame: { ...identityFrame },
      motion: { mode: 'still' },
      kind: 'vector-field',
      producer: { kind: 'velocity', kernel: 'doublet', strength, scale: 2 * coreRadius, seed: 17 },
    },
    flow = group('cylinder-flow', 'Potential flow around a cylinder', [uniform, doublet], {
      kind: 'velocity-sum',
    }),
    // Inside the circle the formula goes on running, where nothing could flow: a disc covers it.
    core: FieldObjectDefinition = {
      ...shape(
        'cylinder-core',
        'Cylinder',
        { x: 0.5, y: 0.5, size: coreRadius, rotation: 0 },
        { kind: 'shape', shape: 'circle' },
      ),
      appearance: 'metal-plate',
    };
  return sceneRecipe(
    'flow-cylinder',
    seed,
    [flow, core],
    null,
    viewQuantities({ object: flow.id, output: 'velocity', meaning: 'velocity' }),
    [flow.id],
    speedLook(),
  );
}

/** An electron cloud and a house open in the round, where their shape shows; Tilt goes to the flat picture. */
const inTheRound = (scene: FieldScene): FieldScene => ({
  ...scene,
  workspace: {
    ...scene.workspace,
    camera: { ...scene.workspace.camera, tilt: sceneTilt(scene.workspace) },
  },
});

/** A normalized 1s/2p coherent orbital superposition whose relative phase evolves with scene time. */
export function createCoherentOrbitalScene(seed = 17): FieldScene {
  validateSeed(seed);
  const superposition = group(
    'orbital-superposition',
    'Moving 1s + 2p orbital superposition',
    [
      {
        ...scalarObjectDefaults('orbital-wavefunction'),
        name: '1s + 2p wavefunction',
        frame: { ...identityFrame },
        motion: { mode: 'still' },
        kind: 'complex-field',
        producer: {
          kind: 'orbital',
          terms: [
            { n: 1, l: 0, m: 0, coefficient: [0.2, 0] },
            { n: 2, l: 1, m: 1, coefficient: [0, Math.sqrt(0.96)] },
          ],
          slice: { ...defaultOrbitalSlice, bohrPerLocalUnit: 5 },
          orientation: copyAxes(identityOrbitalOrientation),
          modelTimeRate: 1,
        },
      },
    ],
    { kind: 'coherent-amplitude', units: 'a0^-3/2' },
  );
  const scalarAggregate = group('orbital-density', 'Orbital probability density', [superposition], {
    kind: 'scalar',
    method: 'sum',
    units: 'a0^-3',
    gain: 1,
    offset: 0,
    childOutputs: {
      [superposition.id]: {
        output: 'amplitude',
        derive: [{ op: 'density' }],
      },
    },
  });
  return inTheRound(
    recipe(
      'orbital-superposition',
      seed,
      scalarAggregate,
      // Fit follows the density's range; the typed bounds, the normalized 1s component's density at the nucleus,
      // are a readable intensity reference when fit is off.
      viewQuantities({ object: superposition.id, output: 'amplitude' }),
      ['orbital-wavefunction'],
      // Fit follows the density's range; the typed bounds, the normalized 1s component's density at the nucleus,
      // are a readable intensity reference when fit is off.
      phaseLook([0, 0.04 / Math.PI], true),
    ),
  );
}

/** A normalized 2p/3d/4f coherent superposition whose three energies reshape the cloud during ordinary playback. */
export function createOrbitalBeatScene(seed = 17): FieldScene {
  validateSeed(seed);
  const coefficientNorm = Math.hypot(1, 3, 6.4);
  const [twoPWeight, threeDWeight, fourFWeight] = [
    1 / coefficientNorm,
    3 / coefficientNorm,
    6.4 / coefficientNorm,
  ];
  const superposition = group(
    'orbital-beat',
    '2p + 3d + 4f wavefunction',
    [
      {
        ...scalarObjectDefaults('orbital-beat-wavefunction'),
        name: '2p + 3d + 4f wavefunction',
        frame: { ...identityFrame },
        motion: { mode: 'still' },
        kind: 'complex-field',
        producer: {
          kind: 'orbital',
          terms: [
            { n: 2, l: 1, m: 1, coefficient: [twoPWeight, 0] },
            { n: 3, l: 2, m: 2, coefficient: [threeDWeight, 0] },
            { n: 4, l: 3, m: 3, coefficient: [fourFWeight, 0] },
          ],
          // These weights balance the 2p, 3d and 4f slice-density peaks; 64 a0 per unit keeps the 4f tail in view.
          slice: { ...defaultOrbitalSlice, bohrPerLocalUnit: 64 },
          orientation: copyAxes(identityOrbitalOrientation),
          // Accelerated model time keeps the slowest beat visible at Speed 1.
          modelTimeRate: 24,
        },
      },
    ],
    { kind: 'coherent-amplitude', units: 'a0^-3/2' },
  );
  const scalarAggregate = group('orbital-beat-density', 'Orbital probability density', [superposition], {
    kind: 'scalar',
    method: 'sum',
    units: 'a0^-3',
    gain: 1,
    offset: 0,
    childOutputs: {
      [superposition.id]: {
        output: 'amplitude',
        derive: [{ op: 'density' }],
      },
    },
  });
  return inTheRound(
    recipe(
      'orbital-beat',
      seed,
      scalarAggregate,
      viewQuantities({ object: superposition.id, output: 'amplitude' }),
      ['orbital-beat-wavefunction'],
      phaseLook([0, 0.04 / Math.PI], true),
    ),
  );
}

/**
 * Three Ideal plane waves at 120 degrees in one coherent group. Their sum vanishes on a hexagonal lattice of
 * points where the phase winds alternately + and -; turning one wave moves the lattice.
 */
export function createOpticalVorticesScene(seed = 17): FieldScene {
  validateSeed(seed);
  const sources = sourceGroup(
    'optical-vortices-waves',
    'Plane waves',
    [0, 1, 2].map((i) => ({
      id: `wave-${i + 1}`,
      name: `Plane wave ${i + 1}`,
      x: 0.5,
      y: 0.5,
      rotation: (i * 2 * Math.PI) / 3,
      producer: {
        kind: 'complex-wave' as const,
        geometry: 'plane' as const,
        coefficient: [0.2, 0] as const,
        wavenumber: opticalVortexWavenumber,
        angularFrequency: 2 * Math.PI * 0.5,
      },
    })),
  );
  const scalarAggregate = group('optical-vortices-density', 'Intensity', [sources], {
    kind: 'scalar',
    method: 'sum',
    units: 'dimensionless',
    gain: 1,
    offset: 0,
    childOutputs: {
      [sources.id]: { output: 'amplitude', derive: [{ op: 'density' }] },
    },
  });
  return recipe(
    'optical-vortices',
    seed,
    scalarAggregate,
    viewQuantities({ object: sources.id, output: 'amplitude' }),
    ['wave-1', 'wave-2', 'wave-3'],
    phaseLook([0, 0.36], false, { layers: { analysis: { phaseSingularities: true } } }),
  );
}
/** Radians per world unit of the three waves; same-sign vortices sit 4π/(3k) = 1/12 of the scene apart. */
export const opticalVortexWavenumber = 2 * Math.PI * 8;

const singleOrbitals = {
  // E₃ = −1/18 hartree, so the lobes turn at 18/36 = 0.5 rad per scene second.
  'orbital-signed': { state: '3d', n: 3, l: 2, m: 2, bohr: 28, rate: 18, peak: 0.02 },
  // One round of the phase takes 13 seconds.
  'orbital-4d': { state: '4d', n: 4, l: 2, m: 0, bohr: 50, rate: 16, peak: 0.01 },
  'orbital-4s': { state: '4s', n: 4, l: 0, m: 0, bohr: 50, rate: 16, peak: 0.004 },
};
type SingleOrbitalSceneId = keyof typeof singleOrbitals;

/**
 * A 3d (m = 2) eigenstate's signed amplitude Re(ψ·e^(−iθ)) ∝ cos(2φ − Et − θ): four lobes of alternating sign
 * that turn at E/2 as its phase advances; the view's Reference phase θ turns them by hand.
 */
export function createSignedOrbitalScene(seed = 17, id: SingleOrbitalSceneId = 'orbital-signed'): FieldScene {
  validateSeed(seed);
  const { state, n, l, m, bohr, rate, peak } = singleOrbitals[id];
  const orbital = group(
    'orbital-3d',
    `${state} orbital`,
    [
      {
        ...scalarObjectDefaults('orbital-3d-wavefunction'),
        name: `${state} (m = ${m}) wavefunction`,
        frame: { ...identityFrame },
        motion: { mode: 'still' },
        kind: 'complex-field',
        producer: {
          kind: 'orbital',
          terms: [{ n, l, m, coefficient: [1, 0] }],
          slice: { ...defaultOrbitalSlice, bohrPerLocalUnit: bohr },
          orientation: copyAxes(identityOrbitalOrientation),
          modelTimeRate: rate,
        },
      },
    ],
    { kind: 'coherent-amplitude', units: 'a0^-3/2' },
  );
  const signed = [{ op: 'signed-amplitude', referencePhase: 0 }] as const;
  const scalarAggregate = group('orbital-3d-signed', `${state} orbital signed amplitude`, [orbital], {
    kind: 'scalar',
    method: 'sum',
    units: 'a0^-3/2',
    gain: 1,
    offset: 0,
    childOutputs: { [orbital.id]: { output: 'amplitude', derive: signed } },
  });
  const scene = recipe(
    id,
    seed,
    scalarAggregate,
    // The view reads the orbital's own amplitude, so the Field tab offers its Reference phase.
    viewQuantities(
      { object: orbital.id, output: 'amplitude', derive: signed },
      { ...defaultScalarPolicy(), threshold: 0, autoRule: 'zero', bounds: { min: -peak, max: peak } },
    ),
    ['orbital-3d-wavefunction'],
    recommendedFieldLook(id),
  );
  return id === 'orbital-signed' ? scene : inTheRound(scene);
}

type BondingSceneId = 'orbital-bonding' | 'orbital-antibonding';
const bondNucleus = (key: 'a' | 'b', x: number, coefficient: number): FieldObjectDefinition => ({
  ...scalarObjectDefaults(`bond-${key}`),
  name: `1s on nucleus ${key.toUpperCase()}`,
  frame: { x, y: 0.5, size: 1, rotation: 0 },
  motion: { mode: 'still' },
  kind: 'complex-field',
  producer: {
    kind: 'orbital',
    terms: [{ n: 1, l: 0, m: 0, coefficient: [coefficient, 0] }],
    slice: { ...defaultOrbitalSlice, bohrPerLocalUnit: 5 },
    orientation: copyAxes(identityOrbitalOrientation),
    modelTimeRate: 1,
  },
});

/**
 * Two hydrogen 1s orbitals 1.5 a0 apart, summed as amplitudes and shown as density |ψA ± ψB|²: in phase the charge
 * piles between the nuclei, out of phase a node opens there. Drag a nucleus, or flip the second coefficient's sign.
 */
export function createBondingScene(id: BondingSceneId, seed = 17): FieldScene {
  validateSeed(seed);
  const sign = id === 'orbital-bonding' ? 1 : -1;
  const orbitals = group(
    'bond-orbitals',
    'Two 1s orbitals',
    [bondNucleus('a', 0.35, 1), bondNucleus('b', 0.65, sign)],
    { kind: 'coherent-amplitude', units: 'a0^-3/2' },
  );
  const scalarAggregate = group('bond-density', 'Bond probability density', [orbitals], {
    kind: 'scalar',
    method: 'sum',
    units: 'a0^-3',
    gain: 1,
    offset: 0,
    childOutputs: { [orbitals.id]: { output: 'amplitude', derive: [{ op: 'density' }] } },
  });
  return inTheRound(
    recipe(
      id,
      seed,
      scalarAggregate,
      // The in-phase peak at a nucleus is (1 + e^-1.5)² / π ≈ 0.48 a0^-3.
      viewQuantities(
        { object: scalarAggregate.id, output: 'value' },
        { ...defaultScalarPolicy(), bounds: { min: 0, max: 0.5 } },
      ),
      ['bond-a', 'bond-b'],
      recommendedFieldLook(id),
    ),
  );
}

type WaveSceneId = Exclude<
  FieldSceneId,
  | `paint-${(typeof paintedPatterns)[number]['id']}`
  | 'field-vortex'
  | 'flow-curl-currents'
  | 'flow-cylinder'
  | 'orbital-superposition'
  | 'orbital-beat'
  | SingleOrbitalSceneId
  | 'optical-vortices'
  | BondingSceneId
  | 'shape-union'
  | 'shape-depth'
  | 'shape-lens-crescent'
  | 'shape-jelly'
  | 'shape-liquid-drops'
  | GridSceneId
  | OpticalRingSceneId
  | PhotonicCrystalSceneId
  | ReactionSceneId
  | HeatSceneId
  | WaterSceneId
  | SplashSceneId
  | LiquidSceneId
  | FluidSceneId
  | QuantumSceneId
  | LightSceneId
  | GasSceneId
  | GasDynamicsSceneId
  | 'grid-poisson-capacitor'
  | PoissonExampleSceneId
  | GrowthSceneId
  | CreatureSceneId
  | WindSceneId
  | VesselSceneId
  | PistonSceneId
  | CitySceneId
  | BridgeSceneId
  | TowerSceneId
  | TornadoSceneId
  | AvalancheSceneId
  | TreeSceneId
  | StringsSceneId
  | GlassSceneId
  | WineSceneId
  | DropSceneId
  | PlasticSceneId
  | MotorSceneId
  | StirlingSceneId
  | PetrolSceneId
  | TokamakSceneId
  | BuildingSceneId
  | HeatPumpSceneId
  | SandSceneId
  | CloudChamberSceneId
  | ShipSceneId
  | MagnetSceneId
  | NuclearSceneId
  | typeof thunderSceneId
  | RadarSceneId
  | HarbourSceneId
  | RainSceneId
  | QuakeSceneId
  | FaultSceneId
  | SteamSceneId
  | MachineRoomSceneId
  | SolarWindSceneId
  | SpinSceneId
  | RutherfordSceneId
  | GravitySceneId
  | CausticsSceneId
  | CrystalSceneId
>;
type GridSceneId =
  | 'grid-paint-wall'
  | 'grid-double-slit'
  | 'grid-glass-lens'
  | 'grid-whispering-gallery'
  | 'grid-zone-plate'
  | 'grid-fibre'
  | 'grid-prism-gap-narrow'
  | 'grid-prism-gap-wide'
  | 'grid-sound-open-air'
  | 'grid-sound-two-speakers'
  | 'grid-optical-half-adder'
  | typeof directionalCouplerSceneId
  | typeof opticalTwoBitAdderSceneId
  | 'grid-lensing'
  | 'grid-lensing-point'
  | 'grid-lensing-binary'
  | 'grid-slit-row'
  | 'grid-thin-film-bare'
  | 'grid-thin-film-coated'
  | 'grid-mach-zehnder'
  | typeof machZehnderPhaseSwitchSceneId;
type WaterSceneId = SeaSceneId;
type ReactionSceneId =
  | 'grid-heat-insulator'
  | 'grid-heat-contact'
  | 'grid-barkley-spiral'
  | 'grid-gray-scott-coral'
  | 'grid-smoothlife-blobs'
  | 'grid-oil-and-water';
type FluidSceneId =
  | 'grid-fluid-campfire'
  | 'grid-fluid-room'
  | 'grid-fluid-cylinder'
  | 'grid-fluid-splitter'
  | 'grid-fluid-heater';
type QuantumSceneId =
  | 'quantum-tunnel'
  | 'quantum-double-slit'
  | 'quantum-hits'
  | 'quantum-trap'
  | 'quantum-scars'
  | 'quantum-flux-slit';
type GasSceneId = 'grid-gas-box';
type GasDynamicsSceneId =
  | typeof tubeSceneId
  | typeof blastSceneId
  | typeof districtSceneId
  | typeof bulletSceneId
  | typeof boomSceneId
  | typeof bubbleSceneId;
type RutherfordSceneId = 'gravity-rutherford';
type GravitySceneId =
  | 'gravity-solar-system'
  | 'gravity-binary-stars'
  | 'gravity-two-galaxies'
  | 'gravity-tidal-breakup'
  | 'gravity-figure-eight'
  | 'gravity-slingshot'
  | 'gravity-lagrange'
  | 'gravity-sandbox';
type CausticsSceneId = 'caustics-pool' | 'caustics-lens';
type SpinSceneId = 'spin-curie' | 'spin-hysteresis' | 'spin-kt';
type Member = Readonly<{
  id: string;
  name: string;
  x: number;
  y: number;
  rotation?: number;
  orbit?: OrbitPath;
  producer: ComplexProducer;
  appearance?: 'emitter-device' | 'pool-drip' | 'antenna' | 'speaker';
}>;

const emitter = (frequency: number, patch: Partial<EmitterProducer> = {}): EmitterProducer => ({
  kind: 'emitter',
  waveform: { kind: 'steady' },
  frequency,
  amplitude: [0.25, 0],
  phaseRate: 0,
  start: 0,
  detail: defaultEmitterDetail,
  ...patch,
});
/** Cycles per scene second for a wavelength in world units. */
const frequencyFor = (wavelength: number) => openSpaceSpeed / wavelength;

/** The members as one coherent group, the group an exact view shows and a wave grid's emitters role binds. */
function sourceGroup(id: string, name: string, members: readonly Member[]): FieldGroupDefinition {
  return group(
    id,
    name,
    members.map((member) => ({
      ...scalarObjectDefaults(member.id),
      name: member.name,
      frame: { x: member.x, y: member.y, size: 1, rotation: member.rotation ?? 0 },
      motion: member.orbit ? { mode: 'orbit' as const } : { mode: 'still' as const },
      kind: 'complex-field' as const,
      ...(member.orbit && { orbit: member.orbit }),
      producer: member.producer,
      ...(member.appearance && { appearance: member.appearance }),
    })),
    { kind: 'coherent-amplitude', units: 'dimensionless' },
  );
}

/**
 * Open-space wave scenes: coherent members summed as amplitudes, shown as the signed real part (moving crests) or
 * the density |u|² (coverage, where interference leaves its dead spots). No grid: emitters show their exact field.
 */
/** A scene with a microphone that can be dragged; it is heard from there. */
function withMicrophone(scene: FieldScene, { x, y }: Readonly<{ x: number; y: number }>): FieldScene {
  const { root } = scene.document;
  return {
    ...scene,
    document: { ...scene.document, root: { ...root, children: [...root.children, microphoneAt(x, y)] } },
  };
}

/** Says where someone listens to the waves of a scene (runtime/tone-ear.ts). */
const microphone = (point: Readonly<{ x: number; y: number }>): readonly SceneCallout[] => [
  { id: 'microphone', text: 'Microphone', anchor: { kind: 'world', point } },
];

/** Crests that glow on dark water: a little below zero is as dark as it gets, so still water is dark too. */
const glowing = (peak: number): LookPatch => ({
  scale: { palette: 'deep-sea', colorRange: 'fixed', fixedBounds: { min: -peak / 8, max: peak } },
});
/** How the open-space scenes differ from the plain Waves view; the numbers are set by eye from each scene's own crests. */
const openWaveLooks: Partial<Record<WaveSceneId, LookPatch>> = {
  // Bright is good signal; the dead spots stay dark while most of the room is well above them.
  'wifi-dead-spots': {
    scale: {
      palette: 'inferno',
      colorRange: 'fixed',
      fixedBounds: { min: 0, max: 0.16 },
      mapping: 'gamma',
      gamma: 0.5,
    },
  },
  'wave-pulses': glowing(0.25),
  'wave-two-slits': glowing(0.32),
  'wave-grating': glowing(0.2),
  'wave-doppler': { scale: { colorRange: 'fixed', fixedBounds: { min: -0.2, max: 0.2 } } },
};

function waveScene(
  id: WaveSceneId,
  seed: number,
  members: readonly Member[],
  show: 'signed' | 'density',
  heard?: Readonly<{ x: number; y: number }>,
): FieldScene {
  validateSeed(seed);
  const name = fieldScenePresets.find((preset) => preset.id === id)!.name;
  const sources = sourceGroup(`${id}-sources`, 'Sources', members);
  const scalarAggregate = group(`${id}-view`, name, [sources], {
    kind: 'scalar',
    method: 'sum',
    units: 'dimensionless',
    gain: 1,
    offset: 0,
    childOutputs: {
      [sources.id]: {
        output: 'amplitude',
        derive: show === 'signed' ? [{ op: 'signed-amplitude', referencePhase: 0 }] : [{ op: 'density' }],
      },
    },
  });
  const look = recommendedFieldLook(id);
  const scene = recipe(
    id,
    seed,
    scalarAggregate,
    viewQuantities(
      { object: scalarAggregate.id, output: 'value' },
      {
        ...defaultScalarPolicy(),
        bounds: show === 'signed' ? { min: -0.5, max: 0.5 } : { min: 0, max: 0.25 },
      },
    ),
    members.map((member) => member.id),
    patchLook(look, openWaveLooks[id] ?? {}),
  );
  return heard ? { ...scene, document: { ...scene.document, callouts: microphone(heard) } } : scene;
}

/** A line of coherent emitters along y through x, spaced by `spacing`, centred on the view. */
function emitterLine(
  prefix: string,
  count: number,
  x: number,
  spacing: number,
  producer: (n: number) => EmitterProducer,
) {
  return Array.from({ length: count }, (_, n) => ({
    id: `${prefix}-${n + 1}`,
    name: `Element ${n + 1}`,
    x,
    y: 0.5 + (n - (count - 1) / 2) * spacing,
    producer: producer(n),
  }));
}

export function createWaveScene(id: WaveSceneId, seed = 17): FieldScene {
  const wavelength = 0.08,
    f = frequencyFor(wavelength);
  switch (id) {
    case 'wifi-router': {
      // The exact view (A) beside a wave grid the router drives (B): the grid starts at rest and its front lags the
      // exact field until it has crossed the view.
      const scene = waveScene(
        id,
        seed,
        [
          {
            id: 'router',
            name: 'Router',
            x: 0.5,
            y: 0.5,
            producer: emitter(f),
            appearance: 'emitter-device',
          },
        ],
        'signed',
      );
      const grid: FieldObjectDefinition = {
        ...scalarObjectDefaults(`${id}-grid`),
        name: 'Wave grid',
        motion: { mode: 'still' },
        kind: 'grid',
        grid: {
          ...defaultGridDefinition('wave'),
          edges: 'open',
          inputs: { emitters: { object: `${id}-sources`, mapping: {} } },
        },
      };
      const exact = scene.workspace.viewState.views[0];
      return withCarriedViews(
        scene,
        [grid],
        [
          {
            // The same signed range, so both views read one colour scale.
            ...viewQuantities({ object: grid.id, output: 'value' }, subjectPolicy(exact)),
            lookId: 'recommended',
          },
        ],
      );
    }
    case 'wifi-dead-spots': {
      const scene = waveScene(
        id,
        seed,
        [
          {
            id: 'router-a',
            name: 'Router A',
            x: 0.35,
            y: 0.45,
            producer: emitter(f),
            appearance: 'emitter-device',
          },
          {
            id: 'router-b',
            name: 'Router B',
            x: 0.62,
            y: 0.58,
            producer: emitter(f),
            appearance: 'emitter-device',
          },
        ],
        'density',
      );
      const { workspace } = scene;
      const coverage = workspace.viewState.views[0];
      const signedBounds = { min: -0.5, max: 0.5 };
      return withCarriedViews(
        {
          ...scene,
          workspace: {
            ...workspace,
            viewState: {
              ...workspace.viewState,
              views: [
                {
                  ...coverage,
                  ...viewQuantities(
                    {
                      object: `${id}-sources`,
                      output: 'amplitude',
                      derive: [{ op: 'signed-amplitude', referencePhase: 0 }],
                    },
                    { ...defaultScalarPolicy(), bounds: signedBounds },
                  ),
                  look: patchLook(coverage.look, {
                    scale: {
                      palette: 'berlin',
                      colorRange: 'fixed',
                      fixedBounds: signedBounds,
                      mapping: undefined,
                      gamma: undefined,
                    },
                  }),
                },
              ],
            },
          },
        },
        [],
        [{ ...coverage, lookId: 'custom' }],
      );
    }
    case 'wave-pulses':
      return waveScene(
        id,
        seed,
        [
          {
            id: 'pulse',
            name: 'Smooth pulse',
            x: 0.3,
            y: 0.35,
            producer: emitter(f, {
              waveform: { kind: 'pulse', repeat: 10 },
              start: 0.5,
              amplitude: [0.6, 0],
            }),
          },
          {
            id: 'burst',
            name: 'Burst',
            x: 0.7,
            y: 0.4,
            producer: emitter(f, {
              waveform: { kind: 'burst', cycles: 4, repeat: 10 },
              start: 1.5,
              amplitude: [0.4, 0],
            }),
          },
          {
            id: 'chirp',
            name: 'Chirp',
            x: 0.5,
            y: 0.7,
            producer: emitter(f / 2, {
              waveform: { kind: 'chirp', endFrequency: 1.5 * f, duration: 3, repeat: 10 },
              start: 3,
              amplitude: [0.4, 0],
            }),
          },
        ],
        'signed',
      );
    case 'wave-two-slits':
      // Each slit is its own coherent source, as a slit narrower than the wavelength radiates.
      return waveScene(
        id,
        seed,
        emitterLine('slit', 2, 0.15, 4 * wavelength, () => emitter(f)),
        'signed',
      );
    case 'wave-grating': {
      const scene = waveScene(
        id,
        seed,
        emitterLine('line', 9, 0.15, 2.5 * wavelength, () => emitter(f, { amplitude: [0.12, 0] })),
        'signed',
      );
      return { ...scene, workspace: { ...scene.workspace, camera: { x: 0.46, y: 0.53, zoom: 0.4 } } };
    }
    case 'wave-beam-steering':
      // Neighbours drift apart in phase at a steady rate, so the beam sweeps; half-wavelength spacing keeps one beam.
      return waveScene(
        id,
        seed,
        emitterLine('antenna', 8, 0.2, wavelength / 2, (n) =>
          emitter(f, { amplitude: [0.1, 0], phaseRate: 0.25 * (n - 3.5) }),
        ).map((member) => ({ ...member, appearance: 'antenna' as const })),
        'signed',
      );
    case 'wave-doppler': {
      // 0.12 world units/s is below half c0=0.25; the wide ellipse leaves a long, nearly straight emitting trail.
      const orbit: OrbitPath = {
          cx: 0.5,
          cy: 0.5,
          rx: 0.3,
          ry: 0.035,
          angle: 0,
          phase: -Math.PI / 2,
          speed: 0.4,
        },
        start = orbitalPosition(orbit),
        dopplerWavelength = 0.06;
      const scene = waveScene(
        id,
        seed,
        [
          {
            id: 'moving-emitter',
            name: 'Moving speaker',
            appearance: 'speaker',
            x: start.x,
            y: start.y,
            orbit,
            producer: emitter(frequencyFor(dopplerWavelength), { amplitude: [0.2, 0] }),
          },
        ],
        'signed',
      );
      return withMicrophone(scene, toneMicrophones.passing);
    }
    case 'wave-chladni': {
      // The idealized plate mode cos(mπx)cos(nπy) − cos(nπx)cos(mπy) from Ideal plane waves, four per product; sand
      // gathers on its nodal lines, the dark curves of the density.
      const [m, n] = [3, 5],
        k = Math.PI * Math.hypot(m, n),
        angles = [Math.atan2(n, m), Math.atan2(m, n)];
      const members = angles.flatMap((angle, product) =>
        [angle, -angle, Math.PI + angle, Math.PI - angle].map((rotation, i) => ({
          id: `plane-${product + 1}-${i + 1}`,
          name: `Plane wave ${product * 4 + i + 1}`,
          x: 0.5,
          y: 0.5,
          rotation,
          producer: {
            kind: 'complex-wave' as const,
            geometry: 'plane' as const,
            coefficient: [product === 0 ? 0.25 : -0.25, 0] as const,
            wavenumber: k,
            angularFrequency: 2 * Math.PI * 0.5,
          },
        })),
      );
      return waveScene(id, seed, members, 'signed', { x: 0.5, y: 0.9 });
    }
  }
}

function shape(
  id: string,
  name: string,
  frame: Readonly<{ x: number; y: number; size: number; rotation: number }>,
  producer: ShapeProducer,
  gain = 1,
): FieldObjectDefinition {
  return {
    ...scalarObjectDefaults(id),
    name,
    frame: { ...frame },
    motion: { mode: 'still' },
    kind: 'field',
    gain,
    offset: 0,
    producer,
  };
}

/** Two circles rounded into one by a smooth union, and a box too far away to blend, filled at depth 0. */
export function createShapeUnionScene(seed = 17): FieldScene {
  validateSeed(seed);
  const orbit: OrbitPath = { cx: 0.37, cy: 0.5, rx: 0.2, ry: 0.05, angle: 0, phase: 0, speed: 1.6 };
  const shapes = group(
    'shapes',
    'Shapes',
    [
      shape(
        'circle-a',
        'Circle A',
        { x: 0.42, y: 0.48, size: 0.1, rotation: 0 },
        { kind: 'shape', shape: 'circle' },
      ),
      {
        ...shape(
          'circle-b',
          'Circle B',
          { x: 0.57, y: 0.5, size: 0.07, rotation: 0 },
          { kind: 'shape', shape: 'circle' },
        ),
        motion: { mode: 'orbit' },
        orbit,
      },
      shape(
        'box',
        'Box',
        { x: 0.52, y: 0.75, size: 0.05, rotation: 0.4 },
        { kind: 'shape', shape: 'box', aspect: 1.6 },
      ),
    ],
    {
      kind: 'scalar',
      method: 'union',
      units: 'world',
      gain: 1,
      offset: 0,
      blend: { width: 0.03, profile: 'cubic' },
    },
  );
  return shapeScene('shape-union', seed, shapes);
}

/** A smooth heart, a notched Cut, and a directly selectable exact circle. */
export function createShapesScene(seed = 17): FieldScene {
  validateSeed(seed);
  const circle = (id: string, name: string, x: number, y: number, size: number) =>
    shape(id, name, { x, y, size, rotation: 0 }, { kind: 'shape', shape: 'circle' });
  const shapeGroup = (
    id: string,
    name: string,
    children: readonly FieldObjectDefinition[],
    method: 'union' | 'cut',
    width: number,
  ) =>
    group(id, name, children, {
      kind: 'scalar',
      method,
      units: 'world',
      gain: 1,
      offset: 0,
      blend: { width, profile: 'cubic' },
    });
  const heart = shapeGroup(
    'heart',
    'Heart',
    [
      circle('heart-left', 'Left lobe', 0.235, 0.405, 0.085),
      circle('heart-right', 'Right lobe', 0.365, 0.405, 0.085),
      shape(
        'heart-point',
        'Point',
        { x: 0.3, y: 0.49, size: 0.115, rotation: Math.PI / 4 },
        { kind: 'shape', shape: 'box', aspect: 1 },
      ),
    ],
    'union',
    0.022,
  );
  const notch = shapeGroup(
    'notch',
    'Cut notch',
    [
      circle('notch-base', 'Base', 0.59, 0.52, 0.085),
      shape(
        'notch-cutter',
        'Cutter',
        { x: 0.647, y: 0.466, size: 0.055, rotation: -0.2 },
        { kind: 'shape', shape: 'box', aspect: 0.55 },
      ),
    ],
    'cut',
    0.012,
  );
  const shapes = group(
    'shapes',
    'Shapes',
    [heart, notch, circle('exact-circle', 'Circle', 0.83, 0.51, 0.09)],
    {
      kind: 'scalar',
      method: 'union',
      units: 'world',
      gain: 1,
      offset: 0,
      blend: { width: 0, profile: 'cubic' },
    },
  );
  const look = patchLook(recommendedFieldLook('shape-depth'), {
    frame: { legend: true },
    layers: { field: { relief: { strength: 0.35 } } },
  });
  const scene = shapeScene('shape-depth', seed, shapes, look);
  return {
    ...scene,
    workspace: { ...scene.workspace, playback: { ...scene.workspace.playback, playing: false } },
  };
}

/** A world-unit shape group as the view's output: filled at depth 0, depth levels on Berlin. */
function shapeScene(
  id: FieldSceneId,
  seed: number,
  shapes: FieldGroupDefinition,
  look = recommendedFieldLook(id),
  selection: readonly string[] = [],
): FieldScene {
  return recipe(
    id,
    seed,
    shapes,
    viewQuantities(
      { object: shapes.id, output: 'value' },
      { ...defaultScalarPolicy(), threshold: 0, autoRule: 'zero', bounds: { min: -0.1, max: 0.1 } },
    ),
    selection,
    look,
  );
}

/** A single elastic-looking silhouette and rings measured from its moving outline. */
export function createJellyScene(seed = 17): FieldScene {
  validateSeed(seed);
  const id = 'shape-jelly';
  const jelly = group(
    'jelly',
    'Jelly',
    [
      shape(
        'jelly-left',
        'Left lobe',
        { x: 0.43, y: 0.48, size: 0.125, rotation: 0 },
        { kind: 'shape', shape: 'circle' },
      ),
      shape(
        'jelly-right',
        'Right lobe',
        { x: 0.56, y: 0.45, size: 0.11, rotation: 0 },
        { kind: 'shape', shape: 'circle' },
      ),
      shape(
        'jelly-base',
        'Base',
        { x: 0.5, y: 0.56, size: 0.125, rotation: -0.3 },
        { kind: 'shape', shape: 'circle' },
      ),
    ],
    {
      kind: 'scalar',
      method: 'union',
      units: 'world',
      gain: 1,
      offset: 0,
      blend: { width: 0.085, profile: 'circular' },
      warp: { strength: 0.29, scale: 0.27, speed: 1.5 },
    },
  );
  const look = patchLook(recommendedFieldLook(id), {
    frame: { legend: true },
    layers: { contours: { levels: { hidden: true }, rings: { count: 5, spacing: 0.018, glow: 0 } } },
  });
  return shapeScene(id, seed, jelly, look, [jelly.id]);
}

/** Two undamped Gravity circles approach, bounce, and repeatedly form a smooth union. */
export function createLiquidDropsScene(seed = 17): FieldScene {
  validateSeed(seed);
  const id = 'shape-liquid-drops';
  const drops: FieldGroupDefinition = {
    ...group(
      'drops',
      'Drops',
      [
        {
          ...shape(
            'drop-a',
            'Drop A',
            { x: 0.36, y: 0.455, size: 0.09, rotation: 0 },
            { kind: 'shape', shape: 'circle' },
          ),
          motion: { mode: 'inherit' },
          initialVelocity: { x: 0.025, y: 0.008 },
        },
        {
          ...shape(
            'drop-b',
            'Drop B',
            { x: 0.64, y: 0.545, size: 0.09, rotation: 0 },
            { kind: 'shape', shape: 'circle' },
          ),
          motion: { mode: 'inherit' },
          initialVelocity: { x: -0.01, y: -0.004 },
        },
      ],
      {
        kind: 'scalar',
        method: 'union',
        units: 'world',
        gain: 1,
        offset: 0,
        blend: { width: 0.09, profile: 'cubic' },
      },
    ),
    memberMotion: {
      mode: 'gravity',
      settings: { ...defaultMotionSettings, forceStrength: 0.05, damping: 0, collision: 'bounce' },
    },
  };
  const look = patchLook(recommendedFieldLook(id), {
    frame: { legend: true },
    layers: { field: { relief: { strength: 0.35 } } },
  });
  return shapeScene(id, seed, drops, look, [drops.id]);
}

/**
 * A circular-profile Intersection lens breathes beside a Cut Moon. The bite circles close to the Moon's centre
 * for a near-dark phase, then clears it for a full phase. Relief shades the same signed-depth field.
 */
export function createLensCrescentScene(seed = 17): FieldScene {
  validateSeed(seed);
  const circle = (id: string, name: string, x: number, y: number, size: number) =>
    shape(id, name, { x, y, size, rotation: 0 }, { kind: 'shape', shape: 'circle' });
  const lensOrbit: OrbitPath = {
      cx: 0.375,
      cy: 0.5,
      rx: 0.035,
      ry: 0.015,
      angle: 0,
      phase: 0,
      speed: 1.2,
    },
    lensStart = orbitalPosition(lensOrbit),
    movingLensRight: FieldObjectDefinition = {
      ...circle('lens-right', 'Right circle', lensStart.x, lensStart.y, 0.15),
      motion: { mode: 'orbit' },
      orbit: lensOrbit,
    };
  const shapeGroup = (
    id: string,
    name: string,
    children: readonly FieldObjectDefinition[],
    method: 'union' | 'intersection' | 'cut',
    width: number,
  ) =>
    group(id, name, children, {
      kind: 'scalar',
      method,
      units: 'world',
      gain: 1,
      offset: 0,
      blend: { width, profile: 'circular' },
    });
  const orbit: OrbitPath = { cx: 0.75, cy: 0.5, rx: 0.27, ry: 0.02, angle: 1.3, phase: 0.5, speed: 1 };
  const start = orbitalPosition(orbit);
  const bite: FieldObjectDefinition = {
    ...circle('bite', 'Bite', start.x, start.y, 0.115),
    motion: { mode: 'orbit' },
    orbit,
  };
  const shapes = shapeGroup(
    'shapes',
    'Shapes',
    [
      // Where two circles overlap; the blend rounds the lens's two points.
      shapeGroup(
        'lens',
        'Lens',
        [circle('lens-left', 'Left circle', 0.27, 0.5, 0.15), movingLensRight],
        'intersection',
        0.03,
      ),
      // The second circle cuts from the first; the blend rounds the crescent's horns.
      shapeGroup('crescent', 'Moon', [circle('moon', 'Moon', 0.75, 0.5, 0.115), bite], 'cut', 0.03),
    ],
    'union',
    0,
  );
  const look = patchLook(recommendedFieldLook('shape-lens-crescent'), {
    frame: { legend: true },
    layers: { field: { relief: { strength: 0.35 } } },
  });
  return shapeScene('shape-lens-crescent', seed, shapes, look);
}

type GridMedium = Readonly<{
  role: string;
  medium: FieldObjectDefinition;
  mapping: Readonly<Record<string, number>>;
}>;

/**
 * A wave-grid scene (field-experiments.md#grid-foundation, Medium and initial inputs): the grid, its media and
 * its emitter group as siblings under the scene root, each medium bound to its role and the emitters to
 * `emitters`, with open edges so only walls reflect. The view shows the grid's `output`: the wave or its mean-square
 * strength. fx-dshrp's floor plans reuse it.
 */
function gridScene(
  id: GridSceneId | CausticsSceneId,
  seed: number,
  media: readonly GridMedium[],
  members: readonly Member[],
  output: 'value' | 'density',
  // `size` sets the grid's nodes per unit; `colors` fixes the colour range, for a scene whose emitters' near field
  // would otherwise set the fitted one.
  {
    size,
    colors,
    look,
    extent,
    units,
    reference,
    averaging,
    bandWidth,
    emitterAppearance,
    gridAppearance,
    center,
  }: Readonly<{
    size?: number;
    colors?: Readonly<{ min: number; max: number }>;
    look?: LookPatch;
    extent?: Readonly<{ width: number; height: number }>;
    units?: GridDefinition['units'];
    reference?: GridDefinition['reference'];
    averaging?: number;
    bandWidth?: number;
    emitterAppearance?: FieldGroupDefinition['appearance'];
    gridAppearance?: FieldObjectDefinition['appearance'];
    /** The middle of the grid; it lies left of what happens, so that the card covers empty space. */
    center?: Readonly<{ x: number; y: number }>;
  }> = {},
): FieldScene {
  validateSeed(seed);
  const emitters = {
    ...sourceGroup(`${id}-emitters`, 'Emitters', members),
    ...(emitterAppearance && { appearance: emitterAppearance }),
  };
  const defaults = defaultGridDefinition('wave');
  const grid: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name: 'Wave grid',
    ...(gridAppearance && { appearance: gridAppearance }),
    ...(center && { frame: { ...identityFrame, ...center } }),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaults,
      ...(size === undefined ? {} : { size }),
      ...(extent === undefined ? {} : { extent }),
      ...(units === undefined ? {} : { units }),
      ...(reference === undefined ? {} : { reference }),
      params: {
        ...defaults.params,
        ...(averaging === undefined ? {} : { averaging }),
        ...(bandWidth === undefined ? {} : { bandWidth }),
      },
      edges: 'open',
      inputs: {
        ...Object.fromEntries(
          media.map(({ role, medium, mapping }) => [role, { object: medium.id, mapping }]),
        ),
        emitters: { object: emitters.id, mapping: {} },
      },
    },
  };
  return sceneRecipe(
    id,
    seed,
    [grid, ...media.map(({ medium }) => medium), emitters],
    null,
    viewQuantities(
      { object: grid.id, output },
      {
        ...defaultScalarPolicy(),
        bounds: output === 'value' ? { min: -0.5, max: 0.5 } : { min: 0, max: 0.25 },
      },
    ),
    [],
    patchLook(
      patchLook(
        recommendedFieldLook(id),
        colors ? { scale: { colorRange: 'fixed', fixedBounds: { ...colors } } } : {},
      ),
      look ?? {},
    ),
  );
}

function createWhisperingGalleryScene(seed: number): FieldScene {
  const id = 'grid-whispering-gallery';
  const radius = 0.35;
  // Circular scalar TM modes vanish at the wall, so kR = j(m, 1). The first zero of J_12 is 16.69824993.
  // https://dlmf.nist.gov/10.21
  const carrier = (openSpaceSpeed * 16.69824993) / (2 * Math.PI * radius);
  const walls = group(
    'gallery-wall',
    'Circular wall',
    [
      shape(
        'gallery-outer',
        'Outer circle',
        { x: 0.5, y: 0.5, size: 0.395, rotation: 0 },
        { kind: 'shape', shape: 'circle' },
      ),
      shape(
        'gallery-inner',
        'Cavity circle',
        { x: 0.5, y: 0.5, size: radius, rotation: 0 },
        { kind: 'shape', shape: 'circle' },
      ),
    ],
    {
      kind: 'scalar',
      units: 'world',
      method: 'cut',
      gain: 1,
      offset: 0,
      blend: { width: 0, profile: 'cubic' },
    },
  );
  const scene = gridScene(
    id,
    seed,
    [{ role: 'walls', medium: walls, mapping: { level: 0 } }],
    [
      {
        id: 'gallery-drive',
        name: 'Rim source',
        x: 0.5 + 0.83 * radius,
        y: 0.5,
        producer: emitter(carrier, { waveform: { kind: 'burst', cycles: 32 }, amplitude: [0.16, 0] }),
      },
    ],
    'value',
    {
      size: 128,
      extent: { width: 1.625, height: 0.9375 },
      center: { x: 0.3625, y: 0.5 },
      gridAppearance: 'open-space',
      units: 'scaled',
      colors: { min: -0.6, max: 0.6 },
    },
  );
  return {
    ...scene,
    workspace: {
      ...scene.workspace,
      camera: { x: 0.5, y: 0.5, zoom: 0.6 },
      playback: { ...scene.workspace.playback, speed: 4 },
    },
  };
}

/** A wave scene that fills the picture: a grid of about the shape of a 16:9 view. */
const waveWindow = { extent: { width: 1.95, height: 1.08 }, gridAppearance: 'open-space' } as const;
/** Waves drawn like light on dark water. */
const waterLight = { scale: { palette: 'deep-sea' } } as const satisfies LookPatch;

/**
 * Light in glass, drawn as the running wave itself: a crest of `peak` is as bright as it gets, so that nothing burns
 * out, and where there is no light it is nearly black. The strength would hide the crests.
 */
const lightInGlass = (palette: 'inferno' | 'magma', peak: number): LookPatch => {
  const quantity = { from: 'subject-object', output: 'value' } as const;
  return {
    scale: { quantity, palette, colorRange: 'fixed', fixedBounds: { min: -peak / 8, max: peak } },
    layers: { field: { quantity } },
  };
};

/** 2.8 m of air, in about the shape of a 16:9 view. */
const openAirExtent = { width: 2.85, height: 1.58 };

function createOpenAirSoundScene(seed: number): FieldScene {
  const id = 'grid-sound-open-air';
  const speaker = 'open-air-speaker';
  const scene = gridScene(
    id,
    seed,
    [],
    [
      {
        id: speaker,
        name: 'Speaker',
        x: 0.125,
        y: 0.5,
        appearance: 'emitter-device',
        producer: emitter(frequencyFor(0.5), {
          // The next ring leaves as the last one ends, every 3 s on the clock.
          waveform: { kind: 'pulse', repeat: 6 },
          start: 0.5,
        }),
      },
    ],
    'value',
    {
      size: 128,
      extent: openAirExtent,
      units: 'sound',
      gridAppearance: 'open-space',
      colors: { min: -0.35, max: 0.35 },
      look: { scale: { palette: 'berlin' }, layers: { field: { relief: { strength: 0.35 } } } },
    },
  );
  return {
    document: withMicrophone(scene, toneMicrophones.openAir).document,
    workspace: {
      ...scene.workspace,
      camera: { x: 0.5, y: 0.5, zoom: 0.4 },
      playback: { ...scene.workspace.playback, speed: 2 },
    },
  };
}

function createTwoSpeakerSoundScene(seed: number): FieldScene {
  const id = 'grid-sound-two-speakers';
  const speakers = [
    { id: 'left-speaker', name: 'Left speaker', x: 0.25 },
    { id: 'right-speaker', name: 'Right speaker', x: 0.75 },
  ];
  const scene = gridScene(
    id,
    seed,
    [],
    speakers.map((speaker) => ({
      ...speaker,
      y: 0.375,
      appearance: 'emitter-device',
      producer: emitter(frequencyFor(0.5)),
    })),
    'density',
    {
      size: 128,
      extent: openAirExtent,
      units: 'sound',
      gridAppearance: 'open-space',
      colors: { min: 0, max: 0.8 },
      look: { scale: { palette: 'deep-sea' } },
    },
  );
  return {
    document: withMicrophone(scene, toneMicrophones.twoSpeakers).document,
    workspace: {
      ...scene.workspace,
      camera: { x: 0.5, y: 0.5, zoom: 0.4 },
      playback: { ...scene.workspace.playback, speed: 3 },
    },
  };
}

/** Light already in the shape a fibre carries, from a row of emitters across it, outside the picture. */
function fibreLaunch(): Member[] {
  const halfRows = 12;
  const rowSpacing = 0.00625;
  const u = 1.128212;
  const w = 2.380484;
  const profile = Array.from({ length: 2 * halfRows + 1 }, (_, i) => {
    const offset = (i - halfRows) * rowSpacing;
    const distance = Math.abs(offset) / fibre.halfWidth;
    const weight = distance <= 1 ? Math.cos(u * distance) : Math.cos(u) * Math.exp(-w * (distance - 1));
    return { offset, weight };
  });
  const totalWeight = profile.reduce((sum, source) => sum + source.weight, 0);
  return profile.map(({ offset, weight }, i) => ({
    id: `fibre-light-${i}`,
    name: `Light element ${i + 1}`,
    x: -0.3,
    y: fibre.inputY + offset,
    producer: emitter(frequencyFor(0.08), { amplitude: [weight / totalWeight, 0] }),
  }));
}

function createFibreScene(seed: number): FieldScene {
  const glass: FieldObjectDefinition = {
    ...scalarObjectDefaults('fibre-index'),
    name: 'Glass fibre',
    kind: 'field',
    frame: { x: 0.5, y: 0.5, rotation: 0, size: fibre.span },
    motion: { mode: 'still' },
    gain: 1,
    offset: 0,
    producer: fibreGlass(fibreBends.gentle),
  };
  return gridScene(
    'grid-fibre',
    seed,
    [{ role: 'index', medium: glass, mapping: {} }],
    fibreLaunch(),
    'value',
    {
      ...waveWindow,
      units: 'scaled',
      size: 384,
      averaging: 0.25,
      // Light as a glow: a leak shows against the dark.
      colors: { min: -0.1, max: 0.6 },
      look: {
        scale: { palette: 'inferno' },
        layers: {
          contours: { quantity: { object: 'fibre-index', output: 'value' }, threshold: { color: '#9fd4e6' } },
        },
      },
    },
  );
}

function createPrismGapScene(id: 'grid-prism-gap-narrow' | 'grid-prism-gap-wide', seed: number): FieldScene {
  const size = 320;
  const samples = 2 * size + 1;
  const gapCells = id === 'grid-prism-gap-narrow' ? 10 : 40;
  const prismDepth = 250;
  const values = Array.from({ length: samples * samples }, (_, index) => {
    const x = (index % samples) - size;
    const y = Math.abs(Math.floor(index / samples) - size);
    const intoLeft = -x;
    const intoRight = x - gapCells;
    return (intoLeft >= 0 && intoLeft + y <= prismDepth) || (intoRight >= 0 && intoRight + y <= prismDepth)
      ? 0.5
      : 0;
  });
  const medium: FieldObjectDefinition = {
    ...scalarObjectDefaults('prism-index'),
    kind: 'field',
    name: 'Glass prisms',
    frame: { x: 0.5, y: 0.5, size: 2, rotation: 0 },
    appearance: glassAppearance,
    motion: { mode: 'still' },
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples, values },
  };

  // Equal-phase elements along the transverse aperture launch at 55° to the face normal (critical angle 41.8°).
  const angle = (55 * Math.PI) / 180;
  const sourceX = 0.3;
  const sourceY = 0.57 - (0.5 - sourceX) * Math.tan(angle);
  const aperture = Array.from({ length: 17 }, (_, i) => {
    const offset = (i - 8) * 0.02;
    return { offset, weight: Math.exp(-0.5 * (offset / 0.075) ** 2) };
  });
  const weightSum = aperture.reduce((sum, { weight }) => sum + weight, 0);
  // A second row a quarter wavelength behind says the opposite a quarter of a period later: what both send backwards
  // cancels at every colour, and what they send forwards adds up.
  const frequency = frequencyFor(0.1),
    quarter = 0.1 / 1.5 / 4;
  const launch = [0, 1].flatMap((row) =>
    aperture.map(({ offset, weight }, index): Member => ({
      id: row ? `prism-burst-back-${index}` : `prism-burst-${index}`,
      name: `${row ? 'Rear' : 'Front'} pulse element ${index + 1}`,
      x: sourceX - offset * Math.sin(angle) - row * quarter * Math.cos(angle),
      y: sourceY + offset * Math.cos(angle) - row * quarter * Math.sin(angle),
      producer: emitter(frequency, {
        waveform: { kind: 'burst', cycles: 6, repeat: 0 },
        start: row / (4 * frequency),
        amplitude: [((row ? -0.06 : 0.06) * weight) / weightSum, 0],
      }),
    })),
  );
  const scene = gridScene(id, seed, [{ role: 'index', medium, mapping: {} }], launch, 'density', {
    size,
    extent: { width: 1.95, height: 1.1 },
    center: { x: 0.35, y: 0.6 },
    gridAppearance: 'open-space',
    units: 'scaled',
    averaging: 0.25,
    look: lightInGlass('inferno', 0.12),
  });
  return { ...scene, workspace: { ...scene.workspace, camera: { x: 0.5, y: 0.6, zoom: 0.5 } } };
}

function createThinFilmScene(id: 'grid-thin-film-bare' | 'grid-thin-film-coated', seed: number): FieldScene {
  const size = 320;
  const wavelength = 0.1;
  const extent = { width: 1.2, height: 1.2 };
  const bandWidth = 2.5;
  const defaults = defaultGridDefinition('wave');
  const definition = {
    ...defaults,
    size,
    extent,
    edges: 'open' as const,
    params: { ...defaults.params, bandWidth },
  };
  const { i0, j0, nx } = gridLattice(definition, { x: 0.5, y: 0.5 });
  const band = gridBandCells(definition, wavelength);
  const airFace = (i0 + 224 - 0.5) / size;
  const glassIndex = 1.5;
  const filmIndex = Math.sqrt(glassIndex);
  const filmWidth = id === 'grid-thin-film-coated' ? wavelength / (4 * filmIndex) : 0;
  // Align the native Index samples to solver nodes and extend glass through the padded lattice.
  const samples = nx + 2 * band + 2;
  const span = (samples - 1) / size;
  const lowX = (i0 - band - 1) / size;
  const lowY = (j0 - band - 1) / size;
  const row = Array.from({ length: samples }, (_, column) => {
    const x = lowX + column / size;
    return x < airFace ? 0 : x < airFace + filmWidth ? filmIndex - 1 : glassIndex - 1;
  });
  const medium: FieldObjectDefinition = {
    ...scalarObjectDefaults('thin-film-index'),
    name: filmWidth ? 'Quarter-wave coated glass' : 'Bare glass index',
    kind: 'field',
    frame: { x: lowX + span / 2, y: lowY + span / 2, size: span, rotation: 0 },
    motion: { mode: 'still' },
    gain: 1,
    offset: 0,
    producer: {
      kind: 'painted',
      samples,
      values: Array.from({ length: samples * samples }, (_, index) => row[index % samples]),
    },
  };
  const aperture = Array.from({ length: 17 }, (_, i) => 0.5 * (1 + Math.cos((Math.PI * (i - 8)) / 9)));
  const total = aperture.reduce((sum, weight) => sum + weight, 0);
  const outline = { object: medium.id, output: 'value' } as const;
  const scene = gridScene(
    id,
    seed,
    [{ role: 'index', medium, mapping: {} }],
    emitterLine('film-front', aperture.length, (i0 + 80) / size, wavelength / 2, (i) =>
      emitter(frequencyFor(wavelength), { amplitude: [aperture[i] / total, 0], detail: 16 }),
    ),
    'density',
    {
      size,
      extent,
      units: 'scaled',
      bandWidth,
      averaging: 0.4,
      reference: 'film-front-9',
      emitterAppearance: 'emitter-bar',
      look: {
        scale: { palette: 'magma', colorRange: 'fixed', fixedBounds: { min: 0, max: 0.12 } },
        layers: { contours: { quantity: outline, threshold: { color: '#66b7d7' } } },
      },
    },
  );
  const { workspace } = scene;
  const view = withPolicy(workspace.viewState.views[0], outline, {
    ...defaultScalarPolicy(),
    threshold: (filmIndex - 1) / 2,
    autoThreshold: false,
    rangeMode: 'manual',
    bounds: { min: 0, max: glassIndex - 1 },
  });
  return {
    ...scene,
    workspace: {
      ...workspace,
      camera: { x: 0.52, y: 0.5, zoom: 0.72 },
      viewState: { ...workspace.viewState, views: [view] },
    },
  };
}

function createMachZehnderScene(
  id: 'grid-mach-zehnder' | typeof machZehnderPhaseSwitchSceneId,
  seed: number,
): FieldScene {
  const phaseSwitch = id === machZehnderPhaseSwitchSceneId;
  const size = 320;
  const wavelength = machZehnderWavelength;
  const diagonalRow = 1 / (size * Math.SQRT2);
  const point = machZehnderPoint;
  const plate = (
    object: string,
    name: string,
    x: number,
    y: number,
    length: number,
    width: number,
    rotation: number,
    softness?: number,
  ) =>
    shape(
      object,
      name,
      { ...point(x, y), size: width / 2, rotation },
      {
        kind: 'shape',
        shape: 'box',
        aspect: length / width,
        ...(softness !== undefined && { softness }),
      },
    );
  const dielectric = (groupId: string, face: FieldObjectDefinition, increment: number) =>
    group(groupId, face.name, [face], {
      kind: 'scalar',
      method: 'sum',
      units: 'dimensionless',
      gain: increment,
      offset: 0,
      childOutputs: { [face.id]: { output: 'value', derive: [{ op: 'shape-influence' }] } },
    });
  const phasePlate = plate(
    'mach-zehnder-phase-plate',
    'Phase plate',
    8.5,
    phaseSwitch ? 8 : 4,
    4.8 * wavelength,
    wavelength,
    -Math.PI / 2,
    1 / (40 * size),
  );
  const index = {
    ...group(
      'mach-zehnder-index',
      'Glass plates',
      [
        dielectric(
          'mach-zehnder-splitter-medium',
          plate(
            'mach-zehnder-splitter',
            'First splitter',
            4.5,
            8,
            9 * wavelength,
            7 * diagonalRow,
            -Math.PI / 4,
            diagonalRow / 40,
          ),
          0.84,
        ),
        dielectric(
          'mach-zehnder-combiner-medium',
          plate(
            'mach-zehnder-combiner',
            'Recombiner',
            12.5,
            16,
            9 * wavelength,
            7 * diagonalRow,
            -Math.PI / 4,
            diagonalRow / 40,
          ),
          0.84,
        ),
        {
          ...dielectric('mach-zehnder-phase-medium', phasePlate, phaseSwitch ? 0.25 : 0.5),
          name: 'Phase plate index',
        },
      ],
      { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
    ),
    appearance: glassAppearance,
  };
  const mirrors = mediumGroup('mach-zehnder-mirrors', 'Mirrors', [
    {
      ...plate(
        'mach-zehnder-lower-mirror',
        'Lower mirror',
        12.5,
        8,
        9 * wavelength,
        5 * diagonalRow,
        -Math.PI / 4,
      ),
      appearance: 'metal-plate',
    },
    {
      ...plate(
        'mach-zehnder-upper-mirror',
        'Upper mirror',
        4.5,
        16,
        9 * wavelength,
        5 * diagonalRow,
        -Math.PI / 4,
      ),
      appearance: 'metal-plate',
    },
  ]);
  const members = machZehnderLaunchProfile.map(({ offset, amplitude }, i) => ({
    id: `mach-zehnder-front-${i}`,
    name: `Element ${i + 1}`,
    ...point(1.5, 8 + offset),
    producer: emitter(machZehnderCarrier, { amplitude: [amplitude, 0], detail: 16 }),
  }));
  const scene = gridScene(
    id,
    seed,
    [
      { role: 'index', medium: index, mapping: {} },
      { role: 'walls', medium: mirrors, mapping: { level: 0 } },
    ],
    members,
    'density',
    {
      size,
      extent: { width: 3.2, height: 1.9 },
      center: machZehnderCenter,
      gridAppearance: 'open-space',
      units: 'scaled',
      bandWidth: 2,
      reference: 'mach-zehnder-front-5',
      ...(phaseSwitch ? {} : { emitterAppearance: 'emitter-bar' as const }),
      look: lightInGlass('magma', 0.45),
    },
  );
  const { document, workspace } = scene;
  const ids = machZehnderPhaseSwitchIds;
  const children = phaseSwitch
    ? document.root.children.map((object) =>
        object.id === ids.inputs && object.kind === 'group'
          ? {
              ...object,
              children: [
                { ...sourceGroup(ids.west, 'Left beam', members), appearance: 'emitter-bar' as const },
                {
                  ...sourceGroup(
                    ids.south,
                    'Lower beam',
                    members.map((source, i) => ({
                      ...source,
                      id: `${source.id}-south`,
                      ...point(4.5 + machZehnderLaunchProfile[i].offset, 5),
                    })),
                  ),
                  appearance: 'emitter-bar' as const,
                },
              ],
            }
          : object,
      )
    : document.root.children;
  const view = {
    ...workspace.viewState.views[0],
    ...viewQuantities({ object: `${id}-grid`, output: 'amplitude' }),
  };
  return {
    ...scene,
    document: {
      ...document,
      root: { ...document.root, children },
      callouts: [
        { id: 'phase-plate', text: 'Glass plate', anchor: { kind: 'object', object: phasePlate.id } },
        {
          id: 'right-output',
          text: 'Right exit',
          anchor: { kind: 'world', point: point(15.5, 16) },
        },
        {
          id: 'upper-output',
          text: 'Upper exit',
          anchor: { kind: 'world', point: point(12.5, 18) },
        },
      ],
    },
    workspace: {
      ...workspace,
      selection: [phasePlate.id],
      camera: { ...point(8.5, 11.5), zoom: 0.3 },
      viewState: { ...workspace.viewState, views: [view] },
    },
  };
}

function coupledGuide(id: string): FieldObjectDefinition {
  const { gridFrame, guideSpan, samples } = coupledWaveguideGeometry;
  return {
    ...scalarObjectDefaults(id),
    name: 'Two glass guides',
    kind: 'field',
    appearance: glassAppearance,
    frame: { x: gridFrame.centerX, y: gridFrame.centerY, rotation: 0, size: guideSpan },
    motion: { mode: 'still' },
    gain: 1,
    offset: 0,
    producer: {
      kind: 'painted',
      samples,
      values: opticalHalfAdderGuideValues(),
    },
  };
}

function createOpticalHalfAdderScene(seed: number): FieldScene {
  validateSeed(seed);
  const { gridFrame } = coupledWaveguideGeometry;
  const profile = coupledWaveguideLaunchProfile();
  const inputs = opticalHalfAdderCalibration.inputGroupIds.map((id, port) => {
    const centerY = port === 0 ? 0.4 : 0.6;
    const phase = port === 0 ? 0 : (92 * Math.PI) / 180;
    const emitters = profile.map(({ offset, amplitude }, index) => ({
      ...scalarObjectDefaults(`optical-half-adder-${port === 0 ? 'a' : 'b'}-${index}`),
      name: `Input ${port === 0 ? 'A' : 'B'} emitter ${index + 1}`,
      frame: { x: 0.15, y: centerY + (port === 0 ? offset : -offset), size: 1, rotation: 0 },
      motion: { mode: 'still' as const },
      kind: 'complex-field' as const,
      appearance: 'emitter-device' as const,
      producer: emitter(3.125, {
        waveform: { kind: 'steady' },
        frequency: 3.125,
        phaseRate: 0,
        start: 0,
        amplitude: [amplitude * Math.cos(phase), amplitude * Math.sin(phase)] as const,
      }),
    }));
    return {
      ...group(id, `Input ${port === 0 ? 'A' : 'B'}`, emitters, {
        kind: 'coherent-amplitude',
        units: 'dimensionless',
      }),
      appearance: 'emitter-bar' as const,
      enabled: port === 0,
    };
  }) as [FieldGroupDefinition, FieldGroupDefinition];
  const emitterGroup = group(opticalHalfAdderCalibration.emitterGroupId, 'Inputs', inputs, {
    kind: 'coherent-amplitude',
    units: 'dimensionless',
  });
  const guide = coupledGuide(opticalHalfAdderCalibration.guideId);
  const grid: FieldObjectDefinition = {
    ...scalarObjectDefaults(opticalHalfAdderCalibration.gridId),
    name: 'Wave grid',
    motion: { mode: 'still' },
    kind: 'grid',
    appearance: 'open-space',
    frame: { x: gridFrame.centerX, y: gridFrame.centerY, rotation: 0, size: 1 },
    grid: {
      ...defaultGridDefinition('wave'),
      size: 320,
      extent: { width: gridFrame.width, height: gridFrame.height },
      units: gridFrame.units,
      reference: opticalHalfAdderCalibration.referenceEmitterId,
      params: { ...defaultGridDefinition('wave').params, averaging: 0.25 },
      edges: 'open',
      inputs: {
        index: { object: guide.id, mapping: {} },
        emitters: { object: emitterGroup.id, mapping: {} },
      },
    },
  };
  const assembly = group(
    opticalHalfAdderCalibration.assemblyId,
    'Coupled guides',
    [grid, guide, emitterGroup],
    null,
  );
  const id = opticalHalfAdderCalibration.sceneId;
  const look = patchLook(recommendedFieldLook(id), lightInGlass('inferno', guidedPeak));
  const scene = sceneRecipe(
    id,
    seed,
    [assembly],
    null,
    viewQuantities(
      { object: grid.id, output: 'density' },
      {
        ...defaultScalarPolicy(),
        autoThreshold: false,
        rangeMode: 'manual',
        bounds: { min: 0, max: 0.025 },
      },
    ),
    [inputs[0].id, inputs[1].id],
    look,
  );
  return {
    ...scene,
    document: { ...scene.document, callouts: opticalExits(['Sum', 'Carry']) },
    workspace: {
      ...scene.workspace,
      camera: { x: 0.97, y: 0.5, zoom: 0.5 },
      playback: { ...scene.workspace.playback, speed: 2 },
    },
  };
}

/** The highest crest of one input's light in a guide of the adders, worked out with the grid's own scheme. */
const guidedPeak = 0.3;

const exitNameX = 1.72;

/** The two exits of the coupled guides, named a little before their ends, which the tool rail covers. */
const opticalExits = (names: readonly [string, string]): readonly SceneCallout[] =>
  coupledWaveguideGeometry.apertures.map(({ y }, index) => ({
    id: `exit-${index + 1}`,
    text: names[index],
    anchor: { kind: 'world', point: { x: exitNameX, y } },
  }));

function createDirectionalCouplerScene(seed: number): FieldScene {
  validateSeed(seed);
  const ids = directionalCouplerIds;
  const { gridFrame } = coupledWaveguideGeometry;
  const guide = coupledGuide(ids.guide);
  const launch = group(
    ids.launch,
    'Launch',
    coupledWaveguideLaunchProfile().map(({ offset, amplitude }, index) => ({
      ...scalarObjectDefaults(`${ids.launch}-${index}`),
      name: `Launch emitter ${index + 1}`,
      kind: 'complex-field',
      motion: { mode: 'still' },
      appearance: 'emitter-device',
      frame: { x: 0.15, y: 0.4 + offset, size: 1, rotation: 0 },
      producer: emitter(3.125, { amplitude: [amplitude, 0] }),
    })),
    { kind: 'coherent-amplitude', units: 'dimensionless' },
  );
  const grid: FieldObjectDefinition = {
    ...scalarObjectDefaults(ids.grid),
    name: 'Wave grid',
    appearance: 'open-space',
    motion: { mode: 'still' },
    kind: 'grid',
    frame: { x: gridFrame.centerX, y: gridFrame.centerY, rotation: 0, size: 1 },
    grid: {
      ...defaultGridDefinition('wave'),
      size: 320,
      extent: { width: gridFrame.width, height: gridFrame.height },
      units: gridFrame.units,
      reference: ids.reference,
      params: { ...defaultGridDefinition('wave').params, averaging: 0.25 },
      edges: 'open',
      inputs: {
        index: { object: guide.id, mapping: {} },
        emitters: { object: launch.id, mapping: {} },
      },
    },
  };
  const assembly = group(ids.assembly, 'Coupled guides', [grid, guide, launch], null);
  const bounds = { min: 0, max: 0.025 };
  const look = patchLook(
    recommendedFieldLook(directionalCouplerSceneId),
    lightInGlass('inferno', guidedPeak),
  );
  const scene = sceneRecipe(
    directionalCouplerSceneId,
    seed,
    [assembly],
    null,
    viewQuantities(
      { object: grid.id, output: 'density' },
      { ...defaultScalarPolicy(), threshold: 0.0125, autoThreshold: false, rangeMode: 'manual', bounds },
    ),
    [],
    look,
  );
  return {
    ...scene,
    document: {
      ...scene.document,
      callouts: [
        { id: 'launch', text: 'Light goes in', anchor: { kind: 'object', object: ids.reference } },
        ...opticalExits(['Upper exit', 'Lower exit']),
      ],
    },
    workspace: {
      ...scene.workspace,
      camera: { x: 0.97, y: 0.5, zoom: 0.5 },
      playback: { ...scene.workspace.playback, speed: 2 },
    },
  };
}

function createPhotonicCrystalScene(id: PhotonicCrystalSceneId, seed: number): FieldScene {
  validateSeed(seed);
  const { grid, index, launch, callouts } = photonicCrystal(id);
  // The highest crests of each packet, worked out with the grid's own scheme.
  const look = patchLook(
    recommendedFieldLook(id),
    lightInGlass('magma', id === photonicCrystalSceneIds.bend ? 1.25 : 1.9),
  );
  const { document, workspace } = sceneRecipe(
    id,
    seed,
    [grid, index, launch],
    null,
    viewQuantities(
      { object: grid.id, output: 'value' },
      {
        ...defaultScalarPolicy(),
        autoThreshold: false,
        rangeMode: 'manual',
        bounds: { min: -1, max: 1 },
      },
    ),
    [],
    look,
  );
  return {
    document: { ...document, callouts },
    workspace: {
      ...workspace,
      camera: { x: 0.5, y: 0.5, zoom: 0.25 },
      playback: { ...workspace.playback, speed: 4 },
    },
  };
}

function createOpticalRingScene(id: OpticalRingSceneId, seed: number): FieldScene {
  validateSeed(seed);
  const { grid, index, launch, callouts } = opticalRing(id);
  const density = { object: grid.id, output: 'density' } as const;
  // The waves run by too fast to follow, so this one shows how strong the light is.
  const bounds = { min: 0, max: ringPeak };
  const look = patchLook(recommendedFieldLook(id), {
    scale: {
      quantity: density,
      palette: 'magma',
      colorRange: 'fixed',
      fixedBounds: bounds,
      mapping: 'gamma',
      gamma: 0.5,
    },
    layers: { field: { quantity: density } },
  });
  const scene = sceneRecipe(
    id,
    seed,
    [grid, index, launch],
    null,
    viewQuantities({ object: grid.id, output: 'amplitude' }),
    [],
    look,
  );
  const { workspace } = scene;
  const view = withPolicy(workspace.viewState.views[0], density, {
    ...defaultScalarPolicy(),
    threshold: ringPeak / 2,
    autoThreshold: false,
    rangeMode: 'manual',
    bounds,
  });
  return {
    ...scene,
    document: { ...scene.document, callouts },
    workspace: {
      ...workspace,
      camera: { x: 0.48, y: 0.5, zoom: 0.5 },
      playback: { ...workspace.playback, speed: 12 },
      viewState: { ...workspace.viewState, views: [view] },
    },
  };
}

/** The strength of the light in the full ring, worked out with the grid's own scheme. */
const ringPeak = 0.18;

function createOpticalTwoBitAdderScene(seed: number): FieldScene {
  const halfAdder = createOpticalHalfAdderScene(seed);
  const stock = opticalHalfAdderFixture(halfAdder.document)!;
  // It opens on 2 + 1: A's twos and B's ones are lit.
  const lit = { Low: [false, true], High: [true, false], Restored: [false, false] } as const;
  const stages = opticalTwoBitStages.map((name) => opticalTwoBitStageAssembly(stock, name, lit[name]));
  const assembly = group(
    opticalTwoBitAdderAssemblyId,
    'Two-bit adder',
    [stock.guide, ...stages.map(({ assembly }) => assembly)],
    null,
  );
  const view = halfAdder.workspace.viewState.views[0];
  const quantities = (object: string) =>
    viewQuantities(
      { object, output: 'density' },
      {
        ...defaultScalarPolicy(),
        threshold: 0.0125,
        autoThreshold: false,
        rangeMode: 'manual',
        bounds: { min: 0, max: 0.025 },
      },
    );
  const scene = sceneRecipe(
    opticalTwoBitAdderSceneId,
    seed,
    [assembly],
    null,
    quantities(stages[0].gridId),
    [],
    view.look,
  );
  const viewState = scene.workspace.viewState;
  return {
    ...scene,
    carriesViews: true,
    document: { ...scene.document, callouts: opticalExits(['Sum', 'Carry']) },
    workspace: {
      ...scene.workspace,
      camera: halfAdder.workspace.camera,
      playback: { ...scene.workspace.playback, speed: 3 },
      viewState: {
        ...viewState,
        views: stages.map(({ gridId }, id) => ({
          ...viewState.views[0],
          ...quantities(gridId),
          id,
          look: view.look,
          lookId: 'custom',
        })),
      },
    },
  };
}

/**
 * Walled and lensed wave-grid scenes. A plane front is a line of steady emitters half a wavelength apart across the
 * whole extent (the wave row has no plane-wave role); amplitude 0.12 each gives a front of about 0.3, |A|/(2·d·k·c0²).
 */
export function createGridScene(id: GridSceneId, seed = 17): FieldScene {
  const wavelength = 0.08,
    frontEmitter = () => emitter(frequencyFor(wavelength), { amplitude: [0.12, 0] }),
    // Its ends lie outside the picture.
    front = emitterLine('front', 29, 0.08, wavelength / 2, frontEmitter);
  switch (id) {
    case 'grid-whispering-gallery':
      return createWhisperingGalleryScene(seed);
    case 'grid-sound-open-air':
      return createOpenAirSoundScene(seed);
    case 'grid-sound-two-speakers':
      return createTwoSpeakerSoundScene(seed);
    case 'grid-fibre':
      return createFibreScene(seed);
    case 'grid-prism-gap-narrow':
    case 'grid-prism-gap-wide':
      return createPrismGapScene(id, seed);
    case 'grid-thin-film-bare':
    case 'grid-thin-film-coated':
      return createThinFilmScene(id, seed);
    case 'grid-mach-zehnder':
    case machZehnderPhaseSwitchSceneId:
      return createMachZehnderScene(id, seed);
    case 'grid-optical-half-adder':
      return createOpticalHalfAdderScene(seed);
    case directionalCouplerSceneId:
      return createDirectionalCouplerScene(seed);
    case opticalTwoBitAdderSceneId:
      return createOpticalTwoBitAdderScene(seed);
    case 'grid-paint-wall': {
      const walls = {
        ...scalarObjectDefaults('paint-wall'),
        name: 'Paint',
        kind: 'field' as const,
        motion: { mode: 'still' as const },
        gain: 1,
        offset: 0,
        frame: { x: 0.5, y: 0.5, size: 2, rotation: 0 },
        producer: createPaintedPattern('empty', 129),
      };
      const scene = gridScene(
        id,
        seed,
        [{ role: 'walls', medium: walls, mapping: { level: 0.5 } }],
        front,
        'value',
        {
          ...waveWindow,
          size: 320,
          averaging: 0.35,
          colors: { min: -0.25, max: 0.45 },
          look: waterLight,
          emitterAppearance: 'emitter-bar',
        },
      );
      return { ...scene, workspace: { ...scene.workspace, selection: [walls.id] } };
    }
    case 'grid-double-slit': {
      // A wall 0.02 thick (10 cells) with two slits a wavelength wide, four wavelengths apart as in Two slits; its
      // outer pieces run past the extent so nothing slips round through the band. Level 0: a wall is the boxes' inside.
      const piece = (pieceId: string, name: string, from: number, to: number) =>
        strip(pieceId, name, 0.34, 0.36, from, to);
      const walls = mediumGroup('walls', 'Walls', [
        piece('wall-low', 'Lower wall', -0.7, 0.3),
        piece('wall-middle', 'Wall between the slits', 0.38, 0.62),
        piece('wall-high', 'Upper wall', 0.7, 1.7),
      ]);
      return gridScene(
        id,
        seed,
        [{ role: 'walls', medium: { ...walls, appearance: 'metal-plate' }, mapping: { level: 0 } }],
        front,
        'value',
        {
          ...waveWindow,
          size: 448,
          colors: { min: -0.18, max: 0.5 },
          look: waterLight,
          emitterAppearance: 'emitter-bar',
        },
      );
    }
    case 'grid-zone-plate': {
      const size = 256,
        wavelength = 0.055;
      const members = emitterLine('zone-reference', 35, 20 / size, wavelength / 2, () =>
        emitter(frequencyFor(wavelength), { amplitude: [0.06, 0] }),
      );
      const scene = gridScene(
        id,
        seed,
        [],
        [
          ...members,
          {
            id: 'zone-point',
            name: 'Point source',
            x: 196.5 / size,
            y: 0.5,
            producer: emitter(frequencyFor(wavelength), {
              amplitude: [-0.03731216928260743, 0.28717692192837874],
            }),
          },
        ],
        'density',
        {
          size,
          units: 'scaled',
          averaging: 0.9,
          colors: { min: 0, max: 0.055 },
          look: { scale: { palette: 'viridis' } },
        },
      );
      return {
        ...scene,
        document: {
          ...scene.document,
          callouts: [
            {
              id: 'aperture-start',
              text: 'Aperture start',
              anchor: { kind: 'world', point: { x: 120 / size, y: 38 / size } },
            },
            {
              id: 'aperture-end',
              text: 'Aperture end',
              anchor: { kind: 'world', point: { x: 121 / size, y: 218 / size } },
            },
          ],
        },
        workspace: { ...scene.workspace, camera: { ...scene.workspace.camera, zoom: 0.94 } },
      };
    }
    case 'grid-glass-lens': {
      // Two circles' intersection, 0.24 thick and 0.57 across. Index is 1 + depth with no scale, and the depth peaks at
      // 0.12, so the group's gain 7 makes the centre's index about 1.8 and focuses about 0.4 behind the lens.
      const circle = (circleId: string, name: string, x: number) =>
        shape(circleId, name, { x, y: 0.5, size: 0.4, rotation: 0 }, { kind: 'shape', shape: 'circle' });
      const lens = group(
        'lens',
        'Lens',
        [circle('lens-left', 'Left face', 0.07), circle('lens-right', 'Right face', 0.63)],
        // The blend rounds the lens's two points.
        {
          kind: 'scalar',
          method: 'intersection',
          units: 'world',
          gain: 7,
          offset: 0,
          blend: { width: 0.03, profile: 'circular' },
        },
      );
      const scene = gridScene(
        id,
        seed,
        [{ role: 'index', medium: { ...lens, appearance: 'glass-lens' }, mapping: {} }],
        front,
        'value',
        {
          // 36 cells per wavelength.
          size: 448,
          ...waveWindow,
          // Crests glow and troughs stay dark, so the focus is the brightest thing in the picture.
          colors: { min: -0.35, max: 0.7 },
          look: { ...waterLight, layers: { field: { relief: { strength: 0.3 } } } },
          emitterAppearance: 'emitter-bar',
        },
      );
      return {
        ...scene,
        document: {
          ...scene.document,
          callouts: [{ id: 'focus', text: 'Focus', anchor: { kind: 'lens-focus', grid: `${id}-grid` } }],
        },
      };
    }
    case 'grid-lensing':
      return gridScene(
        id,
        seed,
        [{ role: 'index', medium: lensWell(0.3, -3), mapping: {} }],
        front,
        'value',
        {
          ...waveWindow,
          size: 448,
          colors: { min: -0.35, max: 0.9 },
          look: waterLight,
          emitterAppearance: 'emitter-bar',
        },
      );
    case 'grid-lensing-point':
      return gridScene(
        id,
        seed,
        [{ role: 'index', medium: lensWell(0.4, -2), mapping: {} }],
        [{ id: 'star', name: 'Star', x: 0.1, y: 0.5, producer: emitter(frequencyFor(wavelength)) }],
        'value',
        // The source's near field would set the fitted range and leave the focus dark.
        { ...waveWindow, size: 448, colors: { min: -0.1, max: 0.35 }, look: waterLight },
      );
    case 'grid-lensing-binary': {
      // Share Gravity's authored binary masses and orbit, rotated so the front has room to reach the pair.
      const bodies = binaryStarBodies().map((body) => {
          const dx = body.x - 0.5,
            dy = body.y - 0.5;
          return { ...body, x: 0.5 - dy, y: 0.5 + dx, vx: -body.vy, vy: body.vx };
        }),
        index: FieldGroupDefinition = {
          ...group(
            'lens-binary-index',
            'Binary mass wells',
            bodies.map((body) => ({ ...gravityBodyField(body), appearance: 'dark-body' as const })),
            {
              kind: 'scalar',
              method: 'sum',
              units: 'dimensionless',
              gain: -0.4,
              offset: 0,
            },
          ),
          memberMotion: { mode: 'gravity', settings: { ...defaultMotionSettings } },
        },
        wavelength = 0.05,
        spacing = wavelength / 2;
      // The index gain is independent of each Gravity mass; λ=0.05 gives sixteen nodes per wave at 320 nodes/unit.
      const scene = gridScene(
        id,
        seed,
        [{ role: 'index', medium: index, mapping: {} }],
        emitterLine('front', 45, 0.08, spacing, () =>
          emitter(frequencyFor(wavelength), {
            amplitude: [0.6 * spacing * ((2 * Math.PI) / wavelength) * 0.0625, 0],
          }),
        ),
        'value',
        {
          ...waveWindow,
          size: 320,
          colors: { min: -0.2, max: 0.5 },
          emitterAppearance: 'emitter-bar',
          look: waterLight,
        },
      );
      return scene;
    }
    case 'grid-slit-row': {
      // Slits a wavelength (0.025) wide, d = 4 wavelengths apart. Behind the wall the mean-square strength repeats the
      // slits' image every Talbot length 2d²/λ = 32 wavelengths = 0.8, shifted half a period at half of it. The outer
      // pieces run past the extent so nothing slips round, and the emitters lie under a wavelength apart at every
      // setting of the card, so the front has no side lobes.
      const lambda = 0.025,
        spacing = 0.72 * lambda,
        halfThickness = 0.006,
        pieces = slitRowPieces(slitRow.most).map(({ id: pieceId, y, size, enabled }, k) => ({
          ...shape(
            pieceId,
            `Wall piece ${k + 1}`,
            { x: 0.106, y, size, rotation: 0 },
            { kind: 'shape', shape: 'box', aspect: halfThickness / size },
          ),
          enabled,
        }));
      return gridScene(
        id,
        seed,
        [
          {
            role: 'walls',
            medium: { ...mediumGroup('walls', 'Walls', pieces), appearance: 'metal-plate' },
            mapping: { level: 0 },
          },
          // Swallows the light that goes the other way, so the title and the card lie on a dark picture.
          {
            role: 'loss',
            medium: strip('curtain', 'Black curtain', -1.5, 0.03, -1, 2),
            mapping: { scale: 300 },
          },
        ],
        // The front's strength is |A|/(2·spacing·k·c0²) = 0.3, as in the other scenes.
        emitterLine('front', 63, 0.05, spacing, () =>
          emitter(frequencyFor(lambda), {
            amplitude: [0.6 * spacing * ((2 * Math.PI) / lambda) * 0.0625, 0],
          }),
        ),
        'density',
        {
          ...waveWindow,
          units: 'scaled',
          size: 352,
          // Short, so another number of slits shows at once.
          averaging: 0.4,
          // One slit still shows, and many stay below white.
          colors: { min: 0, max: 0.2 },
          look: { scale: { palette: 'deep-sea', mapping: 'gamma', gamma: 0.5 } },
          emitterAppearance: 'emitter-bar',
        },
      );
    }
  }
}

/**
 * A mass as a well bound as index. The well is negative, so the group's negative gain turns it into n - 1 > 0 (n = 1 +
 * value), about |gain| · 0.02 / d from the mass, and a wave passing it bends toward the mass and focuses behind it.
 */
function lensWell(x: number, gain: number) {
  const mass: FieldObjectDefinition = {
    ...scalarObjectDefaults('lens-mass'),
    name: 'Mass',
    frame: { x, y: 0.5, size: 0.25, rotation: 0 },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 1,
    offset: 0,
    appearance: 'dark-body',
    producer: { kind: 'influence', formula: 'well', softness: 1 },
  };
  return group('lens', 'Mass well', [mass], {
    kind: 'scalar',
    method: 'sum',
    units: 'dimensionless',
    gain,
    offset: 0,
  });
}

/** A box strip of `from` to `to` along y at x in `[left, right]`, a medium source whose inside is its value. */
export const strip = (stripId: string, name: string, left: number, right: number, from: number, to: number) =>
  shape(
    stripId,
    name,
    { x: (left + right) / 2, y: (from + to) / 2, size: (to - from) / 2, rotation: 0 },
    { kind: 'shape', shape: 'box', aspect: (right - left) / 2 / ((to - from) / 2) },
  );

/** The union of shapes as a medium or initial group. */
export const mediumGroup = (
  groupId: string,
  name: string,
  shapes: readonly FieldObjectDefinition[],
  blend: Blend = { width: 0, profile: 'circular' },
) =>
  group(groupId, name, shapes, {
    kind: 'scalar',
    method: 'union',
    units: 'world',
    gain: 1,
    offset: 0,
    blend,
  });

/**
 * Heat, Barkley and Gray-Scott scenes (fx-qrdw9): the grid and its medium or initial groups as siblings under an
 * scene root, each bound to its role, the view showing the grid's value in the range `bounds`. Shapes
 * give a role the depth inside them in world units, so the role's scale turns that depth into 0..1.
 */
function reactionScene(
  id: ReactionSceneId,
  seed: number,
  solver: 'heat' | 'barkley' | 'gray-scott' | 'smoothlife' | 'cahn-hilliard',
  name: string,
  grid: Partial<GridDefinition>,
  media: readonly GridMedium[],
  bounds: Readonly<{ min: number; max: number }>,
): FieldScene {
  validateSeed(seed);
  const object: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name,
    ...(id === 'grid-gray-scott-coral' && { appearance: 'petri-dish' as const }),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition(solver),
      size: 256,
      ...grid,
      inputs: Object.fromEntries(
        media.map(({ role, medium, mapping }) => [role, { object: medium.id, mapping }]),
      ),
    },
  };
  return sceneRecipe(
    id,
    seed,
    [object, ...new Set(media.map(({ medium }) => medium))],
    null,
    viewQuantities(
      { object: object.id, output: 'value' },
      { ...defaultScalarPolicy(), bounds: { ...bounds } },
    ),
    [],
    patchLook(recommendedFieldLook(id), {
      scale: {
        palette:
          id === 'grid-gray-scott-coral' ? 'inferno' : id === 'grid-oil-and-water' ? 'berlin' : 'viridis',
      },
    }),
  );
}

function withHeatFlux(scene: FieldScene, gridId: string, maxFlux: number): FieldScene {
  const flux = { object: gridId, output: 'named', name: 'flux', kind: 'vector' } as const;
  const magnitude = { from: 'view', derive: [{ op: 'magnitude' }] } as const;
  const workspace = scene.workspace;
  const temperature = workspace.viewState.views[0];
  return withCarriedViews(
    {
      ...scene,
      workspace: {
        ...workspace,
        viewState: {
          ...workspace.viewState,
          views: [
            {
              ...temperature,
              look: patchLook(temperature.look, { layers: { contours: { levels: {} } } }),
            },
          ],
        },
      },
    },
    [],
    [
      {
        ...viewQuantities(flux),
        lookId: 'custom',
        look: {
          layers: [
            { kind: 'field', draw: 'palette', quantity: magnitude },
            {
              kind: 'ribbons',
              follow: 'even',
              speed: 0.4,
              count: 240,
              coloring: 'single',
              color: '#edf4fa',
            },
          ],
          scales: [
            {
              quantity: magnitude,
              palette: 'batlow',
              colorRange: 'fixed',
              fixedBounds: { min: 0, max: maxFlux },
            },
          ],
          frame: { objects: 'skins', readout: true, legend: true },
        },
      },
    ],
  );
}

const seedCircle = (circleId: string, name: string, x: number, y: number) =>
  shape(circleId, name, { x, y, size: 0.03, rotation: 0 }, { kind: 'shape', shape: 'circle' });

export function createReactionScene(id: ReactionSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'grid-oil-and-water': {
      const scene = reactionScene(
        id,
        seed,
        'cahn-hilliard',
        'Composition grid',
        { extent: { width: 1, height: 0.5 } },
        [],
        { min: -1, max: 1 },
      );
      return { ...scene, workspace: withZoom(scene.workspace, 1.35) };
    }
    case 'grid-heat-insulator': {
      // A wall 0.02 thick with a gap at the middle, conductivity 0 inside (gain -1000 reaches 0 within a node); no
      // conductor, so the largest conductivity is 1. The heat starts as a cone 0.12 wide on its left.
      const wall = mediumGroup('insulator', 'Insulator', [
        strip('wall-low', 'Lower wall', 0.49, 0.51, -0.3, 0.44),
        strip('wall-high', 'Upper wall', 0.49, 0.51, 0.56, 1.3),
      ]);
      const heat = mediumGroup('heater', 'Heat', [
        shape(
          'hot-spot',
          'Hot spot',
          { x: 0.25, y: 0.5, size: 0.12, rotation: 0 },
          { kind: 'shape', shape: 'circle' },
        ),
      ]);
      return reactionScene(
        id,
        seed,
        'heat',
        'Heat grid',
        { edges: 'reflect', params: { ...defaultGridDefinition('heat').params, diffusivity: 0.0015 } },
        [
          { role: 'conductivity', medium: wall, mapping: { gain: -1000, min: 0, max: 1 } },
          { role: 'initial', medium: heat, mapping: { scale: 8 } },
        ],
        { min: 0, max: 0.5 },
      );
    }
    case 'grid-heat-contact': {
      const holder: FieldObjectDefinition = {
        ...scalarObjectDefaults('hot-block'),
        kind: 'field',
        name: 'Hot block',
        frame: { x: 0.36, y: 0.5, size: 0.18, rotation: 0 },
        motion: { mode: 'still' },
        gain: 1,
        offset: 0,
        producer: { kind: 'painted', samples: 2, values: [1, 1, 1, 1] },
      };
      const body = mediumGroup('cold-body', 'Cold body', [strip('cold-slab', 'Slab', 0.46, 0.8, 0.35, 0.65)]);
      const scene = reactionScene(
        id,
        seed,
        'heat',
        'Heat grid',
        { params: { ...defaultGridDefinition('heat').params, diffusivity: 0.003 } },
        [
          { role: 'held', medium: holder, mapping: { level: 0, scale: 1 } },
          { role: 'capacity', medium: body, mapping: { gain: 70, min: 1, max: 4 } },
        ],
        { min: 0, max: 1 },
      );
      return withHeatFlux(scene, `${id}-grid`, 0.1);
    }
    case 'grid-barkley-spiral': {
      // The front at x 0.04-0.08 with the recovery beside it, along the upper half only: the front cannot run into the
      // recovery, so it climbs the strip and its free end at the middle curls round.
      const front = mediumGroup('front', 'Front', [strip('front-strip', 'Front', 0.04, 0.08, 0.5, 1)]);
      const tail = mediumGroup('recovery', 'Recovery', [
        strip('recovery-strip', 'Recovery', 0.08, 0.125, 0.5, 1),
      ]);
      return reactionScene(
        id,
        seed,
        'barkley',
        'Excitable grid',
        { edges: 'reflect' },
        [
          { role: 'excited', medium: front, mapping: { scale: 500 } },
          { role: 'refractory', medium: tail, mapping: { scale: 500 } },
        ],
        { min: 0, max: 1 },
      );
    }
    case 'grid-gray-scott-coral': {
      const seeds = mediumGroup('seeds', 'Seeds', [
        seedCircle('seed-a', 'Seed A', 0.5, 0.5),
        seedCircle('seed-b', 'Seed B', 0.3, 0.62),
        seedCircle('seed-c', 'Seed C', 0.66, 0.36),
      ]);
      return reactionScene(
        id,
        seed,
        'gray-scott',
        'Gray-Scott grid',
        { edges: 'wrap' },
        [{ role: 'seed', medium: seeds, mapping: { scale: 200 } }],
        { min: 0, max: 0.35 },
      );
    }
    case 'grid-smoothlife-blobs': {
      // Three blobs of noise: the rule turns each into spots that move and divide.
      const blobs = mediumGroup(
        'blobs',
        'Blobs',
        [
          ['blob-a', 'Blob A', 0.5, 0.5],
          ['blob-b', 'Blob B', 0.25, 0.7],
          ['blob-c', 'Blob C', 0.72, 0.3],
        ].map(([blobId, name, x, y]) =>
          shape(
            blobId as string,
            name as string,
            { x: x as number, y: y as number, size: 0.1, rotation: 0 },
            { kind: 'shape', shape: 'circle' },
          ),
        ),
      );
      return reactionScene(
        id,
        seed,
        'smoothlife',
        'SmoothLife grid',
        { edges: 'wrap' },
        [{ role: 'seed', medium: blobs, mapping: { scale: 200 } }],
        { min: 0, max: 1 },
      );
    }
  }
}

/** Fills a widescreen view. */
const wide = { width: 16 / 9, height: 1 };

/**
 * Fluid scenes: the grid and its obstacle and dye-source groups as siblings under the scene root, each
 * bound to its role, the view showing the grid's `output` (the velocity as a Flow ribbons follow, or the dye).
 */
function fluidScene(
  id: FluidSceneId,
  seed: number,
  name: string,
  grid: Partial<GridDefinition>,
  media: readonly GridMedium[],
  output: 'velocity' | 'value',
): FieldScene {
  validateSeed(seed);
  const object: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name,
    ...(id === 'grid-fluid-heater' && { appearance: 'heater-room' as const }),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition('fluid'),
      ...grid,
      inputs: Object.fromEntries(
        media.map(({ role, medium, mapping }) => [role, { object: medium.id, mapping }]),
      ),
    },
  };
  const quantities =
    output === 'velocity'
      ? viewQuantities({ object: object.id, output: 'velocity', meaning: 'velocity' })
      : viewQuantities(
          { object: object.id, output },
          { ...defaultScalarPolicy(), bounds: { min: 0, max: 1 } },
        );
  const look =
    output === 'velocity'
      ? speedLook()
      : patchLook(
          recommendedFieldLook(id),
          id === 'grid-fluid-splitter'
            ? {
                layers: { field: { draw: 'smoke', relief: { strength: 0.03 } } },
                scale: { colorRange: 'fixed', fixedBounds: { min: 0, max: 1 } },
              }
            : id === 'grid-fluid-campfire'
              ? {
                  layers: { field: { draw: 'fire' } },
                  scale: { colorRange: 'fixed', fixedBounds: { min: 0, max: 1 } },
                  effects: { bloom: warmBloom },
                }
              : { scale: { palette: 'magma' } },
        );
  return sceneRecipe(id, seed, [object, ...media.map(({ medium }) => medium)], null, quantities, [], look);
}

/** A hand's stir, up to `speed`: at most what already sets the scene's time step, so it costs no steps. */
const stir = (speed: number) => ({ stirSpeed: speed, dropWidth: 0.05 });

/**
 * A campfire at dusk. The dye is the heat. Wood burns weakly along its bark and hard in a few glowing heaps on top,
 * uneven and with gaps, so each heap sends up its own tongue; a single even bed draws all of it into one. The heaps
 * wander, so the tongues part, lean and rejoin. The evening air takes the heat below 0, which ends them in licking tips. A
 * log and its embers are one union inside the pile's, so a drag moves them together.
 */
function campfireScene(id: 'grid-fluid-campfire', seed: number): FieldScene {
  const log = (
    key: string,
    x: number,
    y: number,
    half: number,
    rotation: number,
    embers: readonly (readonly [along: number, above: number, size: number])[],
  ) => {
    const thick = 0.028;
    const pile = mediumGroup(`log-${key}`, `Log ${key.toUpperCase()}`, [
      shape(
        `log-${key}-wood`,
        `Wood ${key.toUpperCase()}`,
        { x, y, size: thick, rotation },
        { kind: 'shape', shape: 'box', aspect: half / thick },
        0.3,
      ),
      ...embers.map(([along, above, size], k) => {
        const cx = x + along * Math.cos(rotation) + above * Math.sin(rotation),
          cy = y + along * Math.sin(rotation) - above * Math.cos(rotation);
        return {
          ...shape(
            `log-${key}-ember-${k + 1}`,
            `Ember ${key.toUpperCase()}${k + 1}`,
            { x: cx, y: cy, size, rotation: 0 },
            { kind: 'shape', shape: 'circle' },
          ),
          motion: { mode: 'inherit' as const },
          wander: { cx, cy, inner: 0, outer: 0.035, rate: 14 },
          // The logs lie at the bottom edge, so the embers' domain reaches below it.
          domain: { x: 0.5, y: 0.7, size: 1, rotation: 0 },
        };
      }),
    ]);
    return { ...pile, memberMotion: { mode: 'wander' as const, settings: { ...defaultMotionSettings } } };
  };
  const scene = fluidScene(
    id,
    seed,
    'Evening air',
    {
      size: 416,
      extent: { width: 2.2, height: 1 },
      edges: 'open-air',
      // Long steps blur little, so the flames split and curl.
      timeStep: 3,
      // Flames 900 K above an evening of 10 °C.
      params: {
        ...defaultGridDefinition('fluid').params,
        ...stir(camp.speed(4)),
        buoyancy: camp.lift(900, 283),
        dyeFade: 1,
        // Open air has no depth here either; kept swirls would lay the flames flat for seconds.
        eddyBreakup: 0.3,
        surroundings: -0.5,
      },
    },
    [
      {
        role: 'dyeSource',
        medium: mediumGroup('campfire-logs', 'Logs', [
          log('a', 0.5, 0.955, 0.22, 0.05, [
            [-0.17, 0.018, 0.034],
            [-0.08, 0.02, 0.034],
            [0.01, 0.03, 0.045],
            [0.1, 0.02, 0.034],
            [0.17, 0.016, 0.03],
          ]),
          log('b', 0.43, 0.905, 0.17, -0.42, [
            [-0.1, 0.016, 0.032],
            [0, 0.024, 0.05],
          ]),
          log('c', 0.59, 0.905, 0.16, 0.48, [
            [0, 0.024, 0.046],
            [0.09, 0.016, 0.034],
          ]),
        ]),
        mapping: { scale: 34 },
      },
      {
        role: 'leaks',
        medium: strip('night-air', 'Evening air', -1, 2, -0.1, 1.1),
        mapping: { rate: 1.1, outside: -0.5 },
      },
    ],
    'value',
  );
  return withMicrophone(
    {
      ...scene,
      document: {
        ...scene.document,
        root: {
          ...scene.document.root,
          children: scene.document.root.children.map((child) =>
            child.id === `${id}-grid` ? { ...child, appearance: 'campfire' as const } : child,
          ),
        },
      },
      workspace: { ...scene.workspace, camera: { x: 0.5, y: 0.56, zoom: 0.92 } },
    },
    fireMicrophone,
  );
}

/**
 * A room seen side-on, its air from the ceiling (y 0) to the floor. The dye is the temperature, 0 comfortable: the air
 * conditioner is a vent of cold air and the radiator holds its air warm. Past the right-hand wall the grid goes on
 * with outdoor air, held at the outside temperature; the wall and the window's sash are solid, so air and warmth pass
 * only where the sash leaves the gap. Each bound shape is the body that is drawn, so it is also what a drag takes.
 */
function roomScene(id: 'grid-fluid-room', seed: number): FieldScene {
  const { left, right, floor } = roomAir;
  const body = (
    ...[bodyId, name, x, y, halfWidth, halfHeight]: [string, string, number, number, number, number]
  ) => strip(bodyId, name, x - halfWidth, x + halfWidth, y - halfHeight, y + halfHeight);
  const { top, bottom, wall, outdoors } = roomWindow;
  const sash = (id: string, name: string, from: number, to: number, enabled: boolean) => ({
    ...strip(id, name, right + 0.004, right + wall - 0.004, from, to),
    enabled,
  });
  // No fade: it would pull all the air to comfortable, a hidden heater and cooler of kilowatts a kelvin. Real walls
  // lose too little to see in play, so the radiator, the air conditioner and the window decide the temperature.
  const scene = fluidScene(
    id,
    seed,
    'Room air',
    {
      size: 360,
      extent: { width: right - left + wall + outdoors, height: floor },
      edges: 'reflect',
      params: {
        ...defaultGridDefinition('fluid').params,
        ...stir(room.speed(2)),
        buoyancy: room.lift(roomCelsius.perUnit) / roomHaste,
        // A room's swirls break up within a few turns; this rate also leaves the air where one sits at a real
        // room's 0.1 m/s.
        eddyBreakup: 0.12,
      },
    },
    [
      {
        role: 'vents',
        // The outlet, a thin slot lying along the blow.
        medium: shape(
          'room-ac',
          'Air conditioner',
          { x: 0.06 + roomAc.outlet.x, y: 0.15 + roomAc.outlet.y, size: roomOutlet, rotation: Math.PI / 3 },
          { kind: 'shape', shape: 'box', aspect: 0.03 / roomOutlet },
        ),
        mapping: {
          speed: room.speed(1),
          direction: 60,
          supply: (12 - roomCelsius.zero) / roomCelsius.perUnit,
        },
      },
      {
        role: 'heat',
        medium: body('room-radiator', 'Radiator', 1.02, 0.84, radiator.halfWidth, radiator.halfHeight),
        mapping: { rate: radiatorWarming },
      },
      {
        role: 'obstacles',
        medium: mediumGroup('room-walls', 'Wall and window', [
          strip('room-wall-above', 'Wall above the window', right, right + wall, -0.05, top),
          strip('room-wall-below', 'Wall below the window', right, right + wall, bottom, floor + 0.05),
          sash(roomWindow.sashes.shut, 'Window shut', top, bottom, false),
          // Tilted, it leaves the top quarter of the gap free.
          sash(roomWindow.sashes.tilted, 'Window tilted', top + (bottom - top) / 4, bottom, true),
          // Wide open the sash is out of the way: this one lies within the wall.
          sash(roomWindow.sashes.open, 'Window open', top - 0.04, top - 0.01, false),
        ]),
        mapping: { level: 0 },
      },
      {
        role: 'leaks',
        medium: mediumGroup('room-outside', 'Outside air', [
          strip(
            'room-outdoors',
            'Outdoor air',
            right + wall,
            right + wall + outdoors + 0.05,
            -0.05,
            floor + 0.05,
          ),
          // The thin air on the glass: a shut window loses a little heat through it.
          strip('room-glass', 'Window glass', right - 0.008, right, top, bottom),
        ]),
        mapping: { rate: room.rate(2), outside: (33 - roomCelsius.zero) / roomCelsius.perUnit },
      },
    ],
    'velocity',
  );
  const { document, workspace } = scene;
  const seat = roomSeatSpot(roomAir, 0.6);
  const air = `${id}-grid`;
  const temperature = { object: air, output: 'value' } as const;
  // The view shows the velocity, which the ribbons follow, under the temperature's colour. Fixed bounds: a colour
  // always means the same temperature, and a room of one temperature looks it.
  const quantities = withPolicy(workspace.viewState.views[0], temperature, {
    ...defaultScalarPolicy(),
    threshold: 0,
    autoThreshold: false,
    rangeMode: 'manual',
    // 14 to 30 °C: the few degrees a room's air differs by.
    bounds: { min: -8 / roomCelsius.perUnit, max: 8 / roomCelsius.perUnit },
  });
  const look: Look = {
    layers: [
      { kind: 'field', quantity: temperature, draw: 'palette' },
      // Long trails and lives: the slow air of a room draws little in a short one.
      {
        kind: 'ribbons',
        coloring: 'single',
        color: '#33566b',
        opacity: 0.35,
        count: 700,
        tail: 120,
        lifetime: 8,
      },
    ],
    scales: [{ quantity: temperature, palette: 'blue-cream-orange' }],
    frame: { objects: 'skins' },
  };
  return {
    document: {
      ...document,
      root: {
        ...document.root,
        children: document.root.children.map((child) =>
          child.id === air
            ? {
                ...child,
                appearance: 'furnished-room' as const,
                frame: { ...child.frame, x: (left + right + wall + outdoors) / 2, y: floor / 2 },
              }
            : child,
        ),
      },
    },
    workspace: {
      ...workspace,
      viewState: {
        ...workspace.viewState,
        views: [{ ...quantities, look, lookId: 'recommended' }],
      },
      camera: { x: 0.56, y: 0.49, zoom: 0.74 },
      probes: {
        ...workspace.probes,
        point: { view: workspace.viewState.views[0].id, position: [seat.x, seat.y] },
      },
    },
  };
}

export function createFluidScene(id: FluidSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'grid-fluid-room':
      return roomScene(id, seed);
    case 'grid-fluid-campfire':
      return campfireScene(id, seed);
    case 'grid-fluid-splitter': {
      const obstacles = mediumGroup('splitter-obstacles', 'Splitter', [
        strip('upper-wall', 'Upper wall', -0.06, 1.06, 0.235, 0.265),
        strip('lower-wall', 'Lower wall', -0.06, 1.06, 0.735, 0.765),
        strip('divider', 'Divider', 0.46, 1.06, 0.48, 0.52),
        strip('gate', 'Gate', 0.4, 0.5, 0.25, 0.49),
        // The smoke comes off the back of a post, whose wake rolls it into curls.
        shape(
          'nozzle',
          'Nozzle',
          { x: 0.13, y: 0.5, size: 0.015, rotation: 0 },
          { kind: 'shape', shape: 'circle' },
        ),
      ]);
      const source = mediumGroup('dye-source', 'Smoke source', [
        shape(
          'inlet',
          'Inlet',
          { x: 0.147, y: 0.5, size: 0.036, rotation: 0 },
          { kind: 'shape', shape: 'circle' },
        ),
      ]);
      return fluidScene(
        id,
        seed,
        'Smoke',
        {
          edges: 'open',
          // Smoke shut in behind the gate only leaves by fading.
          params: {
            ...defaultGridDefinition('fluid').params,
            ...stir(1.2),
            inflow: smokeChannel.speed(0.6),
            dyeFade: 0.9,
          },
        },
        [
          { role: 'obstacles', medium: obstacles, mapping: { level: 0 } },
          { role: 'dyeSource', medium: source, mapping: { scale: 100 } },
        ],
        'value',
      );
    }
    case 'grid-fluid-cylinder': {
      // An open channel at inflow 2 (a unit box in half a second) round a cylinder 0.14 across, about 54 cells: the
      // street sheds at roughly 2.9 Hz (Strouhal 0.2). Five thin bars upstream hold dye (their depth reaches 0.01,
      // which scale 200 turns into full dye); the cylinder group is the obstacles, solid inside at level 0.
      const cylinder = {
        ...mediumGroup('cylinder', 'Cylinder', [
          shape(
            'cylinder-disc',
            'Cylinder',
            { x: 0.3, y: 0.5, size: 0.07, rotation: 0 },
            { kind: 'shape', shape: 'circle' },
          ),
        ]),
        appearance: 'metal-plate' as const,
      };
      const bars = mediumGroup(
        'dye-bars',
        'Dye bars',
        [0.3, 0.4, 0.5, 0.6, 0.7].map((y, k) =>
          strip(`dye-bar-${k}`, `Dye bar ${k + 1}`, 0.03, 0.08, y - 0.01, y + 0.01),
        ),
      );
      const scene = fluidScene(
        id,
        seed,
        'Fluid grid',
        {
          extent: wide,
          size: 384,
          edges: 'open',
          params: { ...defaultGridDefinition('fluid').params, ...stir(2), inflow: smokeChannel.speed(1) },
        },
        [
          { role: 'obstacles', medium: cylinder, mapping: { level: 0 } },
          { role: 'dyeSource', medium: bars, mapping: { scale: 200 } },
        ],
        'velocity',
      );
      // The whole channel opens between the scene card and the panel buttons.
      return { ...scene, workspace: { ...scene.workspace, camera: { x: 0.5, y: 0.5, zoom: 0.7 } } };
    }
    case 'grid-fluid-heater': {
      // A closed box seen side-on (y grows downward), a heater strip on the floor holding dye at 1, air 20 K warmer
      // than the box's, which rises in plumes of under 1 m/s; the dye fades, so the box does not fill.
      const heater = mediumGroup('heater', 'Heater', [
        { ...strip('heater-strip', 'Heater', 0.4, 0.6, 0.92, 0.96), appearance: 'radiator' },
      ]);
      const scene = fluidScene(
        id,
        seed,
        'Fluid grid',
        {
          extent: wide,
          size: 384,
          edges: 'reflect',
          params: {
            ...defaultGridDefinition('fluid').params,
            ...stir(heaterBox.speed(1.5)),
            buoyancy: heaterBox.lift(20),
            dyeFade: heaterBox.rate(0.12),
            eddyBreakup: 0.1,
          },
        },
        [{ role: 'dyeSource', medium: heater, mapping: { scale: 200 } }],
        'value',
      );
      // The whole box opens above the playback bar, so its floor heater can be dragged.
      return { ...scene, workspace: { ...scene.workspace, camera: { x: 0.5, y: 0.58, zoom: 0.7 } } };
    }
  }
}

export function createWaterScene(id: WaterSceneId, seed = 17): FieldScene {
  validateSeed(seed);
  const { objects, shown, look } = seaScene(id);
  const scene = sceneRecipe(
    id,
    seed,
    objects,
    null,
    viewQuantities(shown, { ...defaultScalarPolicy(), bounds: { min: -0.02, max: 0.02 } }),
    [],
    look,
  );
  // The round tank fits between the bars; the seas run past the window.
  return id === 'water-rotating-tank'
    ? { ...scene, workspace: { ...scene.workspace, camera: { x: 0.5, y: 0.5, zoom: 0.86 } } }
    : scene;
}

/**
 * A quantum scene (fx-sc6h2): the grid and the objects its walls and potential roles bind as siblings under an
 * scene root, the view on the wave function's phase and density. The packet is the grid's params; a packet
 * of wavenumber k has the energy α·k²/2 and moves at α·k.
 */
function quantumScene(
  id: QuantumSceneId,
  seed: number,
  grid: Partial<GridDefinition>,
  media: readonly Readonly<{
    role: string;
    object: FieldObjectDefinition;
    mapping: Readonly<Record<string, number>>;
  }>[],
  densityMax = 1,
): FieldScene {
  validateSeed(seed);
  const object: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name: 'Quantum grid',
    ...(id === 'quantum-hits' && { appearance: 'quantum-apparatus' as const }),
    ...(id === 'quantum-flux-slit' && { appearance: 'quantum-stripes' as const }),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition('quantum'),
      size: 256,
      ...grid,
      inputs: Object.fromEntries(
        media.map(({ role, object: medium, mapping }) => [role, { object: medium.id, mapping }]),
      ),
    },
  };
  return sceneRecipe(
    id,
    seed,
    [object, ...media.map(({ object: medium }) => medium)],
    null,
    viewQuantities({ object: object.id, output: 'amplitude' }),
    [],
    phaseLook([0, densityMax], false),
  );
}

const quantumParams = (patch: Record<string, number>) => ({
  ...defaultGridDefinition('quantum').params,
  ...patch,
});

/** The slit wall of the double-slit scenes: opaque, 0.02 thick, two slits a wavelength (0.08) wide and four apart. */
const slitWall = (stone = false) =>
  mediumGroup(
    'slit-wall',
    'Wall',
    [
      strip('wall-low', 'Lower wall', 0.39, 0.41, -0.3, 0.3),
      strip('wall-middle', 'Wall between the slits', 0.39, 0.41, 0.38, 0.62),
      strip('wall-high', 'Upper wall', 0.39, 0.41, 0.7, 1.3),
    ].map((wall) => (stone ? { ...wall, appearance: 'quantum-wall' as const } : wall)),
  );

export function createQuantumScene(id: QuantumSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'quantum-tunnel': {
      // A packet at wavenumber 100 (energy 12.5) meets a barrier 0.035 thick at 1.3 times its energy: 8.4 percent get
      // through on this grid, where its first cell is half as high (7.0 for a sharp one, tunnel-gauge.test.ts). The scale saturates
      // the clamp within a cell, so the barrier is flat; outside the shape the clamp floors the potential at 0.
      const height = 1.3 * ((quantumHbarOverMass * 100 ** 2) / 2);
      return quantumScene(
        id,
        seed,
        { edges: 'open', params: quantumParams({ packetWidth: 0.08, momentumX: 100 }) },
        [
          {
            role: 'potential',
            object: mediumGroup('barrier', 'Barrier', [
              { ...strip('barrier-strip', 'Barrier', 0.55, 0.585, -0.3, 1.3), appearance: 'quantum-barrier' },
            ]),
            mapping: { scale: 1e4, min: 0, max: height },
          },
        ],
        // A few hundredths of the density get through and still show; the packet itself saturates.
        0.3,
      );
    }
    case 'quantum-double-slit': {
      // An opaque wall (pinned nodes) 0.02 thick with two slits a wavelength (0.08) wide and four apart, as in Double
      // slit in a wall; the packet is wide enough to light both.
      const wall = slitWall();
      return quantumScene(
        id,
        seed,
        {
          edges: 'open',
          params: quantumParams({ packetX: 0.17, packetWidth: 0.09, momentumX: (2 * Math.PI) / 0.08 }),
        },
        [{ role: 'walls', object: wall, mapping: { level: 0 } }],
        // The fringes carry about a tenth of the packet's peak density, so the packet itself saturates.
        0.15,
      );
    }
    case 'quantum-hits': {
      // The double slit's packet and wall with the detector screen at 0.9 (fx-htpl1). The screen's dots are drawn beside
      // it (app/screen-instrument.tsx), so the wave and its hits are one picture. It waits for the first particle.
      return quantumScene(
        id,
        seed,
        {
          edges: 'open',
          waits: true,
          params: quantumParams({
            packetX: 0.17,
            packetWidth: 0.09,
            momentumX: (2 * Math.PI) / 0.08,
            screenX: 0.9,
          }),
        },
        [{ role: 'walls', object: slitWall(true), mapping: { level: 0 } }],
        0.15,
      );
    }
    case 'quantum-trap': {
      // A Gaussian well 40 deep and 0.25 wide, harmonic near its bottom with the angular frequency sqrt(2 · 40 · α) / 0.25 = 1.8 per second
      // (a period of 3.5 s); the packet starts 0.2 off centre at rest and swings through it. Reflecting edges.
      const well: FieldObjectDefinition = {
        ...scalarObjectDefaults('trap-well'),
        name: 'Trap',
        frame: { x: 0.5, y: 0.5, size: 0.25, rotation: 0 },
        motion: { mode: 'still' },
        kind: 'field',
        gain: 1,
        offset: 0,
        producer: { kind: 'influence', formula: 'blob', softness: 0.12 },
      };
      return quantumScene(
        id,
        seed,
        {
          edges: 'reflect',
          params: quantumParams({ packetX: 0.3, packetWidth: 0.03, momentumX: 0 }),
        },
        [{ role: 'potential', object: well, mapping: { scale: -40, min: -40, max: 0 } }],
      );
    }
    case 'quantum-scars': {
      // A stadium 0.9 long and 0.5 across (two straight walls 0.4 long and a half circle at each end), walled all
      // round: the walls are a box with the stadium cut out. The packet leaves the middle straight down, the
      // bouncing-ball orbit between the straight walls (k = 100, speed 0.25: a bounce every 2 s).
      const stadium = group(
        'stadium-wall',
        'Wall',
        [
          shape(
            'wall-box',
            'Outside',
            { x: 0.5, y: 0.5, size: 0.6, rotation: 0 },
            { kind: 'shape', shape: 'box', aspect: 1 },
          ),
          shape(
            'wall-hole',
            'Stadium',
            { x: 0.5, y: 0.5, size: 0.25, rotation: 0 },
            { kind: 'shape', shape: 'capsule', aspect: 1.8 },
          ),
        ],
        {
          kind: 'scalar',
          method: 'cut',
          units: 'world',
          gain: 1,
          offset: 0,
          blend: { width: 0, profile: 'circular' },
        },
      );
      return quantumScene(
        id,
        seed,
        {
          edges: 'reflect',
          params: quantumParams({ packetX: 0.5, packetY: 0.5, momentumX: 0, momentumY: 100, averaging: 15 }),
        },
        [{ role: 'walls', object: stadium, mapping: { level: 0 } }],
        0.3,
      );
    }
    case 'quantum-flux-slit': {
      // The double slit's packet and wall with a solenoid disc (0.03 radius, 7 cells) in the pier at (0.4, 0.5), without
      // flux at first; half a flux quantum moves the fringes by half a period (fx-sdgox). The cut runs from the disc to
      // the right edge; the disc keeps the packet off its start.
      const disc = shape(
        'solenoid',
        'Solenoid',
        { x: 0.4, y: 0.5, size: 0.03, rotation: 0 },
        { kind: 'shape', shape: 'circle' },
      );
      const wall = mediumGroup('slit-wall', 'Wall', [...slitWall().children, disc]);
      return quantumScene(
        id,
        seed,
        {
          edges: 'open',
          params: quantumParams({
            packetX: 0.17,
            packetWidth: 0.09,
            momentumX: (2 * Math.PI) / 0.08,
            flux: 0,
            solenoidX: 0.4,
            solenoidY: 0.5,
          }),
        },
        [{ role: 'walls', object: wall, mapping: { level: 0 } }],
        0.15,
      );
    }
  }
}

/**
 * A gas scene (fx-qbfee): the grid, its walls and its initial density as siblings under the scene root. The gas starts in
 * the left half; a gate in the wall across the box holds it there.
 */
export function createGasScene(id: GasSceneId, seed = 17): FieldScene {
  validateSeed(seed);
  const wall = (id: string, name: string, from: number, to: number): FieldObjectDefinition => ({
      ...strip(id, name, 0.48, 0.52, from, to),
      appearance: 'gas-partition',
    }),
    walls = mediumGroup('wall', 'Wall', [
      wall('wall-top', 'Wall top', 0.1, 0.38),
      wall('wall-bottom', 'Wall bottom', 0.62, 0.9),
      wall('gate', 'Gate', 0.38, 0.62),
    ]),
    left = mediumGroup('left-half', 'Left half', [strip('left-strip', 'Left half', -0.3, 0.48, 0, 1)]),
    base = defaultGridDefinition('gas'),
    object: FieldObjectDefinition = {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Gas grid',
      appearance: 'gas-box',
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...base,
        size: 100,
        extent: { width: 1.3, height: 0.6 },
        // An atom is a cell wide. Two of them in a head-on hit at this temperature stop before their middles meet.
        params: { ...base.params, count: 1200, radius: 1, stiffness: 10000, temperature: 40 },
        inputs: {
          walls: { object: walls.id, mapping: { level: 0 } },
          initial: { object: left.id, mapping: { scale: 200 } },
        },
      },
    };
  return sceneRecipe(
    id,
    seed,
    [object, walls, left],
    null,
    viewQuantities(
      { object: object.id, output: 'value' },
      { ...defaultScalarPolicy(), bounds: { min: 0, max: 1 } },
    ),
    [],
    { layers: [], frame: { objects: 'skins' } },
  );
}

const pressureOf = (object: string) =>
  viewQuantities({ object, kind: 'scalar', output: 'named', name: 'pressure' }, defaultScalarPolicy());

/** Gas-dynamics scenes (fx-0maku): the grid and what shapes it as siblings under the scene root, the view on the pressure. */
export function createGasDynamicsScene(id: GasDynamicsSceneId, seed = 17): FieldScene {
  validateSeed(seed);
  if (id === blastSceneId) {
    const { grid, solids, microphone, look } = blastScene(),
      scene = sceneRecipe(id, seed, [grid, solids, microphone], null, pressureOf(grid.id), [], look);
    // Near enough for the house, with the sky the front runs up into.
    return { ...scene, workspace: { ...scene.workspace, camera: { x: 0.625, y: 0.57, zoom: 1.25 } } };
  }
  if (id === districtSceneId) {
    const { grid, houses, gauges, look } = districtScene();
    return sceneRecipe(id, seed, [grid, houses, ...gauges], null, pressureOf(grid.id), [], look);
  }
  if (id === boomSceneId) {
    const { grid, solids, microphone, look } = boomScene();
    return sceneRecipe(id, seed, [grid, solids, microphone], null, pressureOf(grid.id), [], look);
  }
  if (id === bubbleSceneId) {
    const { grid, walls, rings, look } = bubbleScene();
    return sceneRecipe(id, seed, [grid, walls, rings], null, pressureOf(grid.id), [], look);
  }
  if (id === bulletSceneId) {
    const { grid, bodies, look } = bulletScene();
    return sceneRecipe(id, seed, [grid, bodies], null, pressureOf(grid.id), [], look);
  }
  const { grid, left, look } = tubeScene();
  return sceneRecipe(id, seed, [grid, left], null, pressureOf(grid.id), [], look);
}

const needleTurn = { from: 'view', derive: [{ op: 'phase' }] } as const;
/** The Vortices view of desktop-preset-catalogue.json: the way of each needle as a colour, the whirls marked. */
const whirlLook: Look = {
  layers: [
    { kind: 'field', quantity: needleTurn, draw: 'cyclic', cyclicWeight: 'none' },
    { kind: 'analysis', phaseSingularities: true },
  ],
  scales: [{ quantity: needleTurn, palette: 'twilight' }],
  frame: { readout: true },
};

/**
 * A spin scene: the Ising or XY grid and the sources its temperature and field roles bind, as siblings under an
 * scene root.
 */
function spinScene(
  id: SpinSceneId,
  seed: number,
  solver: 'ising' | 'xy',
  name: string,
  params: Record<string, number>,
  media: readonly Readonly<{
    role: string;
    object: FieldObjectDefinition;
    mapping: Readonly<Record<string, number>>;
  }>[],
): FieldScene {
  validateSeed(seed);
  const object: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name,
    ...(id === 'spin-curie' && { appearance: 'ising-sites' as const }),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition(solver),
      size: 256,
      extent: spinExtent,
      params: { ...defaultGridDefinition(solver).params, ...params },
      inputs: Object.fromEntries(
        media.map(({ role, object: medium, mapping }) => [role, { object: medium.id, mapping }]),
      ),
    },
  };
  const ising = solver === 'ising';
  return sceneRecipe(
    id,
    seed,
    [object, ...media.map(({ object: medium }) => medium)],
    null,
    ising
      ? viewQuantities(
          { object: object.id, output: 'value' },
          { ...defaultScalarPolicy(), bounds: { min: -1, max: 1 } },
        )
      : viewQuantities({ object: object.id, output: 'amplitude' }),
    [],
    ising ? patchLook(recommendedFieldLook(id), { scale: { palette: 'classic' } }) : whirlLook,
  );
}

/**
 * Swings between -1 and 1 with scene time (period 2π s): 2 · (0.5 + 0.5 sin(6x′ − t)) - 1 with x′ = (x − frame x) / size.
 * On a frame this much wider than the grid it is the same everywhere to a hundredth of its width.
 */
const swing = () =>
  group(
    'sweep',
    'Swing of the push',
    [
      {
        ...scalarObjectDefaults('sweep-wave'),
        name: 'Plane wave',
        frame: { x: 0.5, y: 0.5, size: 1000, rotation: 0 },
        motion: { mode: 'still' },
        kind: 'field',
        gain: 1,
        offset: 0,
        producer: { kind: 'influence', formula: 'wave', softness: 1 },
      },
    ],
    { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 2, offset: -0.5 },
  );

/** Rutherford's head-on closest approach, in world units. */
const rutherfordApproach = 0.02;

/**
 * Rutherford scattering (fx-zyjcb): a beam of falling ribbons fired along +x past a repelling nucleus, a mass well
 * of strength 1 under a group of gain -1 (a peak G/r, Still, as the lensing scenes flip theirs) whose 0.01 core lies
 * inside the approach. A ribbon of fall strength S and speed v turns at r = 2·S·G/v² head-on, so the beam's speed is
 * set for `rutherfordApproach`; one with impact parameter below half of it (a share of 0.02/0.6 of the line) turns
 * back.
 */
export function createRutherfordScene(seed = 17): FieldScene {
  validateSeed(seed);
  const id = 'gravity-rutherford',
    nucleus: FieldObjectDefinition = {
      ...scalarObjectDefaults('nucleus'),
      name: 'Nucleus',
      frame: { x: 0.5, y: 0.5, size: 0.01, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'field',
      gain: 1,
      offset: 0,
      producer: { kind: 'influence', formula: 'well', softness: 1 },
    },
    view = group('nucleus-view', 'Nucleus potential', [nucleus], {
      kind: 'scalar',
      method: 'sum',
      units: 'dimensionless',
      gain: -1,
      offset: 0,
    });
  return recipe(
    id,
    seed,
    view,
    viewQuantities(
      { object: view.id, output: 'value' },
      { ...defaultScalarPolicy(), bounds: { min: 0, max: 0.5 } },
    ),
    [nucleus.id],
    patchLook(recommendedFieldLook(id), {
      scale: { palette: 'inferno', colorRange: 'fixed', fixedBounds: { min: 0, max: 0.5 } },
      layers: {
        ribbons: {
          count: 400,
          follow: 'fall',
          strength: 1,
          start: 'line',
          line: [
            [0.02, 0.2],
            [0.02, 0.8],
          ],
          birth: { kind: 'beam', direction: 0, speed: Math.sqrt((2 * gravityConstant) / rutherfordApproach) },
          lifetime: 10,
          tail: 120,
          width: 0.5,
          coloring: 'single',
          color: '#ffb35c',
        },
      },
    }),
  );
}

/** A gravity scene's body: a mass well of mass `mass` whose core (softness × size) is `core` world units. */
type Body = Readonly<{
  id: string;
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  mass: number;
  core: number;
  color: string;
  motion?: CompositionMotion;
  /** Holds its place and only pulls. */
  still?: true;
  appearance?: ObjectAppearance;
}>;

/** The bodies with the centre of mass's velocity taken off, so the system stays put instead of drifting into the walls. */
function atRest(bodies: readonly Body[]): Body[] {
  const total = bodies.reduce((sum, body) => sum + body.mass, 0),
    vx = bodies.reduce((sum, body) => sum + body.mass * body.vx, 0) / total,
    vy = bodies.reduce((sum, body) => sum + body.mass * body.vy, 0) / total;
  return bodies.map((body) => ({ ...body, vx: body.vx - vx, vy: body.vy - vy }));
}

/** The shipped unequal-mass binary at apoapsis: G=0.02, a=0.26, e=0.4, lap ≈4.4 scene seconds. */
function binaryStarBodies(): Body[] {
  const [m1, m2, a, e] = [1, 0.6, 0.26, 0.4],
    total = m1 + m2,
    r = a * (1 + e),
    speed = Math.sqrt(gravityConstant * total * ((1 - e) / r));
  return atRest([
    {
      id: 'primary',
      name: 'Big star',
      x: 0.5 - (r * m2) / total,
      y: 0.5,
      vx: 0,
      vy: (speed * m2) / total,
      mass: m1,
      core: 0.03,
      color: '#ffd54f',
      appearance: 'gravity-star',
    },
    {
      id: 'companion',
      name: 'Small star',
      x: 0.5 + (r * m1) / total,
      y: 0.5,
      vx: 0,
      vy: (-speed * m1) / total,
      mass: m2,
      core: 0.025,
      color: '#ff8a65',
      appearance: 'gravity-star',
    },
  ]);
}

function gravityBodyField(body: Body): FieldObjectDefinition {
  return {
    ...scalarObjectDefaults(body.id),
    name: body.name,
    // Size is the core: softness 1, so the drawn well and its contact radius are the core.
    frame: { x: body.x, y: body.y, size: body.core, rotation: 0 },
    initialVelocity: { x: body.vx, y: body.vy },
    ...(body.motion ? { motion: body.motion } : body.still ? { motion: { mode: 'still' } } : {}),
    kind: 'field',
    gain: body.mass,
    offset: 0,
    ...(body.appearance && { appearance: body.appearance }),
    color: body.color,
    producer: { kind: 'influence', formula: 'well', softness: 1 },
  };
}

/**
 * A body on a Kepler orbit of semi-major axis `a` and eccentricity `e` about a mass `m` at the centre, starting at
 * periapsis in direction `angle` (radians, y down on screen) and turning counter-clockwise on screen.
 */
function keplerBody(
  body: Omit<Body, 'x' | 'y' | 'vx' | 'vy'>,
  m: number,
  a: number,
  e: number,
  angle: number,
): Body {
  const r = a * (1 - e),
    speed = Math.sqrt((gravityConstant * (m + body.mass) * (1 + e)) / r),
    cos = Math.cos(angle),
    sin = Math.sin(angle);
  // Counter-clockwise on screen with y down is the direction (sin, -cos) from the outward (cos, sin).
  return { ...body, x: 0.5 + r * cos, y: 0.5 + r * sin, vx: speed * sin, vy: -speed * cos };
}

/**
 * Bodies under Gravity in one sum group, so every pair pulls (pair forces act only between siblings), drawn as
 * the potential on Berlin: wells glow blue out of a black zero. Fall ribbons at strength 1 feel the masses' pull.
 */
function gravityRecipe(
  id: GravitySceneId,
  seed: number,
  name: string,
  bodies: readonly Body[],
  depth: number,
  ribbons: NonNullable<NonNullable<LookPatch['layers']>['ribbons']>,
  options: Readonly<{
    motionSettings?: Partial<MotionSettings>;
    look?: LookPatch;
    domain?: FieldObjectDefinition['domain'];
  }> = {},
): FieldScene {
  const system: FieldGroupDefinition = {
    ...group(
      `${id}-system`,
      name,
      bodies.map((body) => ({
        ...gravityBodyField(body),
        ...(options.domain && { domain: options.domain }),
      })),
      { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
    ),
    memberMotion: { mode: 'gravity', settings: { ...defaultMotionSettings, ...options.motionSettings } },
  };
  const bounds = { min: -depth, max: depth };
  const scene = recipe(
    id,
    seed,
    system,
    viewQuantities({ object: system.id, output: 'value' }, { ...defaultScalarPolicy(), bounds }),
    [system.id],
    patchLook(
      patchLook(recommendedFieldLook(id), {
        scale: { palette: 'berlin', colorRange: 'fixed', fixedBounds: bounds },
        layers: {
          trails: { seconds: id === 'gravity-solar-system' ? 0.6 : 8 },
          ribbons: {
            follow: 'fall',
            strength: 1,
            coloring: 'single',
            color: '#ffb35c',
            ...ribbons,
            ...(id === 'gravity-solar-system' && { hidden: true }),
          },
        },
        frame: { objects: 'skins' },
      }),
      options.look ?? {},
    ),
  );
  return id === 'gravity-solar-system'
    ? {
        ...scene,
        document: {
          ...scene.document,
          callouts: [
            { id: 'earth', text: 'Earth', anchor: { kind: 'object', object: 'earth' } },
            {
              id: 'scale-note',
              text: 'Not to scale',
              anchor: { kind: 'world', point: { x: 0.79, y: 0.22 } },
            },
          ],
        },
      }
    : scene;
}

/**
 * Distances and masses chosen to read well, not to scale: eight planets on gently eccentric orbits round a Sun of 1,
 * light enough (Jupiter 1e-4) that orbits this close together stay apart, as the real ones' wider spacing lets them.
 */
const solarPlanets = [
  { name: 'Mercury', a: 0.075, e: 0.2, mass: 0.00001, core: 0.006, color: '#b8afa5' },
  { name: 'Venus', a: 0.11, e: 0.01, mass: 0.00003, core: 0.008, color: '#e6c080' },
  { name: 'Earth', a: 0.145, e: 0.02, mass: 0.00003, core: 0.008, color: '#64b5f6' },
  { name: 'Mars', a: 0.185, e: 0.06, mass: 0.00001, core: 0.007, color: '#ef7960' },
  { name: 'Jupiter', a: 0.25, e: 0.04, mass: 0.0001, core: 0.014, color: '#e4ad7c' },
  { name: 'Saturn', a: 0.315, e: 0.05, mass: 0.00006, core: 0.012, color: '#d9c68a' },
  { name: 'Uranus', a: 0.375, e: 0.03, mass: 0.00002, core: 0.01, color: '#80deea' },
  { name: 'Neptune', a: 0.43, e: 0.01, mass: 0.00002, core: 0.01, color: '#798fe8' },
] as const;

/**
 * The Chenciner–Montgomery figure-eight (G = m = 1, period 6.3259): body 1 at r, body 2 at -r, body 3 at the
 * centre, with v1 = v2 = -v3 / 2.
 */
const figureEight = {
  r: [0.97000436, -0.24308753],
  v3: [-0.93240737, -0.86473146],
} as const;
/** World units per figure-eight unit and the bodies' mass: the figure spans about 0.65 world, a lap in about 5 s. */
export const figureEightScale = { length: 0.3, mass: 2 } as const;
/** The figure-eight's core, 0.5% of its size (2 units): any softer and the figure comes apart (fx-7cwoq's probe). */
const figureEightCore = 0.005 * 2 * figureEightScale.length;

export function createGravityScene(id: GravitySceneId, seed = 17): FieldScene {
  validateSeed(seed);
  const star = '#ffd54f';
  switch (id) {
    case 'gravity-solar-system': {
      const sun = 1;
      const planets = solarPlanets.map((planet, index) =>
        keplerBody(
          { id: planet.name.toLowerCase(), ...planet, appearance: 'gravity-planet' },
          sun,
          planet.a,
          planet.e,
          // Spread round the Sun so the planets do not start in a line.
          index * 2.4,
        ),
      );
      return gravityRecipe(
        id,
        seed,
        'Solar system',
        atRest([
          {
            id: 'sun',
            name: 'Sun',
            x: 0.5,
            y: 0.5,
            vx: 0,
            vy: 0,
            mass: sun,
            core: 0.03,
            color: star,
            appearance: 'gravity-star',
          },
          ...planets,
        ]),
        0.5,
        { birth: { kind: 'orbit', sense: 1 }, count: 600, lifetime: 10, tail: 60, opacity: 0.35 },
      );
    }
    case 'gravity-binary-stars': {
      return gravityRecipe(
        id,
        seed,
        'Binary stars',
        binaryStarBodies(),
        0.6,
        { count: 500, lifetime: 10, tail: 80, opacity: 0.35, hidden: true },
        // Only the stars and the paths they take: a lap is a little longer than what the trails keep.
        {
          look: {
            layers: { field: { hidden: true }, trails: { seconds: 4, opacity: 0.8 } },
            frame: { orbitPaths: true },
          },
        },
      );
    }
    case 'gravity-two-galaxies':
      // Two mass-one cores with their own rings of stars pass close by and pull a bridge and tails out of one another.
      // They stay bound, so they turn back inside the picture and meet again about every 15 s.
      return gravityRecipe(
        id,
        seed,
        'Two galaxies',
        [
          {
            id: 'galaxy-a',
            name: 'Left galaxy',
            x: 0.22,
            y: 0.39,
            vx: 0.13,
            vy: 0,
            mass: 1,
            core: 0.02,
            color: star,
            appearance: 'gravity-star',
          },
          {
            id: 'galaxy-b',
            name: 'Right galaxy',
            x: 0.78,
            y: 0.61,
            vx: -0.13,
            vy: 0,
            mass: 1,
            core: 0.02,
            color: '#64b5f6',
            appearance: 'gravity-star',
          },
        ],
        2.5,
        {
          follow: 'fall',
          birth: { kind: 'orbit', sense: 1 },
          start: 'sources',
          sourceRing: { inner: 0.08, outer: 0.15 },
          // Points of light, each with a tail too short to draw its orbit.
          count: 1600,
          lifetime: 25,
          tail: 5,
          width: 2,
          opacity: 1,
          color: '#dfe9ff',
        },
        // Heavier or lighter ones fly farther than the picture is wide: no wall near it throws them back.
        { domain: { x: 0.5, y: 0.5, size: 8, rotation: 0 } },
      );
    case 'gravity-tidal-breakup':
      return createTidalScene(id, seed);
    case 'gravity-figure-eight': {
      const { length, mass } = figureEightScale,
        velocity = Math.sqrt((gravityConstant * mass) / length),
        [rx, ry] = figureEight.r,
        [vx, vy] = figureEight.v3;
      const body = (name: string, x: number, y: number, bvx: number, bvy: number, color: string): Body => ({
        id: name.toLowerCase(),
        name,
        x: 0.5 + x * length,
        y: 0.5 + y * length,
        vx: bvx * velocity,
        vy: bvy * velocity,
        mass,
        core: figureEightCore,
        color,
        appearance: 'gravity-star',
      });
      return gravityRecipe(
        id,
        seed,
        'Figure-eight',
        [
          body('First', rx, ry, -vx / 2, -vy / 2, '#ffd54f'),
          body('Second', -rx, -ry, -vx / 2, -vy / 2, '#64b5f6'),
          body('Third', 0, 0, vx, vy, '#ef7960'),
        ],
        // Masses of 2 fill the picture at the others' depth.
        3,
        { count: 300, lifetime: 6, tail: 60, opacity: 0.35, hidden: true },
      );
    }
    case 'gravity-slingshot':
      return createSlingshotScene(id, seed);
    case 'gravity-lagrange':
      return createLagrangeScene(id, seed);
    case 'gravity-sandbox':
      // One heavy star, so a mass you add and throw orbits at once (fx-44mu6): a new source weighs 1. The star holds
      // its place, so a throw's momentum does not carry the pair into a wall.
      return gravityRecipe(
        id,
        seed,
        'Sandbox',
        [
          {
            id: 'star',
            name: 'Star',
            x: 0.5,
            y: 0.5,
            vx: 0,
            vy: 0,
            mass: sandboxStarMass,
            core: 0.03,
            color: star,
            still: true,
            appearance: 'gravity-star',
          },
        ],
        1,
        { birth: { kind: 'orbit', sense: 1 }, count: 800, lifetime: 10, tail: 60, opacity: 0.35 },
      );
  }
}
/**
 * A probe crossing just behind Jupiter: the pull swings it round and the planet drags it along, so it leaves at 3.6 times
 * its speed, though the planet sees it leave as fast as it came. Not bound at any time, and to scale (model/flyby.ts).
 */
function createSlingshotScene(id: 'gravity-slingshot', seed: number): FieldScene {
  // The planet climbs to the upper right and the probe drops in from the left; it is flung out to the right. Turned like
  // this, the flight keeps inside the picture and clear of the bars at every speed the card offers the planet.
  const climb = -Math.PI / 3;
  const scene = gravityRecipe(
    id,
    seed,
    'Slingshot',
    [
      {
        id: 'planet',
        name: 'Planet',
        x: 0.27,
        y: 0.795,
        vx: jupiter.speed * Math.cos(climb),
        vy: jupiter.speed * Math.sin(climb),
        mass: jupiter.mass,
        core: jupiter.radius,
        color: '#e4ad7c',
      },
    ],
    0.3,
    { hidden: true },
    // Dark where nothing pulls, light where the planet does.
    { look: { scale: { palette: 'frost', reversed: true, fixedBounds: { min: -0.4, max: 0 } } } },
  );
  const [system] = scene.document.root.children as readonly [FieldGroupDefinition];
  const probe: FieldObjectDefinition = {
    ...testBody('probe', 'Probe', '#ffc27d'),
    frame: { x: 0.1857, y: 0.3419, size: 0.006, rotation: 0 },
    initialVelocity: { x: 0.0306, y: 0.0739 },
    motion: withMotionRelease({ mode: 'inherit' }, 'slingshot'),
  };
  const flight: FieldGroupDefinition = {
    ...system,
    appearance: 'flyby',
    children: [...system.children.map((node) => ({ ...node, appearance: 'gravity-planet' as const })), probe],
  };
  return {
    ...scene,
    document: { ...scene.document, root: { ...scene.document.root, children: [flight] } },
    workspace: withLoop(withZoom(scene.workspace, 1.24), 4.8),
  };
}
/**
 * Sun, planet and small bodies near the five places that turn with the planet. The picture is the potential in the
 * planet's turning frame: the pull of both plus the swing outwards, so L4 and L5 are its two hilltops and L1 to L3 its
 * passes. That a hilltop holds a body is the turning's work, and only for a planet lighter than 1/25 of the Sun.
 */
function createLagrangeScene(id: 'gravity-lagrange', seed: number): FieldScene {
  const { sun, planet, swing, bodies } = lagrangeStarts(0.02);
  const mass = (
    body: Pick<Body, 'id' | 'name' | 'core' | 'color'>,
    start: typeof sun,
    look: ObjectAppearance,
  ) => ({
    ...gravityBodyField({
      ...body,
      ...start.frame,
      vx: start.initialVelocity.x,
      vy: start.initialVelocity.y,
      mass: start.mass,
    }),
    appearance: look,
  });
  const system: FieldGroupDefinition = {
    ...group(
      `${id}-system`,
      'Sun, planet and small bodies',
      [
        mass({ id: 'sun', name: 'Sun', core: 0.03, color: '#ffd54f' }, sun, 'gravity-star'),
        mass({ id: 'planet', name: 'Planet', core: 0.012, color: '#64b5f6' }, planet, 'gravity-planet'),
        ...bodies.map(({ frame, initialVelocity, ...body }) => {
          const small = testBody(body.id, body.name, body.color);
          return { ...small, frame: { ...small.frame, ...frame }, initialVelocity };
        }),
      ],
      { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
    ),
    appearance: 'lagrange-points',
    memberMotion: { mode: 'inherit' },
  };
  // A sink this wide is a parabola over the picture: gain (1 / (1 + r^2 / 0.12 size^2) - 1) is -swing r^2 / 2 within 1%.
  const wide = 15,
    height = (swing / 2) * 0.12 * wide ** 2;
  const living: FieldGroupDefinition = {
    ...group(
      `${id}-turning`,
      'Potential as the planet sees it',
      [
        system,
        {
          ...scalarObjectDefaults('swing'),
          name: 'Swing outwards',
          frame: { x: 0.5, y: 0.5, size: wide, rotation: 0 },
          motion: { mode: 'still' },
          kind: 'field',
          gain: height,
          offset: -1,
          producer: { kind: 'influence', formula: 'sink', softness: 0.12 },
        },
      ],
      { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
    ),
    memberMotion: { mode: 'gravity', settings: { ...defaultMotionSettings } },
  };
  // The hilltops lie at -0.101: a scale that ends well above them stays dark there, so the bodies stand out.
  const bounds = { min: -0.122, max: -0.06 };
  const scene = recipe(
    id,
    seed,
    living,
    viewQuantities(
      { object: living.id, output: 'value' },
      {
        ...defaultScalarPolicy(),
        bounds: { min: -0.6, max: 0.6 },
      },
    ),
    [living.id],
    patchLook(recommendedFieldLook(id), {
      scale: { palette: 'frost', colorRange: 'fixed', fixedBounds: bounds },
      layers: { contours: { levels: { count: 16 } }, trails: { seconds: 8 } },
    }),
  );
  return { ...scene, workspace: withZoom(scene.workspace, 1.2) };
}
/** A moon held together by nothing but its pieces' pull on each other, on a round orbit inside the limit (model/tide.ts). */
function createTidalScene(id: 'gravity-tidal-breakup', seed: number): FieldScene {
  const planet = { x: 0.56, y: 0.5 },
    colors = { near: '#ffb35c', middle: '#efe6d6', far: '#7cc4f5' };
  const scene = gravityRecipe(
    id,
    seed,
    'Planet and moon',
    [
      {
        id: 'planet',
        name: 'Planet',
        ...planet,
        vx: 0,
        vy: 0,
        mass: 1,
        core: tidePlanetRadius,
        color: '#d9c08a',
        still: true,
      },
    ],
    0.5,
    { hidden: true },
    {
      motionSettings: { collision: 'bounce', restitution: 0.5 },
      look: {
        scale: { palette: 'frost', reversed: true, fixedBounds: { min: -0.8, max: 0 } },
        layers: { trails: { seconds: 1.5 } },
      },
    },
  );
  const [system] = scene.document.root.children as readonly [FieldGroupDefinition];
  const flight: FieldGroupDefinition = {
    ...system,
    appearance: 'tidal-moon',
    children: [
      ...moonPieces(planet, 1, 0.205, 0.6).map(({ side, frame, initialVelocity }, at) => ({
        ...testBody(`piece-${at + 1}`, `Piece ${at + 1}`, colors[side]),
        gain: pieceMass,
        frame,
        initialVelocity,
      })),
      // Drawn last, so that a piece that dips to it goes behind it.
      ...system.children.map((node) => ({ ...node, appearance: 'gravity-planet' as const })),
    ],
  };
  return {
    ...scene,
    document: { ...scene.document, root: { ...scene.document.root, children: [flight] } },
    workspace: withZoom(scene.workspace, 1.2),
  };
}
/** The Sandbox star's mass: five new sources' worth, so a throw of a few tenths of a world unit a second orbits. */
const sandboxStarMass = 5;

export function createSpinScene(id: SpinSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'spin-curie': {
      // All atoms start pointing one way: warmed from there, the pull follows Onsager's curve down to nothing at 2.269.
      // From a random start it would be nothing at any temperature, since the two camps cancel.
      const start = mediumGroup('start', 'All up at the start', [
        strip('start-strip', 'Start', -3, 4, -3, 4),
      ]);
      return spinScene(id, seed, 'ising', 'Ising grid', { temperature: 2, sweeps: 120 }, [
        { role: 'initial', object: start, mapping: { level: 0 } },
      ]);
    }
    case 'spin-hysteresis':
      // At T = 1.9, below the Curie point at 2.269, the magnet flips at a push of about 0.2 within a few seconds.
      return spinScene(id, seed, 'ising', 'Ising grid', { temperature: 1.9, sweeps: 120 }, [
        { role: 'field', object: swing(), mapping: { scale: 0 } },
      ]);
    case 'spin-kt': {
      // The temperature rises evenly from 0.3 at the left edge to 1.5 at the right one, by the depth inside a strip that
      // starts at the left edge, and crosses the transition at 0.89 in the middle.
      const left = 0.5 - spinExtent.width / 2,
        ramp = mediumGroup('ramp', 'Temperature ramp', [strip('ramp-strip', 'Ramp', left, left + 5, -2, 3)]);
      return spinScene(id, seed, 'xy', 'XY grid', { temperature: 0.3, sweeps: 120 }, [
        { role: 'temperature', object: ramp, mapping: { scale: 1.2 / spinExtent.width } },
      ]);
    }
  }
}

/**
 * A Poisson scene (fx-tcgex): the grid and its conductor and ground groups as siblings under the scene root,
 * the view on the potential in `bounds` with its equipotentials drawn, or on the strength of what is `shown`.
 */
function poissonScene(
  id: 'grid-poisson-capacitor' | PoissonExampleSceneId,
  seed: number,
  name: string,
  grid: Partial<GridDefinition>,
  media: readonly GridMedium[],
  bounds: Readonly<{ min: number; max: number }>,
  shown?: PoissonShown,
): FieldScene {
  validateSeed(seed);
  const object: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name,
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition('poisson'),
      extent: wide,
      edges: 'reflect',
      size: 256,
      ...grid,
      inputs: Object.fromEntries(
        media.map(({ role, medium, mapping }) => [role, { object: medium.id, mapping }]),
      ),
    },
  };
  return sceneRecipe(
    id,
    seed,
    [object, ...media.map(({ medium }) => medium)],
    null,
    viewQuantities(
      shown
        ? { object: object.id, kind: 'vector', output: 'named', name: shown.output }
        : { object: object.id, output: 'value' },
      { ...defaultScalarPolicy(), bounds: { ...bounds } },
    ),
    [],
    shown
      ? poissonStrengthLook(shown)
      : patchLook(recommendedFieldLook(id), {
          layers: { contours: { threshold: { hidden: true }, levels: { count: 14, colored: false } } },
        }),
  );
}

/** Opens on how strong the field or the current is, with streaks along it that end where next to none is left. */
function poissonStrengthLook({ output, streaks }: PoissonShown): Look {
  const vector = { from: 'subject-object', output: 'named', name: output, kind: 'vector' } as const;
  const strength: QuantityRef = { ...vector, derive: [{ op: 'magnitude' }] };
  return {
    layers: [
      { kind: 'field', quantity: strength, draw: 'palette' },
      {
        kind: 'ribbons',
        quantity: vector,
        coloring: 'single',
        ...(streaks === undefined
          ? { follow: 'even', count: 1000 }
          : { follow: 'capped', strength: streaks, count: 700, color: '#cfe3ff' }),
      },
    ],
    scales: [{ quantity: strength, palette: output === 'field' ? 'magma' : 'viridis', colorRange: 'field' }],
    frame: { objects: 'skins', readout: true },
  };
}

export function createPoissonScene(
  id: 'grid-poisson-capacitor' | PoissonExampleSceneId,
  seed = 17,
): FieldScene {
  switch (id) {
    case 'grid-poisson-capacitor': {
      // The upper plate holds 1 and the lower plate is grounded. Rotating the pair preserves its 0.15 gap,
      // 0.7 length and near-uniform V/d in the middle.
      const plate = (id: string, y: number) =>
        shape(
          id,
          'Plate',
          { x: 0.5, y, size: 0.35, rotation: Math.PI / 2 },
          { kind: 'shape', shape: 'box', aspect: 0.01 / 0.35 },
        );
      const live = {
        ...mediumGroup('live-plate', 'Live plate', [plate('live-strip', 0.415)]),
        appearance: 'metal-plate' as const,
      };
      const ground = {
        ...mediumGroup('ground-plate', 'Grounded plate', [plate('ground-strip', 0.585)]),
        appearance: 'metal-plate' as const,
      };
      const scene = poissonScene(
        id,
        seed,
        'Poisson grid',
        {},
        [
          { role: 'conductor', medium: live, mapping: { level: 0, held: 1 } },
          { role: 'ground', medium: ground, mapping: { level: 0 } },
        ],
        { min: 0, max: 1 },
      );
      const wire = (id: string, name: string, y: number, points: readonly ViewPoint[]): DecorProp => {
        const x = 0.69;
        const size = 0.2;
        return {
          id,
          name,
          kind: 'wires',
          frame: { x, y, size, rotation: 0 },
          route: points.map((point) => ({ x: (point.x - x) / size, y: (point.y - y) / size })),
        };
      };
      const grid = scene.workspace.viewState.views[0].subject.object;
      return {
        ...scene,
        document: {
          ...scene.document,
          props: [
            wire('live-lead', 'Live lead', 0.37, [
              { x: 0.5, y: 0.405 },
              { x: 0.5, y: 0.29 },
              { x: 0.875, y: 0.29 },
              { x: 0.875, y: 0.466 },
            ]),
            wire('ground-lead', 'Ground lead', 0.63, [
              { x: 0.5, y: 0.595 },
              { x: 0.5, y: 0.71 },
              { x: 0.875, y: 0.71 },
              { x: 0.875, y: 0.529 },
            ]),
            {
              id: 'circuit-battery',
              kind: 'battery',
              name: 'Battery',
              frame: { x: 0.875, y: 0.5, size: 0.035, rotation: -Math.PI / 2 },
            },
          ],
          callouts: [
            {
              id: 'conductor-potential',
              text: '',
              anchor: { kind: 'poisson-plate', grid, role: 'conductor', unit: 'V' },
            },
            {
              id: 'ground-potential',
              text: 'ground',
              anchor: { kind: 'poisson-plate', grid, role: 'ground', unit: 'V' },
            },
            { id: 'fringe', text: 'Fringe field', anchor: { kind: 'world', point: { x: 0.72, y: 0.51 } } },
          ],
        },
      };
    }
    default: {
      const definition = poissonSceneMedia(id),
        metadata = poissonSceneCatalogue.find((scene) => scene.id === id)!,
        media = Object.entries(definition.inputs).map(([role, input]) => ({
          role,
          medium: input.source,
          mapping: input.input.mapping,
        }));
      return poissonScene(id, seed, metadata.name, {}, media, definition.bounds, definition.shown);
    }
  }
}

/** A growth scene: the grid with its seed and ground as siblings under the scene root (`growth-scenes.ts`). */
export function createGrowthScene(id: GrowthSceneId, seed = 17): FieldScene {
  validateSeed(seed);
  const { appearance, grid, inputs, others = [], output, look, camera } = growthScene(id);
  const object: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name: 'Growth grid',
    appearance,
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition('growth'),
      ...grid,
      inputs: { conductor: inputs.conductor.input, ground: inputs.ground.input },
    },
  };
  const scene = sceneRecipe(
    id,
    seed,
    [object, inputs.conductor.source, inputs.ground.source, ...others],
    null,
    viewQuantities(
      { object: object.id, ...output },
      { ...defaultScalarPolicy(), bounds: { min: 0, max: 1 } },
    ),
    [],
    look,
  );
  return { ...scene, workspace: { ...scene.workspace, camera } };
}

/** A wind tunnel scene: the grid and its bodies as siblings under the scene root, viewed as the wind's velocity. */
export function createWindScene(id: WindSceneId, seed = 17): FieldScene {
  validateSeed(seed);
  const { grid, obstacles, look } = windSceneParts(id);
  const scene = sceneRecipe(
    id,
    seed,
    [grid, ...(obstacles ? [obstacles] : [])],
    null,
    viewQuantities({ object: grid.id, output: 'velocity', meaning: 'velocity' }),
    [],
    look,
  );
  return grid.kind === 'grid' && labSetup(grid.grid)
    ? { ...scene, workspace: { ...scene.workspace, camera: labCamera } }
    : scene;
}

/** A stirred bowl (model/vessel-scenes.ts), which draws itself. */
function createVesselScene(id: VesselSceneId, seed: number): FieldScene {
  validateSeed(seed);
  const { grid, look } = vesselSceneParts(id);
  return sceneRecipe(
    id,
    seed,
    [grid],
    null,
    viewQuantities({ object: grid.id, output: 'velocity', meaning: 'velocity' }),
    [],
    look,
  );
}

/** A block of buildings, a bridge, a pane, a machine or sand (model/city-scenes.ts, bridge-scenes.ts, glass-scene.ts …), which draws itself. */
function createBuiltScene(
  id:
    | CitySceneId
    | BridgeSceneId
    | TowerSceneId
    | TornadoSceneId
    | TreeSceneId
    | StringsSceneId
    | AvalancheSceneId
    | HeatPumpSceneId
    | SandSceneId
    | PistonSceneId
    | CloudChamberSceneId
    | ShipSceneId
    | GlassSceneId
    | WineSceneId
    | DropSceneId
    | PlasticSceneId
    | MotorSceneId
    | StirlingSceneId
    | PetrolSceneId
    | TokamakSceneId
    | BuildingSceneId
    | FaultSceneId
    | MachineRoomSceneId
    | SolarWindSceneId
    | SteamSceneId,
  seed: number,
): FieldScene {
  validateSeed(seed);
  const parts: Readonly<{ grid: GridFieldObject; look: Look; others?: readonly FieldObjectDefinition[] }> =
    id === 'bridge-trucks'
      ? bridgeSceneParts(id)
      : id === 'save-the-tower'
        ? towerSceneParts(id)
        : id === 'load-the-ship'
          ? shipSceneParts(id)
          : id === 'tornado'
            ? tornadoSceneParts(id)
            : id === 'tree-storm'
              ? treeSceneParts(id)
              : id === 'two-strings'
                ? stringsSceneParts(id)
                : id === 'avalanche'
                  ? avalancheSceneParts(id)
                  : id === 'fridge-cycle'
                    ? heatPumpSceneParts(id)
                    : id === 'sand-chains'
                      ? sandSceneParts(id)
                      : id === 'piston-boiling'
                        ? pistonSceneParts(id)
                        : id === 'cloud-chamber'
                          ? cloudChamberSceneParts(id)
                          : id === 'glass-tension'
                            ? glassSceneParts(id)
                            : id === 'wine-glass'
                              ? wineSceneParts(id)
                              : id === 'force-lab'
                                ? plasticSceneParts(id)
                                : id === 'building-fall'
                                  ? buildingSceneParts(id)
                                  : id === 'quake-fault'
                                    ? faultSceneParts(id)
                                    : id === 'house-two-machines'
                                      ? machineRoomSceneParts(id)
                                      : id === 'motor-lamps'
                                        ? motorSceneParts(id)
                                        : id === 'petrol-engine'
                                          ? petrolSceneParts(id)
                                          : id === 'stirling-engine'
                                            ? stirlingSceneParts(id)
                                            : id === 'fusion-reactor'
                                              ? tokamakSceneParts(id)
                                              : id === 'glass-drop'
                                                ? dropSceneParts(id)
                                                : id === 'solar-wind'
                                                  ? solarWindSceneParts(id)
                                                  : id === 'steam-train'
                                                    ? steamSceneParts(id)
                                                    : citySceneParts(id);
  const { grid, look } = parts;
  const scene = sceneRecipe(
    id,
    seed,
    [grid, ...(parts.others ?? [])],
    null,
    viewQuantities({ object: grid.id, output: 'value' }, defaultScalarPolicy()),
    [],
    look,
  );
  // As large as the panels leave room for, and clear of the card.
  const camera = {
    'bridge-trucks': { x: 0.48, y: 0.545, zoom: 2.4 },
    'save-the-tower': { x: 0.565, y: 0.47, zoom: 1.76 },
    tornado: { x: 0.5, y: 0.5, zoom: 1 },
    'tree-storm': { x: 0.526, y: 0.55, zoom: 2.8 },
    'two-strings': { x: 0.5, y: 0.5, zoom: 1.7 },
    // The slope from the crack down to the hut, large.
    avalanche: { x: 0.525, y: 0.5, zoom: 1.9 },
    'fridge-cycle': { x: 0.4924, y: 0.5, zoom: 1.74 },
    'city-collapse': { x: 0.5, y: 0.5, zoom: 1.5 },
    'city-big': { x: 0.5, y: -0.1, zoom: 0.5 },
    'city-ground': { x: 0.43, y: 0.555, zoom: 1.75 },
    'city-quake': { x: 0.49, y: 0.59, zoom: 1.65 },
    'sand-chains': { x: 0.5, y: 0.5, zoom: 1.5 },
    'piston-boiling': { x: 0.5, y: 0.5, zoom: 0.77 },
    'cloud-chamber': { x: 0.436, y: 0.509, zoom: 1.111 },
    'load-the-ship': { x: 0.473, y: 0.483, zoom: 1.92 },
    'glass-tension': { x: 0.5, y: 0.5, zoom: 2.15 },
    'wine-glass': { x: 0.5, y: 0.5, zoom: 1.6 },
    'glass-drop': { x: 0.5, y: 0.5, zoom: 1.6 },
    'force-lab': { x: 0.4297, y: 0.589, zoom: 1.13 },
    'motor-lamps': { x: 0.5, y: 0.5, zoom: 0.665 },
    'stirling-engine': { x: 0.5, y: 0.5, zoom: 1 },
    'petrol-engine': { x: 0.5, y: 0.5, zoom: 1 },
    'fusion-reactor': { x: 0.5, y: 0.5, zoom: 1.1 },
    'building-fall': { x: 0.428, y: 0.42, zoom: 2.4 },
    'quake-fault': { x: 0.5, y: 0.5, zoom: 2.5 },
    'steam-train': steamCamera,
    'house-two-machines': { x: 0.5, y: 0.5, zoom: 1.6 },
    // Near the Earth, so that the wind before the front shows beside the card and the tail has room.
    'solar-wind': { x: 0.384, y: 0.5, zoom: 2.7 },
  }[id];
  const placed = { ...scene, workspace: { ...scene.workspace, camera } };
  return id === 'building-fall' || id === 'tornado' ? inTheRound(placed) : placed;
}

/** A magnet table (model/magnet-scenes.ts), which draws itself. */
function createMagnetScene(id: MagnetSceneId, seed: number): FieldScene {
  validateSeed(seed);
  const { objects, grid, look } = magnetTable(id);
  return sceneRecipe(id, seed, objects, null, viewQuantities({ object: grid.id, output: 'value' }), [], look);
}

/** A sheet of nuclei or a reactor's core (model/nuclear-scenes.ts), which draws itself. */
function createNuclearScene(id: NuclearSceneId, seed: number): FieldScene {
  validateSeed(seed);
  const { grid, look } = nuclearSceneParts(id),
    scene = sceneRecipe(
      id,
      seed,
      [grid],
      null,
      viewQuantities({ object: grid.id, output: 'value' }),
      [],
      look,
    );
  return id === 'reactor-rods' ? { ...scene, workspace: { ...scene.workspace, camera: plantCamera } } : scene;
}

/** Light as a wave (model/light-scenes.ts), opening on its colours. */
function createLightScene(id: LightSceneId, seed: number): FieldScene {
  validateSeed(seed);
  return sceneRecipe(
    id,
    seed,
    lightScenes[id],
    null,
    viewQuantities({ object: `${id}-grid`, output: 'density' }, defaultScalarPolicy()),
    [],
    lightLook,
  );
}

/**
 * Caustics scenes (fx-rh944). The pool is a wave grid whose steady drips at slightly different rates keep the
 * surface moving; the bump is a Gaussian hill whose refraction gathers to a point at the floor depth set in the Look.
 */
export function createCausticsScene(id: CausticsSceneId, seed = 17): FieldScene {
  validateSeed(seed);
  if (id === 'caustics-pool') {
    const wavelength = 0.12,
      drips = [
        [0.28, 0.32, 1],
        [0.7, 0.4, 1.13],
        [0.45, 0.72, 0.91],
        [0.82, 0.78, 1.27],
      ] as const;
    return gridScene(
      id,
      seed,
      [],
      drips.map(([x, y, rate], at) => ({
        id: `drip-${at + 1}`,
        name: `Drip ${at + 1}`,
        appearance: 'pool-drip' as const,
        x,
        y,
        producer: emitter(rate * frequencyFor(wavelength), { amplitude: [0.004, 0] }),
      })),
      'value',
      {
        colors: { min: -0.02, max: 0.02 },
        gridAppearance: 'pool-floor',
        look: { layers: { caustics: { depth: 0.15, strength: 0.12 } } },
      },
    );
  }
  const bump: FieldObjectDefinition = {
    ...scalarObjectDefaults('bump'),
    name: 'Bump',
    // Below the floor's line, where one looks down on it.
    frame: { x: 0.56, y: floorLine + 0.2, size: 0.11, rotation: 0 },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 0.07,
    offset: 0,
    producer: { kind: 'influence', formula: 'blob', softness: 0.12 },
  };
  const surface: FieldGroupDefinition = {
    ...group('surface', 'Surface', [bump], {
      kind: 'scalar',
      method: 'sum',
      units: 'dimensionless',
      gain: 1,
      offset: 0,
    }),
    appearance: 'water-lens',
  };
  return recipe(
    id,
    seed,
    surface,
    viewQuantities(
      { object: surface.id, output: 'value' },
      { ...defaultScalarPolicy(), bounds: { min: 0, max: 0.07 } },
    ),
    [],
    patchLook(recommendedFieldLook(id), {
      scale: { palette: 'viridis' },
      layers: { field: { hidden: true }, caustics: { depth: 0.15, strength: 0.04 } },
      frame: { objects: 'skins' },
    }),
  );
}

function createQuakeScene(id: QuakeSceneId, seed: number): FieldScene {
  validateSeed(seed);
  const { children, quantities, look, camera } = quakeScene(id, recommendedFieldLook(id));
  const scene = sceneRecipe(id, seed, children, null, quantities, [], look);
  return camera ? { ...scene, workspace: { ...scene.workspace, camera } } : scene;
}

/** A splashing-water scene (water-scenes.ts): the view shows the cover, which the Water drawing shades. */
function createSplashScene(id: SplashSceneId, seed: number): FieldScene {
  validateSeed(seed);
  const { children, grid, look } = splashScene(id);
  const quantities = viewQuantities(
    { object: grid, output: 'value' },
    { ...defaultScalarPolicy(), threshold: 0.5, autoThreshold: false, bounds: { min: 0, max: 1 } },
  );
  const scene = sceneRecipe(id, seed, children, null, quantities, [], look);
  // The whole tank stands clear of the panels, with the floor under it in sight.
  return { ...scene, workspace: { ...scene.workspace, camera: { x: 0.5, y: 0.54, zoom: 0.76 } } };
}

/** Two liquids in a jar or a lamp (liquid-scenes.ts): the view shows the oil's share, which the Water drawing shades. */
function createLiquidScene(id: LiquidSceneId, seed: number): FieldScene {
  validateSeed(seed);
  const { grid, look } = liquidScene(id);
  const quantities = viewQuantities(
    { object: grid.id, output: 'value' },
    { ...defaultScalarPolicy(), threshold: 0.5, autoThreshold: false, bounds: { min: 0, max: 1 } },
  );
  const scene = sceneRecipe(id, seed, [grid], null, quantities, [], look);
  return { ...scene, workspace: { ...scene.workspace, camera: { x: 0.35, y: 0.49, zoom: 0.66 } } };
}

/** A scene of heat (heat-scenes.ts): the view shows its temperature in °C. */
function createHeatScene(id: HeatSceneId, seed: number): FieldScene {
  validateSeed(seed);
  const { grid, media, look, camera, bounds, wind } = heatScenes[id]();
  const temperature = { object: grid.id, output: 'value' } as const;
  const quantities = withPolicy(
    viewQuantities(wind ? { object: grid.id, output: 'velocity', meaning: 'velocity' } : temperature),
    temperature,
    { ...defaultScalarPolicy(), threshold: (bounds.min + bounds.max) / 2, autoThreshold: false, bounds },
  );
  const scene = sceneRecipe(id, seed, [grid, ...media], null, quantities, [], look);
  return { ...scene, workspace: { ...scene.workspace, camera } };
}

/** The scene as it opens. One with a button that starts it waits for that. */
export function createFieldScene(id: FieldSceneId, seed = 17): FieldScene {
  const scene = authoredFieldScene(id, seed),
    presets: readonly Readonly<{ id: string; play?: ScenePlay }>[] = fieldScenePresets,
    events = presets.find((preset) => preset.id === id)?.play?.events;
  if (!events?.some(({ buttons }) => buttons.some(({ event }) => event === startEvent))) {
    return scene;
  }
  const { document } = scene,
    { root } = document;
  return {
    ...scene,
    document: {
      ...document,
      root: {
        ...root,
        children: root.children.map((child) =>
          child.kind === 'grid' ? { ...child, grid: { ...child.grid, waits: true } } : child,
        ),
      },
    },
  };
}

function authoredFieldScene(id: FieldSceneId, seed: number): FieldScene {
  switch (id) {
    case 'grid-heat-copper-pan':
    case 'grid-heat-double-glazing':
    case 'grid-heat-sink-fins':
    case 'grid-heat-thermal-cloak':
    case 'grid-fluid-schlieren':
    case houseSceneId:
      return createHeatScene(id, seed);
    case 'liquids-oil-and-water':
    case 'liquids-lava-lamp':
      return createLiquidScene(id, seed);
    case 'splash-dam-break':
    case 'splash-pouring':
      return createSplashScene(id, seed);
    case 'paint-islands':
    case 'paint-saddle':
    case 'paint-gradient':
    case 'paint-empty': {
      const paint = {
        ...scalarObjectDefaults('paint'),
        name: 'Paint',
        kind: 'field' as const,
        motion: { mode: 'still' as const },
        gain: 1,
        offset: 0,
        producer: createPaintedPattern(id.slice('paint-'.length), 65),
      };
      return sceneRecipe(
        id,
        seed,
        [paint],
        null,
        viewQuantities({ object: paint.id, output: 'value' }),
        [paint.id],
        recommendedFieldLook(id),
      );
    }

    case 'light-prism':
    case 'light-lens':
    case 'light-raindrop':
    case 'light-slits':
    case 'light-rays':
      return createLightScene(id, seed);
    case 'caustics-pool':
    case 'caustics-lens':
      return createCausticsScene(id, seed);
    case 'grid-lbm-wind-tunnel':
    case 'grid-lbm-karman':
    case 'grid-lbm-car':
    case 'grid-lbm-spinning-ball':
      return createWindScene(id, seed);
    case thunderSceneId: {
      const { grid, others, look } = thunderScene();
      return sceneRecipe(
        id,
        seed,
        [grid, ...others],
        null,
        viewQuantities({ object: grid.id, output: 'value' }),
        [],
        look,
      );
    }
    case 'weather-radar':
    case 'weather-snow':
    case 'radar-harbour':
    case 'weather-storm':
    case 'grid-radar':
    case 'grid-radar-stealth':
    case 'grid-radar-answer':
    case 'grid-radar-speed': {
      const { grid, others, look, camera } =
          id === 'weather-radar' || id === 'weather-snow' || id === 'weather-storm'
            ? rainScene(id)
            : id === 'radar-harbour'
              ? harbourScene(id)
              : radarScene(id),
        scene = sceneRecipe(
          id,
          seed,
          [grid, ...others],
          null,
          viewQuantities({ object: grid.id, output: 'value' }),
          [],
          look,
        );
      return { ...scene, workspace: { ...scene.workspace, camera } };
    }
    case 'magnet-table':
    case 'magnet-brake':
      return createMagnetScene(id, seed);
    case 'chain-reaction':
    case 'reactor-rods':
      return createNuclearScene(id, seed);
    case 'city-collapse':
    case 'city-big':
    case 'city-ground':
    case 'city-quake':
    case 'bridge-trucks':
    case 'save-the-tower':
    case 'tornado':
    case 'tree-storm':
    case 'two-strings':
    case 'avalanche':
    case 'glass-tension':
    case 'wine-glass':
    case 'glass-drop':
    case 'force-lab':
    case 'motor-lamps':
    case 'stirling-engine':
    case 'petrol-engine':
    case 'fusion-reactor':
    case 'building-fall':
    case 'quake-fault':
    case 'steam-train':
    case 'house-two-machines':
    case 'solar-wind':
    case 'fridge-cycle':
    case 'sand-chains':
    case 'piston-boiling':
    case 'cloud-chamber':
    case 'load-the-ship':
      return createBuiltScene(id, seed);
    case 'grid-lbm-stirring-rod':
      return createVesselScene(id, seed);
    case 'grid-elastic-earthquake':
    case 'grid-elastic-earth':
    case 'grid-elastic-conversion':
      return createQuakeScene(id, seed);
    case 'grid-poisson-capacitor':
    case 'grid-poisson-lightning-rod':
    case 'grid-poisson-faraday-cage':
    case 'grid-poisson-cut-plate':
    case 'grid-poisson-seepage':
      return createPoissonScene(id, seed);
    case 'grid-growth-lightning':
    case 'grid-growth-crystal':
      return createGrowthScene(id, seed);
    case 'spin-curie':
    case 'spin-hysteresis':
    case 'spin-kt':
      return createSpinScene(id, seed);
    case 'gravity-rutherford':
      return createRutherfordScene(seed);
    case 'gravity-solar-system':
    case 'gravity-binary-stars':
    case 'gravity-two-galaxies':
    case 'gravity-tidal-breakup':
    case 'gravity-figure-eight':
    case 'gravity-slingshot':
    case 'gravity-lagrange':
    case 'gravity-sandbox':
      return createGravityScene(id, seed);
    case 'grid-gas-box':
      return createGasScene(id, seed);
    case tubeSceneId:
    case bulletSceneId:
    case boomSceneId:
    case bubbleSceneId:
    case blastSceneId:
    case districtSceneId:
      return createGasDynamicsScene(id, seed);
    case 'grid-crystal-freeze':
    case 'grid-crystal-hot-plate':
      return createCrystalScene(id, seed);
    case 'quantum-tunnel':
    case 'quantum-double-slit':
    case 'quantum-hits':
    case 'quantum-trap':
    case 'quantum-scars':
    case 'quantum-flux-slit':
      return createQuantumScene(id, seed);
    case 'water-island':
    case 'water-rotating-tank':
    case 'water-beach':
      return createWaterScene(id, seed);
    case 'grid-fluid-room':
    case 'grid-fluid-campfire':
    case 'grid-fluid-cylinder':
    case 'grid-fluid-splitter':
    case 'grid-fluid-heater':
      return createFluidScene(id, seed);
    case 'grid-heat-insulator':
    case 'grid-heat-contact':
    case 'grid-barkley-spiral':
    case 'grid-gray-scott-coral':
    case 'grid-smoothlife-blobs':
    case 'grid-oil-and-water':
      return createReactionScene(id, seed);
    case 'grid-lenia-gliders':
    case 'grid-lenia-colony': {
      validateSeed(seed);
      const { objects, grid, look } = creatureScene(id);
      return sceneRecipe(
        id,
        seed,
        objects,
        null,
        viewQuantities(
          { object: grid, output: 'value' },
          { ...defaultScalarPolicy(), bounds: { min: 0, max: 1 } },
        ),
        [],
        look,
      );
    }
    case 'grid-paint-wall':
    case 'grid-double-slit':
    case 'grid-glass-lens':
    case 'grid-whispering-gallery':
    case 'grid-zone-plate':
    case 'grid-fibre':
    case 'grid-prism-gap-narrow':
    case 'grid-prism-gap-wide':
    case 'grid-sound-open-air':
    case 'grid-sound-two-speakers':
    case 'grid-optical-half-adder':
    case directionalCouplerSceneId:
    case opticalTwoBitAdderSceneId:
    case 'grid-lensing':
    case 'grid-lensing-point':
    case 'grid-lensing-binary':
    case 'grid-slit-row':
    case 'grid-thin-film-bare':
    case 'grid-thin-film-coated':
    case 'grid-mach-zehnder':
    case machZehnderPhaseSwitchSceneId:
      return createGridScene(id, seed);
    case opticalRingSceneIds.drop:
    case opticalRingSceneIds.through:
      return createOpticalRingScene(id, seed);
    case photonicCrystalSceneIds.pass:
    case photonicCrystalSceneIds.stop:
    case photonicCrystalSceneIds.bend:
      return createPhotonicCrystalScene(id, seed);
    case 'shape-union':
      return createShapeUnionScene(seed);
    case 'shape-depth':
      return createShapesScene(seed);
    case 'shape-lens-crescent':
      return createLensCrescentScene(seed);
    case 'shape-jelly':
      return createJellyScene(seed);
    case 'shape-liquid-drops':
      return createLiquidDropsScene(seed);
    case 'field-vortex':
      return createFlowVortexScene(seed);
    case 'flow-curl-currents':
      return createFlowCurlCurrentsScene(seed);
    case 'flow-cylinder':
      return createFlowCylinderScene(seed);
    case 'orbital-superposition':
      return createCoherentOrbitalScene(seed);
    case 'orbital-beat':
      return createOrbitalBeatScene(seed);
    case 'orbital-signed':
    case 'orbital-4d':
    case 'orbital-4s':
      return createSignedOrbitalScene(seed, id);
    case 'orbital-bonding':
    case 'orbital-antibonding':
      return createBondingScene(id, seed);
    case 'optical-vortices':
      return createOpticalVorticesScene(seed);
    case 'wifi-router':
    case 'wifi-dead-spots':
    case 'wave-pulses':
    case 'wave-two-slits':
    case 'wave-grating':
    case 'wave-beam-steering':
    case 'wave-chladni':
    case 'wave-doppler':
      return createWaveScene(id, seed);
    default:
      throw new Error(`Unknown field scene '${id as string}'`);
  }
}

/** Compare accepted physics with the authored fixture, excluding the two switch flags and one rigid assembly pose. */
export function isStockOpticalHalfAdder(document: FieldDocument): boolean {
  const fixture = opticalHalfAdderFixture(document);
  if (document.symmetry || !fixture) {
    return false;
  }
  const stock = stockOpticalHalfAdderAssembly();
  return sameOpticalPhysics(fixture.assembly, stock, opticalHalfAdderInputIds);
}

let canonicalHalfAdder: FieldGroupDefinition | undefined;
function stockOpticalHalfAdderAssembly(): FieldGroupDefinition {
  if (!canonicalHalfAdder) {
    const scene = createFieldScene(opticalHalfAdderCalibration.sceneId);
    const fixture = opticalHalfAdderFixture(scene.document);
    if (!fixture) {
      throw new Error('The optical half-adder preset is missing its fixture assembly');
    }
    canonicalHalfAdder = fixture.assembly;
  }
  return canonicalHalfAdder;
}

const opticalHalfAdderInputIds = new Set<string>(opticalHalfAdderCalibration.inputGroupIds);
const opticalPresentationKeys = new Set([
  'name',
  'appearance',
  'color',
  'setupPresetId',
  'setupBoundTargetId',
]);

let canonicalTwoBitAdder: ReturnType<typeof opticalTwoBitAdderFixture>;

export function isStockOpticalTwoBitAdder(
  document: FieldDocument,
  fixture: NonNullable<ReturnType<typeof opticalTwoBitAdderFixture>>,
): boolean {
  if (document.symmetry) {
    return false;
  }
  canonicalTwoBitAdder ??= opticalTwoBitAdderFixture(createOpticalTwoBitAdderScene(17).document);
  return sameOpticalPhysics(
    fixture.assembly,
    canonicalTwoBitAdder!.assembly,
    new Set(fixture.stages.slice(0, 2).flatMap(({ inputs }) => inputs.map(({ id }) => id))),
  );
}

function sameOpticalPhysics(
  left: FieldGroupDefinition,
  right: FieldGroupDefinition,
  switches: ReadonlySet<string>,
) {
  function samePhysicsValue(left: unknown, right: unknown, ownerId?: string, property?: string): boolean {
    if (Object.is(left, right)) {
      return true;
    }
    if (ownerId === opticalHalfAdderCalibration.guideId && property === 'values') {
      return sameNumberArray(left, right);
    }
    if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
      return left === right;
    }
    if (Array.isArray(left) || Array.isArray(right)) {
      if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
        return false;
      }
      return left.every((value, index) => samePhysicsValue(value, right[index]));
    }
    const a = left as unknown as Record<string, unknown>;
    const b = right as unknown as Record<string, unknown>;
    const id = typeof a.id === 'string' ? a.id : ownerId;
    if (typeof a.id === 'string' && (a.id !== b.id || a.kind !== b.kind)) {
      return false;
    }
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
      if (opticalPresentationKeys.has(key)) {
        continue;
      }
      if (key === 'enabled' && id && switches.has(id)) {
        continue;
      }
      if (id === rightAssemblyId && key === 'frame') {
        const af = a.frame as Record<string, unknown>;
        const bf = b.frame as Record<string, unknown>;
        if (
          !samePhysicsValue({ ...af, x: 0.5, y: 0.5, rotation: 0 }, { ...bf, x: 0.5, y: 0.5, rotation: 0 })
        ) {
          return false;
        }
        continue;
      }
      if (property === 'producer' && key === 'amplitude' && a.kind === 'emitter' && b.kind === 'emitter') {
        // The Wave source buffer packs both coefficients to Float32.
        const [aReal, aImaginary] = a.amplitude as EmitterProducer['amplitude'];
        const [bReal, bImaginary] = b.amplitude as EmitterProducer['amplitude'];
        if (
          Math.fround(aReal) !== Math.fround(bReal) ||
          Math.fround(aImaginary) !== Math.fround(bImaginary)
        ) {
          return false;
        }
        continue;
      }
      if (!samePhysicsValue(a[key], b[key], id, key)) {
        return false;
      }
    }
    return true;
  }
  const rightAssemblyId = right.id;
  return samePhysicsValue(left, right);
}

function sameNumberArray(left: unknown, right: unknown): boolean {
  if (left === right) {
    return true;
  }
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
    return false;
  }
  const stock = opticalHalfAdderGuideValues();
  const candidate = left === stock ? right : right === stock ? left : undefined;
  if (candidate) {
    const cached = cachedGuideEquality.get(candidate);
    if (cached !== undefined) {
      return cached;
    }
    const equal = left.every((value, index) => value === right[index]);
    cachedGuideEquality.set(candidate, equal);
    return equal;
  }
  return left.every((value, index) => value === right[index]);
}

const cachedGuideEquality = new WeakMap<object, boolean>();

/** Catalog-authoritative Look and numeric bounds for legacy and native field scenes. */
export function sceneLookReference(id: string, seed = 17, retainedRootId?: string): LookReference {
  const reference = (
    look: Look,
    bounds: Readonly<{ min: number; max: number }>,
    roots: readonly FieldObjectDefinition[],
  ) => {
    if (retainedRootId === undefined) {
      return { look, bounds };
    }
    const ids = allocateFieldSubtreeIds(roots, new Set([retainedRootId]));
    return { look: remapLookFieldRefs(look, ids), bounds };
  };
  const fieldPreset = fieldScenePresets.find((preset) => preset.id === id);
  if (fieldPreset) {
    const scene = createFieldScene(fieldPreset.id, seed);
    // The views of a heat scene color its temperature, also where the scene is about the air.
    const view = scene.workspace.viewState.views[0],
      { bounds } =
        id in heatScenes ? heatScenes[id as HeatSceneId]() : (subjectPolicy(view) ?? defaultScalarPolicy());
    return reference(view.look, { ...bounds }, scene.document.root.children);
  }
  const scene = createScene(id, seed);
  const roots = retainedRootId === undefined ? [] : [convertSceneDefinition(scene).root];
  return reference(scene.look, { ...scene.bounds }, roots);
}
