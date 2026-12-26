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
  type ViewQuantity,
  warmBloom,
} from '../looks';
import { createScene } from '../scenes';
import { identityOrbitalOrientation, defaultOrbitalSlice } from './complex-field';
import type { Axes3, ComplexProducer, EmitterProducer, Vec3 } from './complex-field';
import { creatureCatalogue, creatureScene, type CreatureSceneId } from './creature-scenes';
import { createCrystalScene, crystalScenePresets, type CrystalSceneId } from './crystal-scenes';
import { directionalCouplerIds, directionalCouplerSceneId } from './directional-coupler';
import { defaultEmitterDetail, openSpaceSpeed } from './emitter';
import {
  fieldDocumentVersion,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
} from './field-document';
import { allocateFieldSubtreeIds } from './field-ids';
import type { FieldRef, ScalarSelection } from './field-output';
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
import { reflectedBlast, reflectedBlastSceneId } from './gas-blast-scene';
import {
  defaultGridDefinition,
  gridBandCells,
  gridLattice,
  quantumHbarOverMass,
  type GridDefinition,
} from './grid-field';
import { growthScene, growthSceneCatalogue, type GrowthSceneId } from './growth-scenes';
import { heatSceneCatalogue, heatSceneMedia, type HeatSceneId } from './heat-scenes';
import {
  machZehnderCarrier,
  machZehnderLaunchProfile,
  machZehnderPhaseSwitchIds,
  machZehnderPhaseSwitchSceneId,
  machZehnderWavelength,
} from './mach-zehnder-phase-switch';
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
import {
  photonicCrystal,
  photonicCrystalCatalogue,
  photonicCrystalSceneIds,
  type PhotonicCrystalSceneId,
} from './photonic-crystal-scene';
import {
  poissonSceneCatalogue,
  poissonSceneMedia,
  type PoissonSceneId as PoissonExampleSceneId,
} from './poisson-scenes';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';
import { convertSceneDefinition } from './scene-document';
import { lightColour, lines, ribbons, trails, waves, type ScenePlay } from './scene-play';
import { roomCelsius, roomPersonSpot, type DecorProp } from './scene-presentation';
import type { ViewPoint } from './view-transform';

/**
 * `carriesViews`: loading sets the workspace’s views, each with its output and Look, instead of keeping
 * yours (fx-4udlg); without it a scene's single view only supplies the output and Look the load rule applies.
 */
export type FieldScene = Readonly<{ document: FieldDocument; workspace: MainWorkspace; carriesViews?: true }>;
/** `fixed` names objects a drag in the default tool leaves alone: without them in place the scene falls apart. */
export const fieldScenePresets = [
  {
    id: 'field-vortex',
    name: 'Vortex flow',
    group: 'Flow fields',
    tryThis: 'Drag the vortex to see the flow follow it.',
  },
  {
    id: 'flow-curl-currents',
    name: 'Curl currents',
    group: 'Flow fields',
    tryThis: 'Follow the ribbons as they turn through the eddies.',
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
    tryThis: 'Follow the ribbons as they part around the circle.',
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
        { label: 'Tilt', role: 'tilt', of: 'orbital-wavefunction', unit: '°' },
        { label: 'Turn', role: 'turn', of: 'orbital-wavefunction', range: [-179, 179], unit: '°' },
      ],
    },
  },
  {
    id: 'orbital-beat',
    name: 'Orbital beat',
    group: 'Complex fields',
    tryThis: 'Watch the electron cloud change shape. Tilt it to look from another side.',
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
        { label: 'Tilt', role: 'tilt', of: 'orbital-beat-wavefunction', unit: '°' },
        { label: 'Turn', role: 'turn', of: 'orbital-beat-wavefunction', range: [-179, 179], unit: '°' },
      ],
    },
  },
  {
    id: 'orbital-signed',
    name: 'Turning 3d orbital',
    group: 'Complex fields',
    tryThis: 'Tilt the electron cloud and watch its lobes change.',
    play: {
      sliders: [
        {
          label: 'Speed',
          role: 'rate',
          of: 'orbital-3d-wavefunction',
          range: [1, 60],
          scale: 'log',
          ends: ['slow', 'fast'],
        },
        { label: 'Tilt', role: 'tilt', of: 'orbital-3d-wavefunction', unit: '°' },
        { label: 'Turn', role: 'turn', of: 'orbital-3d-wavefunction', range: [-179, 179], unit: '°' },
      ],
    },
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
      'Watch the wave on the left and its settled coverage on the right, from the same two routers.',
    tryThis: 'Drag a router and watch the dead spots shift.',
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
    tryThis: 'Watch the short pulse, the burst and the rising chirp set off one after another.',
  },
  {
    id: 'wave-two-slits',
    name: 'Two slits',
    group: 'Wave patterns',
    tryThis: 'Close one slit and watch the stripes disappear.',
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
    tryThis: 'Make the waves shorter and watch the beams draw together.',
    play: { sliders: [waves('wave-grating-sources')] },
  },
  {
    id: 'wave-beam-steering',
    name: 'Beam steering',
    group: 'Wave patterns',
    tryThis: 'Watch the beam sweep from side to side. Make it sweep faster or slower.',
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
          ends: ['slow', 'fast'],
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
      'A steady point source follows a bounded, subsonic path. The retarded wavefronts bunch ahead of it and spread behind.',
    tryThis: 'Watch the waves bunch up ahead of the moving source.',
    play: { sliders: [waves('moving-emitter', [1.5, 9]), lines()] },
  },
  {
    id: 'shape-union',
    name: 'Smooth union',
    group: 'Shape fields',
    tryThis: 'Watch one circle pass through the other. A smooth bridge forms, then lets go.',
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
    tryThis: 'Watch the Moon go near-dark and full while the left lens breathes.',
  },
  {
    id: 'shape-jelly',
    name: 'Jelly',
    group: 'Shape fields',
    tryThis: 'Watch the outline wobble.',
  },
  {
    id: 'shape-liquid-drops',
    name: 'Liquid drops',
    group: 'Shape fields',
    tryThis: 'Watch two circles attract, join into one smooth outline, and bounce apart again.',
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
    group: 'Wave grid',
    tryThis: 'Draw a wall across the waves with the brush.',
    play: { sliders: [waves('grid-paint-wall-emitters')], switches: [{ label: 'Wall', of: 'paint-wall' }] },
  },
  {
    id: 'grid-double-slit',
    name: 'Double slit in a wall',
    group: 'Wave grid',
    tryThis: 'Drag the wall between the slits and watch the stripes move.',
    play: {
      sliders: [
        waves('grid-double-slit-emitters'),
        {
          label: 'Slits',
          role: 'size',
          of: 'wall-middle',
          range: [0.04, 0.3],
          scale: 'log',
          ends: ['close', 'far apart'],
        },
      ],
      switches: [{ label: 'Middle wall', of: 'wall-middle' }],
    },
  },
  {
    id: 'grid-glass-lens',
    name: 'Glass lens',
    group: 'Wave grid',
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
    group: 'Wave grid',
    description:
      'A source near the edge of a circular cavity excites a wave whose energy stays near the rim.',
    tryThis: 'Watch the waves run along the round wall.',
    play: {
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
    group: 'Wave grid',
    description:
      'Record interference from the reference beam and a point source, then focus the reference beam with the recorded plate.',
    tryThis: 'Watch the rings gather the waves in one point.',
  },
  {
    id: 'grid-fibre-gentle',
    name: 'Gentle fibre bend',
    group: 'Wave grid',
    tryThis: 'Watch the pulse follow the glass fibre round the bend.',
    play: {
      sliders: [
        {
          label: 'Glass',
          role: 'strength',
          of: 'fibre-index',
          range: [0, 2],
          ends: ['thin', 'dense'],
          replay: true,
        },
        { ...waves('grid-fibre-gentle-emitters', [2, 5]), replay: true },
      ],
    },
  },
  {
    id: 'grid-fibre-tight',
    name: 'Tight fibre bend',
    group: 'Wave grid',
    tryThis: 'Watch the pulse leak out at the tight bend.',
    play: {
      sliders: [
        {
          label: 'Glass',
          role: 'strength',
          of: 'fibre-index',
          range: [0, 2],
          ends: ['thin', 'dense'],
          replay: true,
        },
        { ...waves('grid-fibre-tight-emitters', [2, 5]), replay: true },
      ],
    },
  },
  {
    id: 'grid-prism-gap-narrow',
    name: 'Prism tunneling · Narrow gap',
    group: 'Wave grid',
    description: 'Light reflects inside the first prism. A nearby second prism picks up part of the pulse.',
    tryThis: 'Watch part of the pulse jump the narrow gap between the two prisms.',
    play: {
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
    group: 'Wave grid',
    description: 'The same light pulse meets a wider air gap and sends much less into the second prism.',
    tryThis: 'Watch the wide gap turn the pulse back.',
    play: {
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
    group: 'Wave grid',
    tryThis: 'Change the close-section length and watch the detector shares at the two exits.',
  },
  {
    id: 'grid-sound-open-air',
    name: 'Sound in open air',
    group: 'Wave grid',
    description:
      'A speaker sends a pulse with a 686 Hz peak through uniform air to a microphone half a metre away. At 343 m/s the trip takes 1.46 ms. This scene shows about 2 seconds of travel at Speed 1.',
    tryThis: 'Start the scene and watch the sound spread. Then drag the speaker.',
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
    group: 'Wave grid',
    description:
      'Two 686 Hz speakers reinforce each other at the microphone, which starts equally far from both. Reverse one speaker and the pressure waves cancel where the distances are equal. The colors show relative mean-square pressure.',
    tryThis: 'Start the scene and watch the two sounds meet. Drag a speaker to move the quiet lines.',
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
    group: 'Wave grid',
    tryThis: 'Switch the two inputs and watch where the light comes out.',
    play: { sliders: [lightColour('optical-half-adder-emitters', [2.6, 3.8])] },
  },
  {
    id: opticalTwoBitAdderSceneId,
    fixed: ['low', 'high', 'restored'].map((stage) => `${stage}-optical-half-adder-emitters`),
    name: 'Two-bit optoelectronic adder',
    group: 'Wave grid',
    tryThis: 'Switch the inputs and watch the light add the two numbers.',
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
    group: 'Wave grid',
    tryThis: 'Drag the mass and watch the bright spot follow it.',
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
    group: 'Wave grid',
    tryThis: 'Drag the mass across the line to the star.',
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
    group: 'Wave grid',
    tryThis: 'Watch the bright band swing as the two masses circle.',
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
    id: 'grid-talbot-carpet',
    name: 'Talbot carpet',
    group: 'Wave grid',
    tryThis: 'Drag a piece of the wall to close a gap, and watch the carpet lose its pattern.',
    play: {
      sliders: [
        waves('grid-talbot-carpet-emitters', [5, 13]),
        {
          label: 'Walls',
          role: 'size',
          of: ['wall-2', 'wall-3', 'wall-4', 'wall-5', 'wall-6'],
          range: [0.018, 0.046],
          scale: 'log',
          ends: ['narrow', 'wide'],
        },
      ],
    },
  },
  {
    id: 'grid-diffraction-grating',
    name: 'Diffraction through eight slits',
    group: 'Wave grid',
    description:
      'A steady wave passes through eight equal openings. The picture shows the interference near the grating.',
    tryThis: 'Drag a piece of the wall and watch the bright bands change.',
    play: { sliders: [waves('grid-diffraction-grating-emitters')] },
  },
  {
    id: 'grid-thin-film-bare',
    name: 'Thin film · Bare glass',
    group: 'Wave grid',
    description: 'The incoming light and its reflection form bright and dark bands in front of bare glass.',
    tryThis: 'Watch the glass send part of the waves back.',
  },
  {
    id: 'grid-thin-film-coated',
    name: 'Thin film · Coated glass',
    group: 'Wave grid',
    description: 'A quarter-wave coating makes the reflections from its two faces nearly cancel.',
    tryThis: 'Watch the coating swallow the waves the glass would send back.',
  },
  {
    id: 'grid-mach-zehnder',
    name: 'Mach–Zehnder interferometer',
    group: 'Wave grid',
    description: 'Two equal light paths meet again. A phase plate changes which output is bright.',
    tryThis: 'Drag the glass plate up into the lower beam and watch the light change exits.',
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
    group: 'Wave grid',
    description:
      'Two coherent inputs feed the same interferometer. Their relative phase selects the bright exit.',
    tryThis: 'Flip one of the two beams and watch the light change exits.',
    play: {
      sliders: [lightColour('grid-mach-zehnder-phase-switch-emitters', [2.2, 2.8])],
      switches: [
        { label: 'Upper mirror', of: 'mach-zehnder-upper-mirror' },
        { label: 'Lower mirror', of: 'mach-zehnder-lower-mirror' },
      ],
    },
  },
  // First in the browser's Simulations.
  {
    id: 'grid-fluid-room',
    fixed: ['room-window'],
    name: 'Room with an air conditioner',
    group: 'Fluid grid',
    description:
      'Cold air sinks from the air conditioner while the radiator and the open window warm the room.',
    tryThis: 'Drag the air conditioner or the radiator and watch the air follow.',
    play: {
      sliders: [
        { label: 'AC air', role: '@input:vents.mapping.supply', unit: '°C' },
        { label: 'Fan', role: '@input:vents.mapping.speed', range: [0, 2], ends: ['off', 'strong'] },
        { label: 'Outside', role: '@input:leaks.mapping.outside', unit: '°C' },
      ],
      switches: [
        { label: 'Air conditioner', of: 'room-ac' },
        { label: 'Radiator', of: 'room-radiator' },
        { label: 'Window', of: 'room-window' },
      ],
    },
  },
  {
    id: 'grid-fluid-campfire',
    fixed: ['night-air'],
    name: 'Campfire',
    group: 'Fluid grid',
    description: 'Hot air races up from the logs and drags the flames along until the night cools them away.',
    tryThis: 'Drag a log aside and its flames go with it.',
    play: {
      sliders: [
        { label: 'Fire', role: '@input:dyeSource.mapping.scale', range: [0, 40], ends: ['small', 'big'] },
        { label: 'Flames', role: '@grid.params.buoyancy', range: [0, 4], ends: ['lazy', 'fierce'] },
        { label: 'Night air', role: '@input:leaks.mapping.rate', range: [1, 8], ends: ['mild', 'cold'] },
      ],
    },
  },
  {
    id: 'grid-heat-insulator',
    name: 'Heat round an insulator',
    group: 'Reaction-diffusion grid',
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
    group: 'Reaction-diffusion grid',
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
    group: 'Reaction-diffusion grid',
    tryThis: 'Drag the front to curl a new spiral.',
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
    group: 'Reaction-diffusion grid',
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
    group: 'Reaction-diffusion grid',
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
    name: 'Oil and water',
    group: 'Reaction-diffusion grid',
    tryThis: 'Change the mix and watch the oil gather into drops.',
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
    group: 'Fluid grid',
    tryThis: 'Drag the cylinder and watch its wake follow.',
    play: {
      sliders: [
        { label: 'Flow', role: '@grid.params.inflow', range: [0, 4], ends: ['still', 'fast'] },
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
    group: 'Fluid grid',
    tryThis: 'Drag the gate across the fork to send the smoke the other way.',
    play: {
      sliders: [
        { label: 'Flow', role: '@grid.params.inflow', range: [0, 3], ends: ['still', 'fast'] },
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
    group: 'Fluid grid',
    tryThis: 'Drag the heater and watch the warm air rise from it.',
    play: {
      sliders: [
        { label: 'Rising', role: '@grid.params.buoyancy', range: [-4, 4], ends: ['sinks', 'rises'] },
        { label: 'Heat', role: '@input:dyeSource.mapping.scale', range: [0, 300], ends: ['off', 'hot'] },
        { label: 'Fading', role: '@grid.params.dyeFade', range: [0, 2], ends: ['slow', 'fast'] },
      ],
      switches: [{ label: 'Heater', of: 'heater-strip' }],
    },
  },
  {
    id: 'water-island',
    name: 'Waves round a low island',
    group: 'Water',
    tryThis: 'Drag the island and watch the waves bend around it.',
    play: {
      sliders: [
        { label: 'Waves', role: 'strength', of: 'wave-maker', range: [0.2, 0.8], ends: ['stormy', 'calm'] },
        { label: 'Sea level', role: '@grid.params.seaLevel', range: [-0.02, 0.02], ends: ['low', 'high'] },
        { label: 'Island', role: 'strength', of: 'island', range: [0.2, 0.5], ends: ['flat', 'tall'] },
      ],
    },
  },
  {
    id: 'water-beach',
    fixed: ['beach'],
    name: 'Waves on a beach',
    group: 'Water',
    tryThis: 'Make the waves stormy and watch them run up the beach.',
    play: {
      sliders: [
        { label: 'Waves', role: 'strength', of: 'wave-maker', range: [0.2, 0.8], ends: ['stormy', 'calm'] },
        { label: 'Sea level', role: '@grid.params.seaLevel', range: [-0.03, 0.03], ends: ['low', 'high'] },
        { label: 'Beach', role: '@input:ground.mapping.scale', range: [0.7, 1.6], ends: ['flat', 'steep'] },
      ],
    },
  },
  {
    id: 'water-rotating-tank',
    name: 'Rotating tank',
    group: 'Water',
    tryThis: 'Let a drop fall into the still water, then spin the tank the other way.',
    play: {
      sliders: [{ label: 'Spin', role: '@grid.params.f0', range: [-12, 12], ends: ['one way', 'other way'] }],
      drop: true,
    },
  },
  {
    id: 'quantum-tunnel',
    name: 'Tunnelling through a barrier',
    group: 'Quantum grid',
    tryThis: 'Lower the barrier and watch more of the wave slip through.',
    play: {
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
    group: 'Quantum grid',
    tryThis: 'Drag the wall between the slits to send a new wave through.',
    play: {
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
    group: 'Quantum grid',
    tryThis: 'Watch the dots build up stripes, one particle at a time.',
    play: {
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
    },
  },
  {
    id: 'quantum-trap',
    name: 'Packet in a trap',
    group: 'Quantum grid',
    tryThis: 'Drag the trap to catch the packet off centre.',
  },
  {
    id: 'quantum-scars',
    fixed: ['stadium-wall'],
    name: 'Stadium scars',
    group: 'Quantum grid',
    tryThis: 'Move the start and watch the wave trace another path.',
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
    group: 'Quantum grid',
    tryThis: 'Turn up the hidden magnet and watch the stripes shift.',
    play: {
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
    name: 'Ising magnet through the Curie point',
    group: 'Spin grid',
    tryThis: 'Cool the magnet and watch it split into two camps.',
    play: {
      sliders: [
        { label: 'Temperature', role: '@grid.params.temperature', range: [0.5, 6], ends: ['cold', 'hot'] },
        { label: 'Magnet', role: '@grid.params.field', range: [-2, 2], ends: ['down', 'up'] },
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
    name: 'Hysteresis loop',
    group: 'Spin grid',
    tryThis: 'Watch the magnet flip late when the push changes sides.',
    play: {
      sliders: [
        { label: 'Temperature', role: '@grid.params.temperature', range: [0.5, 4], ends: ['cold', 'hot'] },
        { label: 'Push', role: '@input:field.mapping.scale', range: [0, 2], ends: ['gentle', 'hard'] },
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
    group: 'Spin grid',
    tryThis: 'Compare the calm cold side with the noisy hot side.',
    play: {
      sliders: [
        { label: 'Cold side', role: '@grid.params.temperature', range: [0.05, 2], ends: ['cold', 'hot'] },
        { label: 'Hot side', role: '@input:temperature.mapping.scale', range: [0, 4], ends: ['cold', 'hot'] },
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
    fixed: ['left-strip'],
    name: 'Gas through a gap',
    group: 'Gas grid',
    tryThis: 'Drag a wall to open or close the gap for the gas.',
    play: {
      sliders: [
        {
          label: 'Temperature',
          role: '@grid.params.temperature',
          range: [0.5, 60],
          scale: 'log',
          ends: ['cold', 'hot'],
        },
        {
          label: 'Particles',
          role: '@grid.params.count',
          range: [1000, 60000],
          scale: 'log',
          ends: ['few', 'many'],
        },
        {
          label: 'Walls',
          role: 'size',
          of: ['wall-top', 'wall-bottom'],
          range: [0.18, 0.34],
          scale: 'log',
          ends: ['short', 'long'],
        },
      ],
    },
  },
  {
    id: 'grid-gas-dynamics-sod',
    fixed: ['left-strip'],
    name: 'Sod shock tube',
    group: 'Gas dynamics grid',
    tryThis: 'Raise the pressure on the left and watch the shock run faster.',
    play: {
      sliders: [
        {
          label: 'Left pressure',
          role: '@input:pressure.mapping.value',
          range: [0.001, 0.1],
          scale: 'log',
          ends: ['low', 'high'],
          replay: true,
        },
        {
          label: 'Left gas',
          role: '@input:density.mapping.value',
          range: [0.15, 4],
          scale: 'log',
          ends: ['thin', 'thick'],
          replay: true,
        },
      ],
    },
  },
  {
    id: reflectedBlastSceneId,
    name: 'Reflected blast',
    group: 'Gas dynamics grid',
    description: 'An expanding shock reflects off a rigid wall and joins a short front at the wall.',
    tryThis: 'Watch the blast bounce off the wall. Drag it to set it off elsewhere.',
    play: {
      sliders: [
        {
          label: 'Blast',
          role: '@input:pressure.mapping.value',
          range: [0.1, 100],
          scale: 'log',
          ends: ['weak', 'strong'],
          replay: true,
        },
        {
          label: 'Fireball',
          role: 'size',
          of: 'blast-pressure-disc',
          range: [0.01, 0.08],
          scale: 'log',
          ends: ['small', 'big'],
          replay: true,
        },
      ],
    },
  },
  {
    id: 'grid-poisson-capacitor',
    name: 'Capacitor fringe field',
    group: 'Poisson grid',
    tryThis: 'Drag a plate and watch the lines between them bend.',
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
  {
    id: 'grid-lbm-wind-tunnel',
    name: 'Wind tunnel',
    group: 'Lattice Boltzmann grid',
    tryThis: 'Tilt the wing until the air breaks away from it.',
    play: {
      sliders: [
        { label: 'Wing tilt', role: 'rotation', of: 'wing', range: [-30, 40], unit: '°' },
        { label: 'Wind', role: '@grid.params.inflow', range: [0, 1], ends: ['still', 'strong'] },
        {
          label: 'Air',
          role: '@grid.params.viscosity',
          range: [0.0001, 0.005],
          scale: 'log',
          ends: ['thin', 'thick'],
        },
      ],
    },
  },
  {
    id: 'grid-lbm-karman',
    name: 'Kármán street',
    group: 'Lattice Boltzmann grid',
    tryThis: 'Drag the cylinder and watch the row of whirls follow.',
    play: {
      sliders: [
        { label: 'Wind', role: '@grid.params.inflow', range: [0, 0.7], ends: ['still', 'strong'] },
        {
          label: 'Cylinder',
          role: 'size',
          of: 'cylinder',
          range: [0.015, 0.08],
          scale: 'log',
          ends: ['small', 'big'],
        },
        {
          label: 'Air',
          role: '@grid.params.viscosity',
          range: [0.0003, 0.01],
          scale: 'log',
          ends: ['thin', 'thick'],
        },
      ],
    },
  },
  {
    id: 'grid-lbm-car',
    name: 'Hatchbacks in a draft',
    group: 'Lattice Boltzmann grid',
    tryThis: 'Drag the cars closer together and watch the air between them.',
    play: {
      sliders: [
        { label: 'Wind', role: '@grid.params.inflow', range: [0, 0.6], ends: ['still', 'strong'] },
        {
          label: 'Air',
          role: '@grid.params.viscosity',
          range: [0.00015, 0.01],
          scale: 'log',
          ends: ['thin', 'thick'],
        },
        ribbons([100, 1500]),
      ],
      switches: [
        { label: 'Rear car', of: 'follower-car' },
        { label: 'Spoiler', of: ['leader-spoiler', 'leader-strut'] },
      ],
    },
  },
  {
    id: 'grid-elastic-earthquake',
    name: 'Earthquake in layered ground',
    group: 'Elastic grid',
    tryThis: 'Move the quake and watch its waves race along the soft layer.',
    play: {
      sliders: [
        {
          label: 'Place',
          role: '@grid.params.sourceX',
          range: [0.05, 0.95],
          ends: ['left', 'right'],
          replay: true,
        },
        {
          label: 'Depth',
          role: '@grid.params.sourceY',
          range: [0.02, 0.6],
          ends: ['shallow', 'deep'],
          replay: true,
        },
        {
          label: 'Shake',
          role: '@grid.params.dropWidth',
          range: [0.008, 0.05],
          ends: ['sharp', 'dull'],
          replay: true,
        },
      ],
      switches: [{ label: 'Soft layer', of: 'layer', replay: true }],
    },
  },
  {
    id: 'grid-elastic-earth',
    name: 'Earth cross-section',
    group: 'Elastic grid',
    tryThis: 'Watch the liquid core cast a shadow in the waves. Drag it to move the shadow.',
    play: {
      sliders: [
        {
          label: 'Core size',
          role: 'size',
          of: 'core',
          range: [0.05, 0.28],
          scale: 'log',
          ends: ['small', 'big'],
          replay: true,
        },
        {
          label: 'Quake',
          role: '@grid.params.sourceY',
          range: [0.02, 0.95],
          ends: ['top', 'bottom'],
          replay: true,
        },
        {
          label: 'Shake',
          role: '@grid.params.dropWidth',
          range: [0.008, 0.05],
          ends: ['sharp', 'dull'],
          replay: true,
        },
      ],
      switches: [{ label: 'Core', of: 'core', replay: true }],
    },
  },
  {
    id: 'grid-elastic-conversion',
    fixed: ['stiff'],
    name: 'Mode conversion at a layer',
    group: 'Elastic grid',
    tryThis: 'Watch a second kind of wave start where the first one hits the layer.',
    play: {
      sliders: [
        {
          label: 'Layer rock',
          role: '@input:pSpeed.mapping.value',
          range: [0.55, 1.5],
          scale: 'log',
          ends: ['soft', 'hard'],
          replay: true,
        },
        {
          label: 'Place',
          role: '@grid.params.sourceX',
          range: [0.05, 0.95],
          ends: ['left', 'right'],
          replay: true,
        },
        {
          label: 'Shake',
          role: '@grid.params.dropWidth',
          range: [0.008, 0.05],
          ends: ['sharp', 'dull'],
          replay: true,
        },
      ],
      switches: [{ label: 'Layer', of: 'stiff', replay: true }],
    },
  },
  {
    id: 'gravity-rutherford',
    name: 'Rutherford scattering',
    group: 'Gravity',
    tryThis: 'Drag the nucleus across the beam and watch the paths bend.',
    play: {
      sliders: [
        { label: 'Nucleus', role: 'strength', of: 'nucleus', range: [0, 4], ends: ['light', 'heavy'] },
        ribbons([100, 1500]),
      ],
    },
  },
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
    tryThis: 'Drag a star and watch both paths change.',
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
        ribbons([100, 2000]),
      ],
    },
  },
  {
    id: 'gravity-two-galaxies',
    name: 'Two galaxies',
    group: 'Gravity',
    tryThis: 'Watch the galaxies pull tails of stars out of each other.',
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
        ribbons(),
        trails(),
      ],
    },
  },
  {
    id: 'gravity-tidal-breakup',
    name: 'Tidal breakup',
    group: 'Gravity',
    tryThis: 'Watch the star tear the small clump into a stream.',
    play: {
      sliders: [
        { label: 'Star', role: 'strength', of: 'star', range: [0.1, 3], ends: ['light', 'heavy'] },
        {
          label: 'Gravity',
          role: 'motion.forceStrength',
          of: 'gravity-tidal-breakup-system',
          range: [0, 3],
          ends: ['weak', 'strong'],
        },
        trails(),
      ],
    },
  },
  {
    id: 'gravity-figure-eight',
    name: 'Figure-eight',
    group: 'Gravity',
    tryThis: 'Drag one star a little and watch the dance fall apart.',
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
    tryThis: 'Pull the probe back and let go to aim it at the planet.',
    play: {
      sliders: [
        { label: 'Planet', role: 'strength', of: 'planet', range: [0, 1.5], ends: ['light', 'heavy'] },
        trails(),
      ],
    },
  },
  {
    id: 'gravity-lagrange',
    name: 'Lagrange points',
    group: 'Gravity',
    tryThis: 'Make the planet heavier and watch its companions leave their places.',
    play: {
      sliders: [
        { label: 'Planet', role: 'strength', of: 'planet', range: [0, 0.5], ends: ['light', 'heavy'] },
        { label: 'Sun', role: 'strength', of: 'sun', range: [0.1, 3], ends: ['light', 'heavy'] },
        trails(),
      ],
    },
  },
  {
    id: 'gravity-sandbox',
    name: 'Gravity sandbox',
    group: 'Gravity',
    tryThis: 'Drag the star and watch the dust swing round it.',
    play: {
      sliders: [
        { label: 'Star', role: 'strength', of: 'star', range: [0, 10], ends: ['light', 'heavy'] },
        ribbons(),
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
    tryThis: 'Change the depth until the light gathers in one point.',
    play: {
      sliders: [
        { label: 'Depth', role: '@look.caustics.depth', range: [0.05, 1], ends: ['shallow', 'deep'] },
        { label: 'Bump', role: 'strength', of: 'bump', range: [0, 0.15], ends: ['flat', 'tall'] },
        {
          label: 'Bump width',
          role: 'size',
          of: 'bump',
          range: [0.05, 0.3],
          scale: 'log',
          ends: ['narrow', 'wide'],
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
  // A Scene recommended Look, not the plain preset, so it keeps the default swirl: no hidden Ribbons tuning.
  const base: Look = {
    layers: [{ kind: 'field', draw: 'palette' }],
    scales: [{ quantity: { from: 'view' }, palette: 'viridis' }],
    frame: { objects: 'skins', readout: true },
  };
  const look = (patch: LookPatch) => patchLook(base, patch);
  return id.startsWith('grid-') || id.startsWith('water-')
    ? look({ scale: { palette: 'berlin' } })
    : id === 'orbital-signed' || id === 'wave-chladni' || id === 'wave-doppler'
      ? look({ scale: { palette: 'berlin' }, layers: { contours: { levels: {} } } })
      : id.startsWith('shape-')
        ? look({ scale: { palette: 'berlin' }, layers: { contours: { threshold: {}, levels: {} } } })
        : base;
}
/** A Flow scene's own Look: velocity direction colours (not dimmed by speed) with ribbons riding the flow, and arrows when asked. */
function flowLook(arrows: boolean): Look {
  return {
    layers: [
      {
        kind: 'field',
        quantity: { from: 'view', derive: [{ op: 'direction' }] },
        draw: 'cyclic',
        cyclicWeight: 'none',
      },
      ...(arrows ? [{ kind: 'arrows' as const }] : []),
      { kind: 'ribbons' },
    ],
    frame: { readout: true },
  };
}
/**
 * The wind Look on a Flow: its speed in colour, the pressure as palette-coloured level lines on their own scale, and
 * ribbons riding the flow, with a legend bar for each scale.
 */
function windLook(speed: ViewQuantity, pressure: FieldRef): Look {
  return {
    layers: [
      { kind: 'field', quantity: speed, draw: 'palette' },
      { kind: 'contours', quantity: pressure, levels: { count: 8, spacing: 'log' } },
      { kind: 'ribbons', coloring: 'single', color: '#ffffff', opacity: 0.7, count: 500 },
    ],
    // Plasma keeps every pressure level a bright colour over the gray speed; Berlin's zero is black there.
    scales: [
      { quantity: speed, palette: 'gray' },
      { quantity: pressure, palette: 'plasma' },
    ],
    frame: { readout: true, legend: true },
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
    producer: { kind: 'velocity', kernel: 'vortex', strength: 1.2, scale: 0.9, seed },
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
    flowLook(true),
  );
}

/** A stationary seeded curl-noise velocity field, shown by direction colours and ribbons moving at its true speed. */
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
    flowLook(true),
  );
}

/** Uniform flow plus a matched doublet: exact potential flow outside its reference radius, regularized inside. */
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
      producer: { kind: 'velocity', kernel: 'uniform', strength, scale: 1, seed },
    },
    doublet: FieldObjectDefinition = {
      ...scalarObjectDefaults('cylinder-doublet'),
      name: 'Cylinder doublet',
      frame: { ...identityFrame },
      motion: { mode: 'still' },
      kind: 'vector-field',
      producer: { kind: 'velocity', kernel: 'doublet', strength, scale: 2 * coreRadius, seed },
    },
    flow = group('cylinder-flow', 'Potential flow around a cylinder', [uniform, doublet], {
      kind: 'velocity-sum',
    }),
    core = shape(
      'cylinder-core',
      'Reference core radius',
      { x: 0.5, y: 0.5, size: coreRadius, rotation: 0 },
      { kind: 'shape', shape: 'circle' },
    ),
    outline: FieldRef<ScalarSelection> = { object: core.id, output: 'value' };
  const quantities = withPolicy(
    viewQuantities({ object: flow.id, output: 'velocity', meaning: 'velocity' }),
    outline,
    {
      ...defaultScalarPolicy(),
      threshold: 0,
      autoThreshold: false,
      rangeMode: 'manual',
      bounds: { min: -0.1, max: 0.1 },
    },
  );
  return sceneRecipe(
    'flow-cylinder',
    seed,
    [flow, core],
    null,
    quantities,
    [flow.id],
    patchLook(flowLook(false), {
      layers: { contours: { quantity: outline, threshold: { color: '#a1acb5' } } },
    }),
  );
}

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
  return recipe(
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
  return recipe(
    'orbital-beat',
    seed,
    scalarAggregate,
    viewQuantities({ object: superposition.id, output: 'amplitude' }),
    ['orbital-beat-wavefunction'],
    phaseLook([0, 0.04 / Math.PI], true),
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

/**
 * A 3d (m = 2) eigenstate's signed amplitude Re(ψ·e^(−iθ)) ∝ cos(2φ − Et − θ): four lobes of alternating sign
 * that turn at E/2 as its phase advances; the view's Reference phase θ turns them by hand.
 */
export function createSignedOrbitalScene(seed = 17): FieldScene {
  validateSeed(seed);
  const orbital = group(
    'orbital-3d',
    '3d orbital',
    [
      {
        ...scalarObjectDefaults('orbital-3d-wavefunction'),
        name: '3d (m = 2) wavefunction',
        frame: { ...identityFrame },
        motion: { mode: 'still' },
        kind: 'complex-field',
        producer: {
          kind: 'orbital',
          terms: [{ n: 3, l: 2, m: 2, coefficient: [1, 0] }],
          slice: { ...defaultOrbitalSlice, bohrPerLocalUnit: 28 },
          orientation: copyAxes(identityOrbitalOrientation),
          // E₃ = −1/18 hartree, so the lobes turn at 18/36 = 0.5 rad per scene second.
          modelTimeRate: 18,
        },
      },
    ],
    { kind: 'coherent-amplitude', units: 'a0^-3/2' },
  );
  const signed = [{ op: 'signed-amplitude', referencePhase: 0 }] as const;
  const scalarAggregate = group('orbital-3d-signed', '3d orbital signed amplitude', [orbital], {
    kind: 'scalar',
    method: 'sum',
    units: 'a0^-3/2',
    gain: 1,
    offset: 0,
    childOutputs: { [orbital.id]: { output: 'amplitude', derive: signed } },
  });
  return recipe(
    'orbital-signed',
    seed,
    scalarAggregate,
    // The view reads the orbital's own amplitude, so the Field tab offers its Reference phase.
    viewQuantities(
      { object: orbital.id, output: 'amplitude', derive: signed },
      { ...defaultScalarPolicy(), threshold: 0, autoRule: 'zero', bounds: { min: -0.02, max: 0.02 } },
    ),
    ['orbital-3d-wavefunction'],
    recommendedFieldLook('orbital-signed'),
  );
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
  return recipe(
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
  | 'orbital-signed'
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
  | WaterSceneId
  | FluidSceneId
  | QuantumSceneId
  | GasSceneId
  | GasDynamicsSceneId
  | 'grid-poisson-capacitor'
  | PoissonExampleSceneId
  | GrowthSceneId
  | CreatureSceneId
  | LbmSceneId
  | ElasticSceneId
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
  | 'grid-fibre-gentle'
  | 'grid-fibre-tight'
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
  | 'grid-talbot-carpet'
  | 'grid-diffraction-grating'
  | 'grid-thin-film-bare'
  | 'grid-thin-film-coated'
  | 'grid-mach-zehnder'
  | typeof machZehnderPhaseSwitchSceneId;
type WaterSceneId = 'water-island' | 'water-beach' | 'water-rotating-tank';
type ReactionSceneId =
  | 'grid-heat-insulator'
  | 'grid-heat-contact'
  | HeatSceneId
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
type GasDynamicsSceneId = 'grid-gas-dynamics-sod' | typeof reflectedBlastSceneId;
type LbmSceneId = 'grid-lbm-wind-tunnel' | 'grid-lbm-karman' | 'grid-lbm-car';
type ElasticSceneId = 'grid-elastic-earthquake' | 'grid-elastic-earth' | 'grid-elastic-conversion';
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
  appearance?: 'emitter-device' | 'pool-drip';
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
function waveScene(
  id: WaveSceneId,
  seed: number,
  members: readonly Member[],
  show: 'signed' | 'density',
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
  const visibleLook = id === 'wifi-dead-spots' ? patchLook(look, { scale: { palette: 'cividis' } }) : look;
  return recipe(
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
    visibleLook,
  );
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
                    scale: { palette: 'berlin', colorRange: 'fixed', fixedBounds: signedBounds },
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
        ),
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
      return waveScene(
        id,
        seed,
        [
          {
            id: 'moving-emitter',
            name: 'Moving emitter',
            x: start.x,
            y: start.y,
            orbit,
            producer: emitter(frequencyFor(dopplerWavelength), { amplitude: [0.2, 0] }),
          },
        ],
        'signed',
      );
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
      return waveScene(id, seed, members, 'signed');
    }
  }
}

function shape(
  id: string,
  name: string,
  frame: Readonly<{ x: number; y: number; size: number; rotation: number }>,
  producer: ShapeProducer,
): FieldObjectDefinition {
  return {
    ...scalarObjectDefaults(id),
    name,
    frame: { ...frame },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 1,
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
      units: 'scaled',
      colors: { min: -0.8, max: 0.8 },
    },
  );
  return {
    ...scene,
    workspace: {
      ...scene.workspace,
      playback: { ...scene.workspace.playback, speed: 4 },
    },
  };
}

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
          waveform: { kind: 'pulse', repeat: 0 },
          start: 0.5,
        }),
      },
    ],
    'value',
    {
      size: 64,
      extent: { width: 2, height: 1.5 },
      units: 'sound',
      colors: { min: -0.4, max: 0.4 },
    },
  );
  return {
    document: {
      ...scene.document,
      callouts: [
        { id: 'speaker', text: 'Speaker', anchor: { kind: 'object', object: speaker } },
        {
          id: 'microphone',
          text: 'Microphone',
          anchor: { kind: 'world', point: { x: 0.625, y: 0.5 } },
        },
      ],
    },
    workspace: {
      ...scene.workspace,
      camera: { x: 0.5, y: 0.5, zoom: 0.4 },
      playback: { ...scene.workspace.playback, playing: false },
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
      size: 64,
      extent: { width: 2, height: 1.5 },
      units: 'sound',
      colors: { min: 0, max: 0.8 },
      look: { scale: { palette: 'magma' } },
    },
  );
  return {
    document: {
      ...scene.document,
      callouts: [
        ...speakers.map(({ id: speaker, name }) => ({
          id: speaker,
          text: name,
          anchor: { kind: 'object' as const, object: speaker },
        })),
        {
          id: 'microphone',
          text: 'Microphone',
          anchor: { kind: 'world', point: { x: 0.5, y: 0.75 } },
        },
      ],
    },
    workspace: {
      ...scene.workspace,
      camera: { x: 0.5, y: 0.5, zoom: 0.4 },
      playback: { ...scene.workspace.playback, playing: false, speed: 3 },
    },
  };
}

const fibreBendStart = 0.5;
const fibreInputY = 0.3;
const fibreHalfWidth = 0.03;
const fibreDriveX = 0.22;
const fibreSpan = 2.5;
const fibreTermination = 0.96;
const fibreSamples = 256 * fibreSpan + 1;
const distanceFromSegment = (p: number, low: number, high: number) => p - Math.max(low, Math.min(p, high));

function fibreIndex(radius: number): FieldObjectDefinition {
  const values = Array.from<number>({ length: fibreSamples * fibreSamples });
  for (let j = 0; j < fibreSamples; j++) {
    const y = 0.5 + fibreSpan * (j / (fibreSamples - 1) - 0.5);
    for (let i = 0; i < fibreSamples; i++) {
      const x = 0.5 + fibreSpan * (i / (fibreSamples - 1) - 0.5);
      const centerY = fibreInputY + radius;
      const edgeX = fibreBendStart + radius;
      const inlet = Math.hypot(distanceFromSegment(x, 0.16, fibreBendStart), y - fibreInputY);
      const angle = Math.max(-Math.PI / 2, Math.min(Math.atan2(y - centerY, x - fibreBendStart), 0));
      const arc = Math.hypot(
        x - (fibreBendStart + radius * Math.cos(angle)),
        y - (centerY + radius * Math.sin(angle)),
      );
      const outlet = Math.hypot(x - edgeX, distanceFromSegment(y, centerY, fibreTermination));
      values[j * fibreSamples + i] = Math.min(inlet, arc, outlet) <= fibreHalfWidth ? 0.5 : 0;
    }
  }
  return {
    ...scalarObjectDefaults('fibre-index'),
    name: 'Fibre index',
    kind: 'field',
    frame: { x: 0.5, y: 0.5, rotation: 0, size: fibreSpan },
    motion: { mode: 'still' },
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: fibreSamples, values },
  };
}

function fibreLaunch(): Member[] {
  const halfRows = 12;
  const rowSpacing = 0.00625;
  const u = 1.128212;
  const w = 2.380484;
  const profile = Array.from({ length: 2 * halfRows + 1 }, (_, i) => {
    const offset = (i - halfRows) * rowSpacing;
    const distance = Math.abs(offset) / fibreHalfWidth;
    const weight = distance <= 1 ? Math.cos(u * distance) : Math.cos(u) * Math.exp(-w * (distance - 1));
    return { offset, weight };
  });
  const totalWeight = profile.reduce((sum, source) => sum + source.weight, 0);
  return profile.map(({ offset, weight }, i) => ({
    id: `fibre-burst-${i}`,
    name: `Pulse element ${i + 1}`,
    x: fibreDriveX,
    y: fibreInputY + offset,
    producer: emitter(frequencyFor(0.08), {
      waveform: { kind: 'burst', cycles: 6, repeat: 0 },
      amplitude: [(0.12 * weight) / totalWeight, 0],
    }),
  }));
}

function createFibreScene(
  id: 'grid-fibre-gentle' | 'grid-fibre-tight',
  seed: number,
  radius: number,
): FieldScene {
  const scene = gridScene(
    id,
    seed,
    [{ role: 'index', medium: fibreIndex(radius), mapping: {} }],
    fibreLaunch(),
    'density',
    {
      size: 320,
      extent: { width: 1, height: fibreSpan },
      units: 'scaled',
      averaging: 0.25,
      look: {
        scale: {
          palette: 'magma',
          colorRange: 'fixed',
          fixedBounds: { min: 0, max: 0.04 },
          mapping: 'gamma',
          gamma: 0.55,
        },
        layers: {
          contours: { quantity: { object: 'fibre-index', output: 'value' }, threshold: { color: '#49a6cc' } },
        },
      },
    },
  );
  return { ...scene, workspace: { ...scene.workspace, camera: { x: 0.52, y: 0.72, zoom: 0.72 } } };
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
  const launch = aperture.map(({ offset, weight }, index): Member => ({
    id: `prism-burst-${index}`,
    name: `Pulse element ${index + 1}`,
    x: sourceX - offset * Math.sin(angle),
    y: sourceY + offset * Math.cos(angle),
    producer: emitter(frequencyFor(0.1), {
      waveform: { kind: 'burst', cycles: 6, repeat: 0 },
      amplitude: [(0.12 * weight) / weightSum, 0],
    }),
  }));
  const outline = { object: medium.id, output: 'value' } as const;
  const scene = gridScene(id, seed, [{ role: 'index', medium, mapping: {} }], launch, 'density', {
    size,
    extent: { width: 1.9, height: 1.72 },
    units: 'scaled',
    averaging: 0.25,
    look: {
      scale: {
        palette: 'magma',
        colorRange: 'fixed',
        fixedBounds: { min: 0, max: 0.006 },
        mapping: 'gamma',
        gamma: 0.55,
      },
      layers: { contours: { quantity: outline, threshold: { color: '#49a6cc' } } },
    },
  });
  const { workspace } = scene;
  const view = withPolicy(workspace.viewState.views[0], outline, {
    ...defaultScalarPolicy(),
    threshold: 0.25,
    autoThreshold: false,
    rangeMode: 'manual',
    bounds: { min: 0, max: 0.5 },
  });
  return {
    ...scene,
    workspace: {
      ...workspace,
      camera: { x: 0.56, y: 0.53, zoom: 0.53 },
      viewState: {
        ...workspace.viewState,
        views: [{ ...view, look: patchLook(view.look, { frame: { objects: undefined } }) }],
      },
    },
  };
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
  const extent = { width: 20 * wavelength, height: 22 * wavelength };
  const diagonalRow = 1 / (size * Math.SQRT2);
  const { i0, j0, ny } = gridLattice({ ...defaultGridDefinition('wave'), size, extent }, identityFrame);
  // Optical coordinates are in wavelengths with y pointing up. The solver lattice is in world units with y down.
  const point = (x: number, y: number) => ({
    x: i0 / size + x * wavelength,
    y: (j0 + ny - 1) / size - y * wavelength,
  });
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
    phaseSwitch ? 8 : 2.5,
    4.8 * wavelength,
    wavelength,
    -Math.PI / 2,
    1 / (40 * size),
  );
  const index = group(
    'mach-zehnder-index',
    'Dielectric plates',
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
  );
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
  const indexRef = { object: index.id, output: 'value' } as const;
  const density = { object: `${id}-grid`, output: 'density' } as const;
  const strength = phaseSwitch ? ({ from: 'subject-object', output: 'density' } as const) : density;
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
      extent,
      units: 'scaled',
      bandWidth: 2,
      reference: 'mach-zehnder-front-5',
      ...(phaseSwitch ? {} : { emitterAppearance: 'emitter-bar' as const }),
      look: {
        scale: {
          quantity: strength,
          palette: 'magma',
          colorRange: 'fixed',
          fixedBounds: phaseSwitch ? { min: 0.06, max: 0.28 } : { min: 0, max: 0.16 },
        },
        layers: {
          field: { quantity: strength },
          contours: { quantity: indexRef, threshold: { color: '#66b7d7' } },
        },
      },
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
                sourceGroup(ids.west, 'West input', members),
                sourceGroup(
                  ids.south,
                  'South input',
                  members.map((source, i) => ({
                    ...source,
                    id: `${source.id}-south`,
                    ...point(4.5 + machZehnderLaunchProfile[i].offset, 5),
                  })),
                ),
              ],
            }
          : object,
      )
    : document.root.children;
  const view = withPolicy(
    {
      ...workspace.viewState.views[0],
      ...viewQuantities({ object: density.object, output: 'amplitude' }),
    },
    indexRef,
    {
      ...defaultScalarPolicy(),
      threshold: 0.2,
      autoThreshold: false,
      rangeMode: 'manual',
      bounds: { min: 0, max: 0.84 },
    },
  );
  return {
    ...scene,
    document: {
      ...document,
      root: { ...document.root, children },
      callouts: [
        { id: 'phase-plate', text: 'Phase plate', anchor: { kind: 'object', object: phasePlate.id } },
        {
          id: 'right-output',
          text: phaseSwitch ? 'Right exit →' : 'Right output',
          anchor: { kind: 'world', point: point(15.5, 16) },
        },
        {
          id: 'upper-output',
          text: phaseSwitch ? 'Upper exit ↑' : 'Upper output',
          anchor: { kind: 'world', point: point(12.5, 19) },
        },
      ],
    },
    workspace: {
      ...workspace,
      selection: [phasePlate.id],
      camera: { x: 0.5, y: 0.5, zoom: phaseSwitch ? 0.34 : 0.38 },
      viewState: { ...workspace.viewState, views: [view] },
    },
  };
}

function coupledGuide(id: string): FieldObjectDefinition {
  const { gridFrame, guideSpan, samples } = coupledWaveguideGeometry;
  return {
    ...scalarObjectDefaults(id),
    name: 'Coupled guide index',
    kind: 'field',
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
      enabled: false,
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
    frame: { x: 0.75, y: 0.5, rotation: 0, size: 1 },
    grid: {
      ...defaultGridDefinition('wave'),
      size: 320,
      extent: { width: 2.5, height: 0.7 },
      units: 'scaled',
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
  const look = patchLook(recommendedFieldLook(id), {
    scale: { palette: 'magma', colorRange: 'fixed', fixedBounds: { min: 0, max: 0.025 } },
    layers: {
      contours: { quantity: { object: guide.id, output: 'value' }, threshold: { color: '#5ae6ee' } },
    },
  });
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
  const viewState = scene.workspace.viewState;
  const view = viewState.views[0];
  return {
    ...scene,
    workspace: {
      ...scene.workspace,
      camera: { x: 0.68, y: 0.5, zoom: 0.48 },
      playback: { ...scene.workspace.playback, speed: 2 },
      viewState: {
        ...viewState,
        views: [{ ...view, look: patchLook(view.look, { frame: { objects: undefined } }) }],
      },
    },
  };
}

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
  const look = patchLook(recommendedFieldLook(directionalCouplerSceneId), {
    scale: { palette: 'magma', colorRange: 'fixed', fixedBounds: bounds },
    layers: {
      contours: { quantity: { object: guide.id, output: 'value' }, threshold: { color: '#5ae6ee' } },
    },
  });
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
  const viewState = scene.workspace.viewState;
  const view = viewState.views[0];
  return {
    ...scene,
    document: {
      ...scene.document,
      callouts: [{ id: 'launch', text: 'Launch', anchor: { kind: 'object', object: ids.reference } }],
    },
    workspace: {
      ...scene.workspace,
      camera: { x: 0.48, y: 0.5, zoom: 0.4 },
      playback: { ...scene.workspace.playback, speed: 2 },
      viewState: {
        ...viewState,
        views: [{ ...view, look: patchLook(view.look, { frame: { objects: undefined } }) }],
      },
    },
  };
}

function createPhotonicCrystalScene(id: PhotonicCrystalSceneId, seed: number): FieldScene {
  validateSeed(seed);
  const { grid, index, launch, callouts } = photonicCrystal(id);
  const density = { from: 'subject-object', output: 'density' } as const;
  const indexValue = { object: index.id, output: 'value' } as const;
  const look = patchLook(recommendedFieldLook(id), {
    scale: {
      quantity: density,
      palette: 'magma',
      colorRange: 'fixed',
      fixedBounds: { min: 0, max: id === photonicCrystalSceneIds.bend ? 0.12 : 1.4567763805389404 },
    },
    layers: {
      field: { quantity: density },
      contours: { quantity: indexValue, threshold: { color: '#66b7d7' } },
    },
  });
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
  const view = withPolicy(workspace.viewState.views[0], indexValue, {
    ...defaultScalarPolicy(),
    threshold: 1,
    autoThreshold: false,
    rangeMode: 'manual',
    bounds: { min: 0, max: 2 },
  });
  return {
    document: { ...document, callouts },
    workspace: {
      ...workspace,
      camera: { x: 0.5, y: 0.5, zoom: 0.25 },
      playback: { ...workspace.playback, speed: 4 },
      viewState: { ...workspace.viewState, views: [view] },
    },
  };
}

function createOpticalRingScene(id: OpticalRingSceneId, seed: number): FieldScene {
  validateSeed(seed);
  const { grid, index, launch, callouts } = opticalRing(id);
  const density = { object: grid.id, output: 'density' } as const;
  const indexValue = { object: index.id, output: 'value' } as const;
  const bounds = { min: 0, max: 0.12 };
  const look = patchLook(recommendedFieldLook(id), {
    scale: { quantity: density, palette: 'magma', colorRange: 'fixed', fixedBounds: bounds },
    layers: {
      field: { quantity: density },
      contours: { quantity: indexValue, threshold: { color: '#66b7d7' } },
    },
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
  let view = workspace.viewState.views[0];
  view = withPolicy(view, density, {
    ...defaultScalarPolicy(),
    threshold: 0.06,
    autoThreshold: false,
    rangeMode: 'manual',
    bounds,
  });
  view = withPolicy(view, indexValue, {
    ...defaultScalarPolicy(),
    threshold: 0.25,
    autoThreshold: false,
    rangeMode: 'manual',
    bounds: { min: 0, max: 0.5 },
  });
  return {
    ...scene,
    document: { ...scene.document, callouts },
    workspace: {
      ...workspace,
      camera: { x: 0.5, y: 0.5, zoom: 0.4 },
      playback: { ...workspace.playback, speed: 12 },
      viewState: {
        ...workspace.viewState,
        views: [view],
      },
    },
  };
}

function createOpticalTwoBitAdderScene(seed: number): FieldScene {
  const halfAdder = createOpticalHalfAdderScene(seed);
  const stock = opticalHalfAdderFixture(halfAdder.document)!;
  const stages = opticalTwoBitStages.map((name) => opticalTwoBitStageAssembly(stock, name));
  const assembly = group(
    opticalTwoBitAdderAssemblyId,
    'Two-bit optoelectronic circuit',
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
    front = emitterLine('front', 25, 0.08, wavelength / 2, () =>
      emitter(frequencyFor(wavelength), { amplitude: [0.12, 0] }),
    );
  switch (id) {
    case 'grid-whispering-gallery':
      return createWhisperingGalleryScene(seed);
    case 'grid-sound-open-air':
      return createOpenAirSoundScene(seed);
    case 'grid-sound-two-speakers':
      return createTwoSpeakerSoundScene(seed);
    case 'grid-fibre-gentle':
      return createFibreScene(id, seed, 0.25);
    case 'grid-fibre-tight':
      return createFibreScene(id, seed, 0.055);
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
        producer: createPaintedPattern('empty', 65),
      };
      const scene = gridScene(
        id,
        seed,
        [{ role: 'walls', medium: walls, mapping: { level: 0.5 } }],
        front,
        'value',
        {
          size: 192,
          averaging: 0.35,
          colors: { min: -0.35, max: 0.35 },
        },
      );
      return { ...scene, workspace: { ...scene.workspace, selection: [walls.id] } };
    }
    case 'grid-double-slit': {
      // A wall 0.02 thick (10 cells) with two slits a wavelength wide, four wavelengths apart as in Two slits; its
      // outer pieces run past the extent so nothing slips round through the band. Level 0: a wall is the boxes' inside.
      const piece = (pieceId: string, name: string, from: number, to: number) =>
        shape(
          pieceId,
          name,
          { x: 0.35, y: (from + to) / 2, size: (to - from) / 2, rotation: 0 },
          { kind: 'shape', shape: 'box', aspect: 0.01 / ((to - from) / 2) },
        );
      const walls = group(
        'walls',
        'Walls',
        [
          piece('wall-low', 'Lower wall', -0.3, 0.3),
          piece('wall-middle', 'Wall between the slits', 0.38, 0.62),
          piece('wall-high', 'Upper wall', 0.7, 1.3),
        ],
        {
          kind: 'scalar',
          method: 'union',
          units: 'world',
          gain: 1,
          offset: 0,
          blend: { width: 0, profile: 'circular' },
        },
      );
      return gridScene(id, seed, [{ role: 'walls', medium: walls, mapping: { level: 0 } }], front, 'value');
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
        { emitterAppearance: 'emitter-bar' },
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
        'density',
      );
    case 'grid-lensing-point':
      return gridScene(
        id,
        seed,
        [{ role: 'index', medium: lensWell(0.4, -2), mapping: {} }],
        [{ id: 'star', name: 'Star', x: 0.1, y: 0.5, producer: emitter(frequencyFor(wavelength)) }],
        'density',
        // The source's near field would set the fitted range and leave the focus dark.
        { colors: { min: 0, max: 0.08 } },
      );
    case 'grid-lensing-binary': {
      // Share Gravity's authored binary masses and orbit, rotated so the front has room to reach the pair.
      const bodies = binaryStarBodies().map((body) => {
          const dx = body.x - 0.5,
            dy = body.y - 0.5;
          return { ...body, x: 0.5 - dy, y: 0.5 + dx, vx: -body.vy, vy: body.vx };
        }),
        index: FieldGroupDefinition = {
          ...group('lens-binary-index', 'Binary mass wells', bodies.map(gravityBodyField), {
            kind: 'scalar',
            method: 'sum',
            units: 'dimensionless',
            gain: -0.4,
            offset: 0,
          }),
          memberMotion: { mode: 'gravity', settings: { ...defaultMotionSettings } },
        },
        wavelength = 0.05,
        spacing = 0.95 * wavelength;
      // The index gain is independent of each Gravity mass; λ=0.05 gives sixteen nodes per wave at 320 nodes/unit.
      const scene = gridScene(
        id,
        seed,
        [{ role: 'index', medium: index, mapping: {} }],
        emitterLine('front', 18, 0.08, spacing, () =>
          emitter(frequencyFor(wavelength), {
            amplitude: [0.6 * spacing * ((2 * Math.PI) / wavelength) * 0.0625, 0],
          }),
        ),
        'density',
        {
          size: 320,
          colors: { min: 0, max: 0.2 },
          emitterAppearance: 'emitter-bar',
          look: { scale: { palette: 'berlin' }, frame: { objects: 'markers' } },
        },
      );
      return scene;
    }
    case 'grid-talbot-carpet': {
      // Six slits a wavelength (0.025) wide, d = 4 wavelengths apart. Behind the wall the mean-square strength repeats
      // the slits' image every Talbot length 2d²/λ = 32 wavelengths = 0.8, at 8 cells per wavelength (320 nodes a
      // side), with the image shifted half a period at half of it. Six slits, not ten: ten need 11 wall pieces and
      // about 40 emitters at a wavelength apart, where six take the grid, seven wall pieces and a front of 24 emitters
      // spaced 0.95 wavelength (under one, so no side lobes). The outer pieces run past the extent so nothing slips
      // round.
      const lambda = 0.025,
        period = 4 * lambda,
        left = 0.1,
        right = left + 0.012,
        slits = Array.from({ length: 6 }, (_, k) => 0.5 + (k - 2.5) * period),
        edges = [-0.3, ...slits.flatMap((y) => [y - lambda / 2, y + lambda / 2]), 1.3],
        pieces = Array.from({ length: 7 }, (_, k) =>
          strip(`wall-${k + 1}`, `Wall piece ${k + 1}`, left, right, edges[2 * k], edges[2 * k + 1]),
        ),
        spacing = 0.95 * lambda;
      return gridScene(
        id,
        seed,
        [{ role: 'walls', medium: mediumGroup('walls', 'Walls', pieces), mapping: { level: 0 } }],
        // The front's strength is |A|/(2·spacing·k·c0²) = 0.3, as in the other scenes.
        emitterLine('front', 24, 0.05, spacing, () =>
          emitter(frequencyFor(lambda), {
            amplitude: [0.6 * spacing * ((2 * Math.PI) / lambda) * 0.0625, 0],
          }),
        ),
        'density',
        { size: 320, colors: { min: 0, max: 0.1 } },
      );
    }
    case 'grid-diffraction-grating': {
      // Eight equal slits (λ = 0.08, d = 2.5λ) produce first orders at ±23.58°. Transpose the validated 1×6
      // aperture fixture so the same 256 nodes/unit and physical extent fit a desktop view. The picture remains
      // near-field interference; native lock-in samples provide the angular-spectrum diagnostic in its test.
      const lambda = 0.08,
        pitch = 2.5 * lambda,
        slitWidth = lambda,
        wallBottom = 0.1015625,
        wallTop = 0.12109375,
        sourceY = 0.05078125,
        sourceSpacing = 0.95 * lambda,
        centers = Array.from({ length: 8 }, (_, index) => 0.5 + (index - 3.5) * pitch),
        edges = [-3, ...centers.flatMap((center) => [center - slitWidth / 2, center + slitWidth / 2]), 4],
        pieces = Array.from({ length: 9 }, (_, index) => ({
          ...shape(
            `wall-${index + 1}`,
            `Wall piece ${index + 1}`,
            {
              x: (edges[2 * index] + edges[2 * index + 1]) / 2,
              y: (wallBottom + wallTop) / 2,
              size: (wallTop - wallBottom) / 2,
              rotation: 0,
            },
            {
              kind: 'shape',
              shape: 'box',
              aspect: (edges[2 * index + 1] - edges[2 * index]) / 2 / ((wallTop - wallBottom) / 2),
            },
          ),
          appearance: 'metal-plate' as const,
        })),
        walls = mediumGroup('walls', 'Walls', pieces),
        frequency = frequencyFor(lambda),
        front = Array.from({ length: 24 }, (_, index) => ({
          id: `front-${index + 1}`,
          name: `Element ${index + 1}`,
          x: 0.5 + (index - 11.5) * sourceSpacing,
          y: sourceY,
          producer: emitter(frequency, {
            amplitude: [0.6 * sourceSpacing * ((2 * Math.PI) / lambda) * 0.0625, 0],
          }),
        })),
        scene = gridScene(
          'grid-diffraction-grating',
          seed,
          [{ role: 'walls', medium: walls, mapping: { level: 0 } }],
          front,
          'density',
          {
            size: 256,
            extent: { width: 6, height: 1 },
            units: 'scaled',
            reference: 'front-12',
            colors: { min: 0, max: 0.25 },
            emitterAppearance: 'emitter-bar',
          },
        );
      return { ...scene, workspace: { ...scene.workspace, camera: { x: 0.5, y: 0.5, zoom: 0.25 } } };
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
    case 'grid-heat-sink-fins':
    case 'grid-heat-copper-pan':
    case 'grid-heat-double-glazing':
    case 'grid-heat-thermal-cloak': {
      const { size, params, inputs, maxFlux } = heatSceneMedia(id);
      const scene = reactionScene(
        id,
        seed,
        'heat',
        'Heat grid',
        { size, params: { ...defaultGridDefinition('heat').params, ...params } },
        inputs,
        { min: 0, max: 1 },
      );
      return withHeatFlux(scene, `${id}-grid`, maxFlux);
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
      size: 256,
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
      ? flowLook(false)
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

/**
 * A campfire at night. The dye is the heat: each log holds it, with embers that wander along the bark so the flames
 * never settle, and the night air takes it well below 0 fast, which ends the flames in licking tips; a milder night
 * lets the box's own circulation grow them into a jet within 20 s. A log and its embers are one union inside the
 * pile's, so a drag moves them together.
 */
function campfireScene(id: 'grid-fluid-campfire', seed: number): FieldScene {
  const log = (
    key: string,
    x: number,
    y: number,
    half: number,
    rotation: number,
    embers: readonly number[],
  ) => {
    const thick = 0.028;
    const pile = mediumGroup(`log-${key}`, `Log ${key.toUpperCase()}`, [
      shape(
        `log-${key}-wood`,
        `Wood ${key.toUpperCase()}`,
        { x, y, size: thick, rotation },
        { kind: 'shape', shape: 'box', aspect: half / thick },
      ),
      ...embers.map((along, k) => {
        const cx = x + along * Math.cos(rotation),
          cy = y + along * Math.sin(rotation);
        return {
          ...shape(
            `log-${key}-ember-${k + 1}`,
            `Ember ${key.toUpperCase()}${k + 1}`,
            { x: cx, y: cy, size: 0.018, rotation: 0 },
            { kind: 'shape', shape: 'circle' },
          ),
          motion: { mode: 'inherit' as const },
          wander: { cx, cy, inner: 0, outer: 0.02, rate: 14 },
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
    'Night air',
    {
      size: 256,
      extent: { width: 2.2, height: 1 },
      edges: 'reflect',
      // Long steps blur little, so the flames split and curl.
      timeStep: 3,
      params: { ...defaultGridDefinition('fluid').params, buoyancy: 4, dyeFade: 1 },
    },
    [
      {
        role: 'dyeSource',
        medium: mediumGroup('campfire-logs', 'Logs', [
          log('a', 0.5, 0.955, 0.22, 0.05, [-0.13, 0.12]),
          log('b', 0.43, 0.905, 0.17, -0.42, [-0.04, 0.08]),
          log('c', 0.59, 0.905, 0.16, 0.48, [-0.06, 0.06]),
        ]),
        mapping: { scale: 25 },
      },
      {
        role: 'leaks',
        medium: strip('night-air', 'Night air', -1, 2, -0.1, 1.1),
        mapping: { rate: 3.6, outside: -0.5 },
      },
    ],
    'value',
  );
  return {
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
  };
}

/** The room's air in world units: 16:9 with the floor's thickness below it. */
const roomAir = { left: 0.5 - 8 / 9, right: 0.5 + 8 / 9, floor: 0.943 };

/**
 * A room seen side-on, its air from the ceiling (y 0) to the floor. The dye is the temperature, 0 comfortable: the air
 * conditioner is a vent of cold air, the radiator holds its air warm and the open window takes the air beside it toward
 * the outside. Each bound shape is the body that is drawn, so it is also what a drag takes.
 */
function roomScene(id: 'grid-fluid-room', seed: number): FieldScene {
  const { left, right, floor } = roomAir;
  const body = (
    ...[bodyId, name, x, y, halfWidth, halfHeight]: [string, string, number, number, number, number]
  ) => strip(bodyId, name, x - halfWidth, x + halfWidth, y - halfHeight, y + halfHeight);
  const scene = fluidScene(
    id,
    seed,
    'Room air',
    {
      size: 192,
      extent: { width: right - left, height: floor },
      edges: 'reflect',
      params: { ...defaultGridDefinition('fluid').params, buoyancy: 2, dyeFade: 0.12 },
    },
    [
      {
        role: 'vents',
        medium: body('room-ac', 'Air conditioner', 0.06, 0.15, 0.165, 0.052),
        mapping: { speed: 0.9, direction: 60, supply: -1 },
      },
      {
        role: 'dyeSource',
        medium: body('room-radiator', 'Radiator', 1.02, 0.84, 0.15, 0.1),
        mapping: { scale: 10 },
      },
      {
        role: 'leaks',
        medium: body('room-window', 'Window', right - 0.02, 0.48, 0.02, 0.19),
        mapping: { rate: 1.2, outside: (33 - roomCelsius.zero) / roomCelsius.perUnit },
      },
    ],
    'velocity',
  );
  const { document, workspace } = scene;
  const person = roomPersonSpot(roomAir, 0.6);
  const air = `${id}-grid`;
  const temperature = { object: air, output: 'value' } as const;
  // The view shows the velocity, which the ribbons follow, under the temperature's colour. Fixed bounds: a colour
  // always means the same temperature, and a room of one temperature looks it.
  const quantities = withPolicy(workspace.viewState.views[0], temperature, {
    ...defaultScalarPolicy(),
    threshold: 0,
    autoThreshold: false,
    rangeMode: 'manual',
    bounds: { min: -1, max: 1 },
  });
  const look: Look = {
    layers: [
      { kind: 'field', quantity: temperature, draw: 'palette' },
      { kind: 'ribbons', coloring: 'single', color: '#33566b', opacity: 0.35, count: 700 },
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
                frame: { ...child.frame, x: (left + right) / 2, y: floor / 2 },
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
      camera: { x: 0.43, y: 0.5, zoom: 0.8 },
      probes: {
        ...workspace.probes,
        point: { view: workspace.viewState.views[0].id, position: [person.x, person.y] },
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
          size: 256,
          edges: 'open',
          // Long steps blur the curls less.
          timeStep: 1.5,
          params: { ...defaultGridDefinition('fluid').params, inflow: 1.2, dyeFade: 0.3 },
        },
        [
          { role: 'obstacles', medium: obstacles, mapping: { level: 0 } },
          { role: 'dyeSource', medium: source, mapping: { scale: 100 } },
        ],
        'value',
      );
    }
    case 'grid-fluid-cylinder': {
      // An open channel at inflow 2 (a unit box in half a second) round a cylinder 0.14 across, about 36 cells: the
      // street sheds at roughly 2.9 Hz (Strouhal 0.2). Five thin bars upstream hold dye (their depth reaches 0.01,
      // which scale 200 turns into full dye); the cylinder group is the obstacles, solid inside at level 0.
      const cylinder = mediumGroup('cylinder', 'Cylinder', [
        shape(
          'cylinder-disc',
          'Cylinder',
          { x: 0.3, y: 0.5, size: 0.07, rotation: 0 },
          { kind: 'shape', shape: 'circle' },
        ),
      ]);
      const bars = mediumGroup(
        'dye-bars',
        'Dye bars',
        [0.3, 0.4, 0.5, 0.6, 0.7].map((y, k) =>
          strip(`dye-bar-${k}`, `Dye bar ${k + 1}`, 0.03, 0.08, y - 0.01, y + 0.01),
        ),
      );
      return fluidScene(
        id,
        seed,
        'Fluid grid',
        { edges: 'open', params: { ...defaultGridDefinition('fluid').params, inflow: 2 } },
        [
          { role: 'obstacles', medium: cylinder, mapping: { level: 0 } },
          { role: 'dyeSource', medium: bars, mapping: { scale: 200 } },
        ],
        'velocity',
      );
    }
    case 'grid-fluid-heater': {
      // A closed box seen side-on (y grows downward), a heater strip on the floor holding dye at 1 that Buoyancy 3
      // lifts in plumes (peak about 1.2·sqrt(3) = 2.1 a second); dye fades at 0.4 a second, so the box does not fill.
      const heater = mediumGroup('heater', 'Heater', [
        { ...strip('heater-strip', 'Heater', 0.4, 0.6, 0.92, 0.96), appearance: 'radiator' },
      ]);
      const scene = fluidScene(
        id,
        seed,
        'Fluid grid',
        { edges: 'reflect', params: { ...defaultGridDefinition('fluid').params, buoyancy: 3, dyeFade: 0.4 } },
        [{ role: 'dyeSource', medium: heater, mapping: { scale: 200 } }],
        'value',
      );
      // The whole box opens above the playback bar, so its floor heater can be dragged.
      return { ...scene, workspace: { ...scene.workspace, camera: { x: 0.5, y: 0.58, zoom: 0.7 } } };
    }
  }
}

/**
 * A shape whose value is the bed height itself in the water scenes' ground (level 0, scale 1): a cone of height `apex` at
 * its centre falling `slope` per world unit, which the ground clamp floors. An object's value is gain · (depth + offset),
 * and `size` only places the shape's own edge, which the offset compensates.
 */
const cone = (coneId: string, name: string, x: number, y: number, apex: number, slope: number) => ({
  ...shape(coneId, name, { x, y, size: 0.1, rotation: 0 }, { kind: 'shape', shape: 'circle' }),
  gain: slope,
  offset: apex / slope - 0.1,
});

/** A `strip` valued gain · (depth + offset): a ramp or ridge in the water scenes' ground. */
const slab = (
  slabId: string,
  name: string,
  [left, right, from, to]: readonly [number, number, number, number],
  gain: number,
  offset: number,
) => ({
  ...shape(
    slabId,
    name,
    { x: (left + right) / 2, y: (from + to) / 2, size: (to - from) / 2, rotation: 0 },
    { kind: 'shape', shape: 'box', aspect: (right - left) / 2 / ((to - from) / 2) },
  ),
  gain,
  offset,
});

/** Water scenes share a Surface view. When present, the ground group's signed values are bed heights. */
function waterScene(id: WaterSceneId, seed: number, ground?: FieldGroupDefinition): FieldScene {
  validateSeed(seed);
  const definition = defaultGridDefinition('shallow-water');
  const rotating = id === 'water-rotating-tank';
  const grid: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name: 'Water grid',
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...definition,
      size: rotating ? 64 : 256,
      edges: 'reflect',
      ...(rotating && {
        extent: { width: 1.8, height: 1.8 },
        params: { ...definition.params, f0: 5, depthMargin: 0.012, dropWidth: 0.09 },
      }),
      inputs: ground ? { ground: { object: ground.id, mapping: { level: 0, scale: 1, deepest: 0.1 } } } : {},
    },
  };
  const base = recommendedFieldLook(id);
  const look =
    // Keep troughs and crests in Batlow's blue-to-teal range at the bundled wave amplitudes.
    patchLook(base, {
      scale: {
        palette: 'batlow',
        colorRange: 'fixed',
        fixedBounds: rotating ? { min: -0.012, max: 0.055 } : { min: -0.022, max: 0.11 },
      },
      // The tank's bump is low, so light shows its shape.
      ...(rotating && { layers: { field: { relief: { strength: 0.5 } } }, frame: { legend: true } }),
    });
  const scene = sceneRecipe(
    id,
    seed,
    ground ? [grid, ground] : [grid],
    null,
    viewQuantities(
      { object: grid.id, output: 'value' },
      { ...defaultScalarPolicy(), bounds: { min: -0.03, max: 0.03 } },
    ),
    [],
    look,
  );
  if (!rotating) {
    return scene;
  }
  // Touch needs a native Surface view, while the ribbons follow the native Flow.
  const speed = { from: 'view', derive: [{ op: 'magnitude' }] } as const;
  return withCarriedViews(
    scene,
    [],
    [
      {
        ...viewQuantities({ object: grid.id, output: 'velocity', meaning: 'velocity' }),
        lookId: 'custom',
        look: {
          layers: [
            { kind: 'field', draw: 'palette', quantity: speed },
            {
              kind: 'ribbons',
              follow: 'even',
              speed: 0.55,
              count: 320,
              tail: 34,
              opacity: 0.65,
              coloring: 'single',
              color: '#e6f3f6',
            },
          ],
          scales: [
            { quantity: speed, palette: 'batlow', colorRange: 'fixed', fixedBounds: { min: 0, max: 0.025 } },
          ],
          frame: { objects: 'skins', readout: true, legend: true },
        },
      },
    ],
  );
}

export function createWaterScene(id: WaterSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'water-rotating-tank':
      return waterScene(id, seed);
    case 'water-island': {
      // A cone island 0.03 high with its coast 0.1 out, shelving to the floor, and a submerged mound 0.05 high that
      // circles in the open water to the left: the waves it pushes slow over the shelf and bend round the island.
      const orbit: OrbitPath = { cx: 0.22, cy: 0.5, rx: 0.03, ry: 0.03, angle: 0, phase: 0, speed: 5 };
      const start = orbitalPosition(orbit);
      const maker: FieldObjectDefinition = {
        ...cone('wave-maker', 'Wave maker', start.x, start.y, -0.05, 0.5),
        motion: { mode: 'orbit' },
        orbit,
      };
      return waterScene(id, seed, {
        ...mediumGroup('ground', 'Ground', [cone('island', 'Island', 0.68, 0.5, 0.03, 0.3), maker]),
        appearance: 'beach',
      });
    }
    case 'water-beach': {
      // A beach rising 0.2 per unit from a floor at x = 0.1 to land at x = 0.6, with a ridge across the floor that
      // sways to and fro and sends plane waves up it.
      const orbit: OrbitPath = { cx: 0.1, cy: 0.5, rx: 0.02, ry: 0.02, angle: 0, phase: 0, speed: 5 };
      const start = orbitalPosition(orbit);
      const ridge: FieldObjectDefinition = {
        ...slab('wave-maker', 'Wave maker', [start.x - 0.02, start.x + 0.02, -0.3, 1.3], 0.5, -0.16),
        motion: { mode: 'orbit' },
        orbit,
      };
      // Its upper and lower edges lie farther out than the land is deep, or the ground would fall away along them.
      const beach = slab('beach', 'Beach', [0.5, 1.6, -0.6, 1.6], 0.2, -0.1);
      return waterScene(id, seed, {
        ...mediumGroup('ground', 'Ground', [beach, ridge]),
        appearance: 'beach',
      });
    }
  }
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
  // The view shows the average density (scalar) instead of the wave function's phase and density.
  average = false,
): FieldScene {
  validateSeed(seed);
  const object: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name: 'Quantum grid',
    ...(id === 'quantum-hits' && { appearance: 'quantum-apparatus' as const }),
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
    average
      ? viewQuantities(
          { object: object.id, output: 'density' },
          { ...defaultScalarPolicy(), bounds: { min: 0, max: densityMax } },
        )
      : viewQuantities({ object: object.id, output: 'amplitude' }),
    [],
    average ? recommendedFieldLook(id) : phaseLook([0, densityMax], false),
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
      // A packet at wavenumber 100 (energy 12.5) meets a barrier 0.035 thick (9 cells) at 1.3 times its energy: the
      // rectangular barrier transmits 6.86 percent on this grid (exact 7.77). The scale saturates the clamp
      // within a cell, so the barrier is flat; outside the shape the clamp floors the potential at 0.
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
      // The double slit's packet and wall with the detector screen at 0.9 firing packet after packet: view A the wave
      // function, view B the dots (fx-htpl1). The views cannot be summed, so the dots have a view of their own.
      const scene = quantumScene(
        id,
        seed,
        {
          edges: 'open',
          params: quantumParams({
            packetX: 0.17,
            packetWidth: 0.09,
            momentumX: (2 * Math.PI) / 0.08,
            screenX: 0.9,
            fireRepeatedly: 1,
          }),
        },
        [{ role: 'walls', object: slitWall(true), mapping: { level: 0 } }],
        0.15,
      );
      return withCarriedViews(
        scene,
        [],
        [
          {
            ...viewQuantities(
              { object: `${id}-grid`, kind: 'scalar', output: 'named', name: 'hits' },
              { ...defaultScalarPolicy(), bounds: { min: 0, max: 1 } },
            ),
            // The dots are a count, so A's phase colours do not apply: a plain heatmap.
            look: patchLook(recommendedFieldLook('quantum-hits'), {
              scale: { palette: 'gray', colorRange: 'fixed', fixedBounds: { min: 0, max: 1 } },
            }),
            lookId: 'custom',
          },
        ],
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
        // The orbit's average reaches 0.1 to 0.14.
        0.15,
        true,
      );
    }
    case 'quantum-flux-slit': {
      // The double slit's packet and wall with a solenoid disc (0.03 radius, 7 cells) in the pier at (0.4, 0.5), half a
      // flux quantum: the fringes sit half a period from the flux 0 scene's (fx-sdgox). The cut runs from the disc to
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
            flux: 0.5,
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
 * A gas scene (fx-qbfee): the grid, its walls and its initial density as siblings under the scene root,
 * the view on the density. A wall across the box leaves a gap; the gas starts in the left half and leaks through.
 */
export function createGasScene(id: GasSceneId, seed = 17): FieldScene {
  validateSeed(seed);
  const walls = mediumGroup('wall', 'Wall', [
      { ...strip('wall-top', 'Wall top', 0.48, 0.52, -0.1, 0.42), appearance: 'gas-partition' },
      { ...strip('wall-bottom', 'Wall bottom', 0.48, 0.52, 0.58, 1.1), appearance: 'gas-partition' },
    ]),
    left = mediumGroup('left-half', 'Left half', [strip('left-strip', 'Left half', 0, 0.48, 0, 1)]),
    object: FieldObjectDefinition = {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Gas grid',
      appearance: 'gas-box',
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('gas'),
        size: 128,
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
      { ...defaultScalarPolicy(), bounds: { min: 0, max: 4 } },
    ),
    [],
    patchLook(recommendedFieldLook(id), { scale: { palette: 'magma' } }),
  );
}

/**
 * Gas-dynamics scenes (fx-0maku): the grid and its initial regions as siblings under the scene root, the
 * view on the density with a line probe along the tube. The Sod shock tube is a closed channel 1 long and 0.2 high with
 * a membrane mid-channel: the gas on the left is eight times as dense and ten times the pressure of the gas on the
 * right (the ambient state). Both pressures are a hundredth of Sod's, which slows every wave tenfold so the shock
 * takes a few seconds to cross; at t seconds the tube shows Sod's solution at t / 10.
 */
export function createGasDynamicsScene(id: GasDynamicsSceneId, seed = 17): FieldScene {
  validateSeed(seed);
  if (id === reflectedBlastSceneId) {
    const { grid, pulse, output, bounds, look } = reflectedBlast();
    const scene = sceneRecipe(
      id,
      seed,
      [grid, pulse],
      null,
      viewQuantities(output, {
        ...defaultScalarPolicy(),
        bounds,
        rangeMode: 'manual',
        autoThreshold: false,
        threshold: 0.02,
      }),
      [],
      look,
    );
    return { ...scene, workspace: { ...scene.workspace, playback: { playing: true, speed: 0.2 } } };
  }
  const left = mediumGroup('left-gas', 'Left gas', [strip('left-strip', 'Left gas', 0, 0.5, 0, 1)]),
    object: FieldObjectDefinition = {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Gas grid',
      appearance: 'glass-tube',
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('gas-dynamics'),
        size: 400,
        extent: { width: 1, height: 0.2 },
        edges: 'reflect',
        params: { ...defaultGridDefinition('gas-dynamics').params, density: 0.125, pressure: 0.001 },
        inputs: {
          density: { object: left.id, mapping: { level: 0, value: 1 } },
          pressure: { object: left.id, mapping: { level: 0, value: 0.01 } },
        },
      },
    },
    scene = sceneRecipe(
      id,
      seed,
      [object, left],
      null,
      viewQuantities(
        { object: object.id, output: 'value' },
        { ...defaultScalarPolicy(), bounds: { min: 0, max: 1 } },
      ),
      [],
      patchLook(recommendedFieldLook(id), {
        scale: {
          quantity: { object: object.id, kind: 'scalar', output: 'named', name: 'schlieren' },
          palette: 'viridis',
          colorRange: 'fixed',
          fixedBounds: { min: 0.001, max: 0.3 },
          mapping: 'log',
          reversed: true,
        },
      }),
    );
  return {
    ...scene,
    document: {
      ...scene.document,
      callouts: [
        {
          id: 'expansion',
          text: 'Expansion fan',
          anchor: { kind: 'sod-front', grid: object.id, front: 'expansion' },
        },
        { id: 'contact', text: 'Contact', anchor: { kind: 'sod-front', grid: object.id, front: 'contact' } },
        { id: 'shock', text: 'Shock', anchor: { kind: 'sod-front', grid: object.id, front: 'shock' } },
      ],
    },
    workspace: {
      ...scene.workspace,
      probes: {
        ...scene.workspace.probes,
        line: {
          view: 0,
          start: [0.05, 0.5],
          end: [0.95, 0.5],
          quantity: { object: object.id, output: 'value' },
        },
      },
    },
  };
}

/**
 * A spin scene: the Ising or XY grid and the sources its temperature and field roles bind, as siblings under an
 * scene root. A plane wave on a frame much wider than the grid is uniform in space and sweeps with scene
 * time (period 2π s), 0.5 + 0.5 sin(6x′ − t) with x′ = (x − frame x) / size, so `phase` places the start on that cycle.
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
    ising ? patchLook(recommendedFieldLook(id), { scale: { palette: 'classic' } }) : phaseLook([0, 1], false),
  );
}

/** A plane wave over the whole grid, gain · (w + offset) with w = 0.5 + 0.5 sin(phase − t), as a medium group. */
const sweepGroup = (groupId: string, name: string, phase: number, gain: number, offset: number) =>
  group(
    groupId,
    name,
    [
      {
        ...scalarObjectDefaults(`${groupId}-wave`),
        name: 'Plane wave',
        frame: { x: 0.5 - (phase * 40) / 6, y: 0.5, size: 40, rotation: 0 },
        motion: { mode: 'still' },
        kind: 'field',
        gain: 1,
        offset: 0,
        producer: { kind: 'influence', formula: 'wave', softness: 1 },
      },
    ],
    { kind: 'scalar', method: 'sum', units: 'dimensionless', gain, offset },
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
      name: 'Primary',
      x: 0.5 - (r * m2) / total,
      y: 0.5,
      vx: 0,
      vy: (speed * m2) / total,
      mass: m1,
      core: 0.03,
      color: '#ffd54f',
    },
    {
      id: 'companion',
      name: 'Companion',
      x: 0.5 + (r * m1) / total,
      y: 0.5,
      vx: 0,
      vy: (-speed * m1) / total,
      mass: m2,
      core: 0.025,
      color: '#ff8a65',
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
  options: Readonly<{ motionSettings?: Partial<MotionSettings>; look?: LookPatch }> = {},
): FieldScene {
  const system: FieldGroupDefinition = {
    ...group(
      `${id}-system`,
      name,
      bodies.map((body) => ({
        ...gravityBodyField(body),
        ...(id === 'gravity-solar-system' && {
          appearance: body.id === 'sun' ? 'gravity-star' : 'gravity-planet',
        }),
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
            { id: 'earth-core', text: 'Earth · contact core', anchor: { kind: 'object', object: 'earth' } },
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
          { id: planet.name.toLowerCase(), ...planet },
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
          { id: 'sun', name: 'Sun', x: 0.5, y: 0.5, vx: 0, vy: 0, mass: sun, core: 0.03, color: star },
          ...planets,
        ]),
        0.5,
        { birth: { kind: 'orbit', sense: 1 }, count: 600, lifetime: 10, tail: 60, opacity: 0.35 },
      );
    }
    case 'gravity-binary-stars': {
      return gravityRecipe(id, seed, 'Binary stars', binaryStarBodies(), 0.6, {
        count: 500,
        lifetime: 10,
        tail: 80,
        opacity: 0.35,
      });
    }
    case 'gravity-two-galaxies':
      // A slightly hyperbolic, offset pass: two mass-one cores draw their own ring stars in, then pull a bridge and
      // tails through one another. Each core starts at about the parabolic speed for the initial separation.
      return gravityRecipe(
        id,
        seed,
        'Two galaxies',
        [
          {
            id: 'galaxy-a',
            name: 'Galaxy A core',
            x: 0.22,
            y: 0.42,
            vx: 0.19,
            vy: 0,
            mass: 1,
            core: 0.02,
            color: star,
          },
          {
            id: 'galaxy-b',
            name: 'Galaxy B core',
            x: 0.78,
            y: 0.58,
            vx: -0.19,
            vy: 0,
            mass: 1,
            core: 0.02,
            color: '#64b5f6',
          },
        ],
        2.5,
        {
          follow: 'fall',
          birth: { kind: 'orbit', sense: 1 },
          start: 'sources',
          sourceRing: { inner: 0.08, outer: 0.15 },
          count: 500,
          lifetime: 25,
          tail: 120,
          opacity: 0.35,
        },
      );
    case 'gravity-tidal-breakup': {
      const clump = [
          ['north', 0.35, 0.67],
          ['north-east', 0.367, 0.68],
          ['south-east', 0.367, 0.7],
          ['south', 0.35, 0.71],
          ['south-west', 0.333, 0.7],
          ['north-west', 0.333, 0.68],
        ] as const,
        bodies: Body[] = [
          {
            id: 'star',
            name: 'Star',
            x: 0.72,
            y: 0.58,
            vx: 0,
            vy: 0,
            mass: 0.75,
            core: 0.025,
            color: star,
            still: true,
          },
          ...clump.map(([name, x, y]) => ({
            id: `clump-${name}`,
            name: String(name).replace('-', ' '),
            x,
            y,
            vx: 0.4,
            vy: 0,
            mass: 0.004,
            core: 0.006,
            color: '#ffb35c',
          })),
        ];
      const scene = gravityRecipe(
        id,
        seed,
        'Tidal breakup',
        bodies,
        0.6,
        { count: 600, lifetime: 8, tail: 100, opacity: 0.35 },
        {
          motionSettings: { collision: 'bounce', restitution: 0.5, damping: 0.1 },
          look: {
            scale: { palette: 'inferno', colorRange: 'fixed', fixedBounds: { min: -0.6, max: 0 } },
            layers: { field: { relief: { strength: 0.45 } } },
          },
        },
      );
      return scene;
    }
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
    case 'gravity-slingshot': {
      // A planet coasting right and a massless probe climbing past just behind it: the planet's pull swings the probe
      // round and drags it along, so it leaves at three times its speed. A lap of 5 s replays the pass before the
      // probe reaches the wall; slower and lighter would take the same paths, slower still.
      const scene = gravityRecipe(
        id,
        seed,
        'Slingshot',
        [
          {
            id: 'planet',
            name: 'Planet',
            x: 0.2,
            y: 0.5,
            vx: 0.075,
            vy: 0,
            mass: 0.25,
            core: 0.03,
            color: '#e4ad7c',
          },
          {
            id: 'probe',
            name: 'Probe',
            x: 0.45,
            y: 0.95,
            vx: -0.025,
            vy: -0.075,
            mass: 0,
            core: 0.008,
            color: '#83dce8',
            motion: withMotionRelease({ mode: 'inherit' }, 'slingshot'),
          },
        ],
        0.6,
        { count: 300, lifetime: 10, tail: 80, opacity: 0.3 },
      );
      return { ...scene, workspace: withLoop(withZoom(scene.workspace, 0.58), 5) };
    }
    case 'gravity-lagrange': {
      // A planet of 1/50 of the Sun, above the 25 a Trojan needs to stay, with Trojans 60° ahead of it and behind on
      // its orbit and two more a little off those points that swing round them. Every body turns with the planet
      // about the centre of mass, so the points start in equilibrium.
      const sun = 1,
        planet = 0.02,
        a = 0.3,
        turn = Math.sqrt((gravityConstant * (sun + planet)) / a ** 3),
        cx = 0.5 + (a * planet) / (sun + planet);
      const corotating = (body: Omit<Body, 'x' | 'y' | 'vx' | 'vy'>, angle: number, radius = a): Body => {
        const x = 0.5 + radius * Math.cos(angle),
          y = 0.5 + radius * Math.sin(angle);
        // Counter-clockwise on screen (y down): velocity turn · (y - cy, -(x - cx)).
        return { ...body, x, y, vx: turn * (y - 0.5), vy: -turn * (x - cx) };
      };
      const trojan = (body: string, name: string, angle: number) =>
        corotating({ id: body, name, mass: 0, core: 0.006, color: '#83d990' }, angle);
      return gravityRecipe(
        id,
        seed,
        'Sun, planet and Trojans',
        [
          corotating({ id: 'sun', name: 'Sun', mass: sun, core: 0.03, color: star }, 0, 0),
          corotating({ id: 'planet', name: 'Planet', mass: planet, core: 0.012, color: '#64b5f6' }, 0),
          // Ahead is toward negative angles: the orbit turns counter-clockwise on screen with y down.
          trojan('leading', 'Leading Trojan', -Math.PI / 3),
          trojan('trailing', 'Trailing Trojan', Math.PI / 3),
          trojan('leading-swing', 'Swinging leading Trojan', -Math.PI / 3 - 0.3),
          trojan('trailing-swing', 'Swinging trailing Trojan', Math.PI / 3 + 0.3),
        ],
        0.5,
        { birth: { kind: 'orbit', sense: 1 }, count: 600, lifetime: 10, tail: 60, opacity: 0.3 },
      );
    }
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
          },
        ],
        1,
        { birth: { kind: 'orbit', sense: 1 }, count: 800, lifetime: 10, tail: 60, opacity: 0.35 },
      );
  }
}
/** The Sandbox star's mass: five new sources' worth, so a throw of a few tenths of a world unit a second orbits. */
const sandboxStarMass = 5;

export function createSpinScene(id: SpinSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'spin-curie': {
      // T = 3.4 - 2.4 w with w from 0 (hot) to 1 (cold) and back: it crosses the Curie point twice a period, starting
      // hot (phase -π/2).
      const cooling = sweepGroup('cooling', 'Cooling', -Math.PI / 2, 1, 0);
      return spinScene(id, seed, 'ising', 'Ising grid', { temperature: 3.4, sweeps: 120 }, [
        { role: 'temperature', object: cooling, mapping: { scale: -2.4 } },
      ]);
    }
    case 'spin-hysteresis': {
      // h = 0.6 (2 w - 1) swings between ±0.6 at T = 1.9, below the Curie point at 2.269: nucleation is quick enough for
      // the magnet to follow, late.
      const sweep = sweepGroup('sweep', 'Field sweep', 0, 2, -0.5);
      return spinScene(id, seed, 'ising', 'Ising grid', { temperature: 1.9, sweeps: 120 }, [
        { role: 'field', object: sweep, mapping: { scale: 0.6 } },
      ]);
    }
    case 'spin-kt': {
      // A temperature ramp from 0.3 at x = 0.5 to 1.5 at the right edge, the depth inside a strip times 2.4, crosses
      // the transition at 0.89 about x = 0.87.
      const hot = mediumGroup('ramp', 'Temperature ramp', [strip('ramp-strip', 'Ramp', 0.5, 1.5, -0.3, 1.3)]);
      return spinScene(id, seed, 'xy', 'XY grid', { temperature: 0.3, sweeps: 120 }, [
        { role: 'temperature', object: hot, mapping: { scale: 2.4 } },
      ]);
    }
  }
}

/**
 * A Poisson scene (fx-tcgex): the grid and its conductor and ground groups as siblings under the scene root,
 * the view on the potential in `bounds` with its equipotentials drawn.
 */
function poissonScene(
  id: 'grid-poisson-capacitor' | PoissonExampleSceneId,
  seed: number,
  name: string,
  grid: Partial<GridDefinition>,
  media: readonly GridMedium[],
  bounds: Readonly<{ min: number; max: number }>,
  vectorOutput?: 'field' | 'flux',
): FieldScene {
  validateSeed(seed);
  const object: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name,
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition('poisson'),
      size: 256,
      ...grid,
      inputs: Object.fromEntries(
        media.map(({ role, medium, mapping }) => [role, { object: medium.id, mapping }]),
      ),
    },
  };
  const look = vectorOutput
    ? patchLook(flowLook(false), {
        layers: {
          contours: {
            quantity: { from: 'subject-object', output: 'value' },
            threshold: { hidden: true },
            levels: { count: 14, colored: false },
          },
        },
      })
    : recommendedFieldLook(id);
  return sceneRecipe(
    id,
    seed,
    [object, ...media.map(({ medium }) => medium)],
    null,
    viewQuantities(
      vectorOutput
        ? { object: object.id, kind: 'vector', output: 'named', name: vectorOutput }
        : { object: object.id, output: 'value' },
      { ...defaultScalarPolicy(), bounds: { ...bounds } },
    ),
    [],
    patchLook(look, {
      scale: { palette: 'berlin' },
      layers: { contours: { threshold: { hidden: true }, levels: { count: 14, colored: false } } },
    }),
  );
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
        { edges: 'reflect' },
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
      return poissonScene(
        id,
        seed,
        metadata.name,
        { edges: 'reflect' },
        media,
        definition.bounds,
        definition.view,
      );
    }
  }
}

/** A growth scene: the grid with its seed and ground as siblings under the scene root (`growth-scenes.ts`). */
export function createGrowthScene(id: GrowthSceneId, seed = 17): FieldScene {
  validateSeed(seed);
  const { grid, inputs, output, look, camera } = growthScene(id);
  const object: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name: 'Growth grid',
    appearance: 'growth-scene',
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
    [object, inputs.conductor.source, inputs.ground.source],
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

/**
 * Lattice Boltzmann scenes: the grid and its obstacles as siblings under the scene root, the view on the
 * velocity as a Flow ribbons follow. The grids are 1 wide and 0.5 high at 384 nodes per unit, lattice speed u: each
 * runs inflow · 384 / u lattice steps a second (the cylinder 3000, the wing 2667, the cars 1280), and the viscosity sets
 * the Reynolds number Re = speed · length / viscosity. Obstacles are solid inside at level 0.
 */
function lbmScene(
  id: LbmSceneId,
  seed: number,
  inflow: number,
  latticeSpeed: number,
  reynolds: number,
  length: number,
  obstacles: readonly FieldObjectDefinition[],
  options: Readonly<{
    smoke?: readonly [readonly [number, number], readonly [number, number]];
    pressure?: boolean;
    /** View A draws the wind Look: speed colours, pressure levels and ribbons (docs/layered-view.md, stage 3). */
    wind?: boolean;
  }> = {},
): FieldScene {
  validateSeed(seed);
  const solid = mediumGroup('obstacles', 'Obstacles', obstacles),
    object: FieldObjectDefinition = {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Lattice Boltzmann grid',
      ...(id === 'grid-lbm-car' && { appearance: 'wind-tunnel' as const }),
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('lbm'),
        size: 384,
        extent: { width: 1, height: 0.5 },
        reynoldsLength: length,
        params: {
          ...defaultGridDefinition('lbm').params,
          latticeSpeed,
          inflow,
          viscosity: (inflow * length) / reynolds,
        },
        inputs: { obstacles: { object: solid.id, mapping: { level: 0 } } },
      },
    };
  const pressure: FieldRef = { object: object.id, kind: 'scalar', output: 'named', name: 'pressure' },
    speed = { from: 'view', derive: [{ op: 'magnitude' }] } as const;
  const base = recommendedFieldLook(id),
    // Smoke: ribbons born on a line, each carried at the local speed in one colour.
    look = patchLook(
      options.wind ? windLook(speed, pressure) : flowLook(false),
      options.smoke
        ? {
            layers: {
              field: { quantity: speed, draw: 'palette' },
              ribbons: {
                follow: 'true',
                start: 'line',
                line: options.smoke,
                lifetime: 4,
                tail: 60,
                count: 220,
                opacity: 0.4,
                coloring: 'single',
                color: '#ffffff',
              },
            },
            scale: {
              quantity: speed,
              palette: 'viridis',
              colorRange: 'fixed',
              fixedBounds: { min: 0, max: 0.65 },
            },
          }
        : {},
    ),
    scene = sceneRecipe(
      id,
      seed,
      [object, solid],
      null,
      viewQuantities({ object: object.id, output: 'velocity', meaning: 'velocity' }),
      [],
      look,
    );
  // The scalar views take the same colour map without ribbons. Pressure marks where the flow stops, the stagnation at a
  // nose and the suction over a roof; the vorticity where the flow turns, which the ribbons of view A do not show.
  const scalar = (output: FieldRef<ScalarSelection>) => ({
    ...viewQuantities(output, defaultScalarPolicy()),
    lookId: 'custom' as const,
    look: base,
  });
  return withCarriedViews(
    scene,
    [],
    [
      ...(options.pressure ? [scalar(pressure as FieldRef<ScalarSelection>)] : []),
      scalar({ object: object.id, output: 'value' }),
    ],
  );
}

export function createLbmScene(id: LbmSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'grid-lbm-wind-tunnel': {
      // A cambered wing 0.2 long (77 cells of chord) at Re 1000 on its chord, tilted 10 degrees nose up.
      return lbmScene(id, seed, 0.625, wingLatticeSpeed, 1000, 0.2, [wing()], { wind: true });
    }
    case 'grid-lbm-karman':
      // A cylinder 0.07 across (27 cells) at Re 100 and a lattice speed of 0.06, which sheds at a Strouhal number near
      // 0.18, a period of about 0.8 s.
      return lbmScene(id, seed, 0.46875, 0.06, 100, 0.07, [
        shape(
          'cylinder',
          'Cylinder',
          { x: 0.25, y: 0.5 + 0.5 / 384, size: 0.035, rotation: 0 },
          { kind: 'shape', shape: 'circle' },
        ),
      ]);
    case 'grid-lbm-car': {
      // Two hatchbacks 0.24 long in a row, the second drafting in the wake of the first: Re 400 on the length, as the
      // old car. Corners are capsule ends because a sharp corner blows the grid up at the lattice speed this runs at.
      const leader = hatchback('leader', 'Leader', 0.1, true),
        follower = hatchback('follower', 'Follower', 0.48, false);
      return lbmScene(id, seed, 0.3, carLatticeSpeed, 400, 0.24, [leader, follower], {
        // The smoke starts on a line across the leader's nose, a little upstream of it.
        smoke: [
          [0.06, 0.62],
          [0.06, 0.74],
        ],
        pressure: true,
      });
    }
  }
}

/**
 * The lattice speed of the wing scene: 75% of 0.12, the first value at which it halted in Chromium and Firefox tilted
 * 30 degrees, the steepest tilt probed (at its own 10 degrees 0.19; fx-gt8cp).
 */
const wingLatticeSpeed = 0.09;

/** The wing's tilt in radians; positive lifts the nose on the screen. */
const wingTilt = Math.PI / 18;

/** A piece of the wing at (x, y) from the group's middle. */
const wingPiece = (
  id: string,
  name: string,
  x: number,
  y: number,
  size: number,
  rotation: number,
  producer: ShapeProducer,
) => shape(`wing-${id}`, name, { x: 0.5 + x, y: 0.5 + y, size, rotation }, producer);

/**
 * A wing 0.2 long shaped like a NACA 4412 (about half a cell off from 20% of the chord on; fx-gt8cp): a round nose and a body, the
 * intersection of the upper surface, a circle tangent to the nose that meets the flat lower surface at the trailing
 * edge, and a box whose bottom edge is that lower surface, from the nose's bottom to past the trailing edge. The body's
 * blend rounds the trailing edge to about a cell; the wing's union blend joins the nose. The pieces sit about the
 * group's middle with the quarter chord there, so the group's frame is the pivot and its rotation the tilt.
 */
function wing() {
  const body = group(
    'wing-body',
    'Body',
    [
      wingPiece('upper', 'Upper surface', 0.0339, 0.3715, 0.3901, 0, { kind: 'shape', shape: 'circle' }),
      wingPiece('lower', 'Lower surface', 0.0601, -0.0126, 0.015, -0.0256, {
        kind: 'shape',
        shape: 'box',
        aspect: 6.83,
      }),
    ],
    {
      kind: 'scalar',
      method: 'intersection',
      units: 'world',
      gain: 1,
      offset: 0,
      blend: { width: 0.002, profile: 'circular' },
    },
  );
  return {
    ...mediumGroup(
      'wing',
      'Wing',
      [wingPiece('nose', 'Nose', -0.042, -0.003, 0.008, 0, { kind: 'shape', shape: 'circle' }), body],
      { width: 0.003, profile: 'circular' },
    ),
    frame: { x: 0.3, y: 0.5, size: 1, rotation: wingTilt },
  };
}

/** The lattice speed of the car scene: 75% of 0.12, the first value at which it halted in Chromium and Firefox (fx-60sfj). */
const carLatticeSpeed = 0.09;

/**
 * A hatchback `x0` from the tunnel's inflow edge, its nose first: a rounded body, a cabin, a steep rounded tail and two
 * wheels sunk into the body on the floor at y 0.75, 0.24 long and 0.125 high. The leader also carries a spoiler on the
 * tail: a capsule on a strut whose rotation is the tilt (a trailing edge up presses the tail down).
 */
function hatchback(id: string, name: string, x0: number, spoiler: boolean) {
  const capsule = (
    part: string,
    label: string,
    x: number,
    y: number,
    halfLength: number,
    halfHeight: number,
    rotation = 0,
  ) =>
    shape(
      `${id}-${part}`,
      label,
      { x: x0 + x, y, size: halfHeight, rotation },
      { kind: 'shape', shape: 'capsule', aspect: halfLength / halfHeight },
    );
  const car = mediumGroup(
    `${id}-car`,
    name,
    [
      capsule('body', 'Body', 0.12, 0.71, 0.12, 0.03),
      { ...capsule('cabin', 'Cabin', 0.125, 0.655, 0.085, 0.03), appearance: 'hatchback-cabin' },
      capsule('tail', 'Tail', 0.215, 0.675, 0.025, 0.05),
      ...[0.05, 0.19].map((x, k) =>
        shape(
          `${id}-wheel-${k}`,
          `Wheel ${k + 1}`,
          { x: x0 + x, y: 0.725, size: 0.025, rotation: 0 },
          { kind: 'shape', shape: 'circle' },
        ),
      ),
      ...(spoiler
        ? [
            capsule('strut', 'Spoiler strut', 0.205, 0.612, 0.01, 0.03),
            capsule('spoiler', 'Spoiler', 0.215, 0.585, 0.05, 0.012, carSpoilerTilt),
          ]
        : []),
    ],
    carBlend,
  );
  return { ...car, appearance: 'hatchback' as const };
}

/** The width and profile of the smooth union that rounds each car's joints. */
const carBlend: Blend = { width: 0.01, profile: 'circular' };

/** The spoiler's rotation in radians; negative lifts the trailing (right) end on the screen. */
const carSpoilerTilt = -0.3;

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
    frame: { x: 0.5, y: 0.5, size: 0.12, rotation: 0 },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 0.06,
    offset: 0,
    producer: { kind: 'influence', formula: 'blob', softness: 0.12 },
  };
  const surface = group('surface', 'Surface', [bump], {
    kind: 'scalar',
    method: 'sum',
    units: 'dimensionless',
    gain: 1,
    offset: 0,
  });
  return recipe(
    id,
    seed,
    surface,
    viewQuantities(
      { object: surface.id, output: 'value' },
      { ...defaultScalarPolicy(), bounds: { min: 0, max: 0.06 } },
    ),
    [],
    patchLook(recommendedFieldLook(id), {
      scale: { palette: 'viridis' },
      layers: { caustics: { depth: 0.48, strength: 0.15 } },
    }),
  );
}

/**
 * Elastic scenes: the grid and the region its three roles bind as siblings under the scene root. Most grids are
 * 1 wide and 0.6 high at 320 nodes per unit (the extent's top edge is the free surface, at y = 0.2); the rock runs P at 0.6
 * and S at 0.6/√3 (Poisson's ratio 0.25) world units a second. A region holds its three values inside it (level 0).
 */
function elasticScene(
  id: ElasticSceneId,
  seed: number,
  name: string,
  params: Record<string, number>,
  region: Readonly<{
    shapes: readonly FieldObjectDefinition[];
    pSpeed: number;
    sSpeed: number;
    density: number;
  }>,
  view: Readonly<{ output: ScalarSelection; bounds: number; point?: readonly [number, number] }>,
  layout?: Readonly<{
    extent: Readonly<{ width: number; height: number }>;
    centerY: number;
    zoom: number;
    size: number;
  }>,
): FieldScene {
  validateSeed(seed);
  const medium = mediumGroup('region', name, region.shapes),
    object: FieldObjectDefinition = {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Elastic grid',
      ...(id === 'grid-elastic-earthquake' && { appearance: 'layered-ground' as const }),
      ...(id === 'grid-elastic-earth' && { appearance: 'elastic-cross-section' as const }),
      ...(layout ? { frame: { ...identityFrame, y: layout.centerY } } : {}),
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('elastic'),
        size: layout?.size ?? 320,
        extent: layout?.extent ?? { width: 1, height: 0.6 },
        params: { ...defaultGridDefinition('elastic').params, ...params },
        inputs: {
          pSpeed: { object: medium.id, mapping: { level: 0, value: region.pSpeed } },
          sSpeed: { object: medium.id, mapping: { level: 0, value: region.sSpeed } },
          density: { object: medium.id, mapping: { level: 0, value: region.density } },
        },
      },
    },
    scene = sceneRecipe(
      id,
      seed,
      [object, medium],
      null,
      viewQuantities(
        { object: object.id, ...view.output },
        { ...defaultScalarPolicy(), bounds: { min: -view.bounds, max: view.bounds } },
      ),
      [],
      // Fixed at the authored bounds: a fitted range follows the surface strip and leaves the bulk P wave near-black.
      patchLook(recommendedFieldLook(id), {
        scale: { colorRange: 'fixed', fixedBounds: { min: -view.bounds, max: view.bounds } },
      }),
    );
  const workspace = layout
    ? { ...scene.workspace, camera: { x: 0.5, y: layout.centerY, zoom: layout.zoom } }
    : scene.workspace;
  return view.point
    ? {
        ...scene,
        workspace: {
          ...workspace,
          probes: {
            ...workspace.probes,
            point: { view: 0, position: [...view.point] },
            recording: true,
          },
        },
      }
    : { ...scene, workspace };
}

export function createElasticScene(id: ElasticSceneId, seed = 17): FieldScene {
  const curl = { kind: 'scalar', output: 'named', name: 'curl' } as const;
  switch (id) {
    case 'grid-elastic-earthquake':
      // A fault slip 0.05 under the surface at the left, just below a soft layer 0.04 thick over the rock; divergence shows P and the
      // surface probe keeps the P, S and surface-wave trace, while curl reveals the interior S wave.
      const scene = elasticScene(
        id,
        seed,
        'Soft layer',
        { sourceKind: 1, sourceX: 1 / 3, sourceY: 0.03125, dropWidth: 0.015 },
        {
          shapes: [strip('layer', 'Soft layer', -0.9, 1.9, 0.1, 0.24)],
          pSpeed: 0.36,
          sSpeed: 0.2078,
          density: 0.7,
        },
        {
          output: { output: 'value' },
          bounds: 1,
          point: [0.85, 0.2016],
        },
        { extent: { width: 2.4, height: 1.6 }, centerY: 1, zoom: 0.36, size: 192 },
      );
      return withCarriedViews(
        scene,
        [],
        [
          {
            ...viewQuantities(
              { object: `${id}-grid`, ...curl },
              { ...defaultScalarPolicy(), bounds: { min: -1, max: 1 } },
            ),
            lookId: 'recommended',
          },
        ],
      );
    case 'grid-elastic-earth':
      // A quake at the left surface; the liquid outer core (no S speed, slower P, denser) casts a shadow in the curl.
      return elasticScene(
        id,
        seed,
        'Outer core',
        { sourceKind: 1, sourceX: 0.08, sourceY: 0.05, dropWidth: 0.015 },
        {
          shapes: [
            shape(
              'core',
              'Outer core',
              { x: 0.55, y: 0.5, size: 0.17, rotation: 0 },
              { kind: 'shape', shape: 'circle' },
            ),
          ],
          pSpeed: 0.45,
          sSpeed: 0,
          density: 1.5,
        },
        { output: curl, bounds: 4 },
      );
    case 'grid-elastic-conversion':
      // A P wave from an explosion meets a stiffer half-space: the curl shows only the S waves it converts to.
      return elasticScene(
        id,
        seed,
        'Stiff layer',
        { sourceKind: 0, sourceX: 0.2, sourceY: 0.3, dropWidth: 0.015 },
        {
          shapes: [strip('stiff', 'Stiff layer', -0.2, 1.2, 0.5, 1)],
          pSpeed: 0.9,
          sSpeed: 0.52,
          density: 1.4,
        },
        { output: curl, bounds: 2.5 },
      );
  }
}

export function createFieldScene(id: FieldSceneId, seed = 17): FieldScene {
  switch (id) {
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

    case 'caustics-pool':
    case 'caustics-lens':
      return createCausticsScene(id, seed);
    case 'grid-lbm-wind-tunnel':
    case 'grid-lbm-karman':
    case 'grid-lbm-car':
      return createLbmScene(id, seed);
    case 'grid-elastic-earthquake':
    case 'grid-elastic-earth':
    case 'grid-elastic-conversion':
      return createElasticScene(id, seed);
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
    case 'grid-gas-dynamics-sod':
    case reflectedBlastSceneId:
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
    case 'grid-heat-sink-fins':
    case 'grid-heat-copper-pan':
    case 'grid-heat-double-glazing':
    case 'grid-heat-thermal-cloak':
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
    case 'grid-fibre-gentle':
    case 'grid-fibre-tight':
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
    case 'grid-talbot-carpet':
    case 'grid-diffraction-grating':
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
      return createSignedOrbitalScene(seed);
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
    const view = scene.workspace.viewState.views[0],
      bounds = (subjectPolicy(view) ?? defaultScalarPolicy()).bounds;
    return reference(view.look, { ...bounds }, scene.document.root.children);
  }
  const scene = createScene(id, seed);
  const roots = retainedRootId === undefined ? [] : [convertSceneDefinition(scene).root];
  return reference(scene.look, { ...scene.bounds }, roots);
}
