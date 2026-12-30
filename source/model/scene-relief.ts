import type { MainWorkspace } from './field-workspace';
import { openingCloudTilt, openingTilt, tiltPitchLimit, type SceneRelief, type ViewTilt } from './view-tilt';

const potential: SceneRelief = { around: '#0f1724', scale: 0.22, limit: 0.13, light: 0.5, lines: 0.05 };
const sea: SceneRelief = { around: '#123641', scale: 3.5, limit: 0.1, light: 0.25 };
const wave: SceneRelief = { around: '#13262f', scale: 0.04, limit: 0.08, light: 0.6, rest: 0 };
const darkWave: SceneRelief = { ...wave, around: '#171a24' };
const packet: SceneRelief = { around: '#141b2b', scale: 0.1, limit: 0.15, light: 0.5 };
/** The scenes whose picture is a height in truth, or gains by being one: their Tilt button lays it on a surface. */
const sceneReliefs: Readonly<Record<string, SceneRelief | undefined>> = {
  'water-beach': sea,
  'water-island': sea,
  'water-rotating-tank': { around: '#111827', scale: 3.5, limit: 0.1, light: 0.4 },
  'ripple-interference': { ...darkWave, rest: 1.5 },
  waves: { ...darkWave, rest: 1 },
  'crossing-waves': { ...darkWave, rest: 1 },
  'standing-waves': { ...wave, rest: 1 },
  'wave-chladni': darkWave,
  'wave-two-slits': wave,
  'wave-grating': wave,
  'wave-doppler': darkWave,
  'wave-pulses': wave,
  'wave-beam-steering': wave,
  'gravity-solar-system': potential,
  'gravity-binary-stars': potential,
  'gravity-two-galaxies': potential,
  'gravity-figure-eight': potential,
  'gravity-slingshot': potential,
  'gravity-lagrange': potential,
  'gravity-sandbox': potential,
  'gravity-tidal-breakup': potential,
  'gravity-rutherford': potential,
  'falling-wells': potential,
  // The town's own heights, in world units (district_heights in fields/field-district.wgsl).
  'grid-gas-district': { around: '#1b1a26', scale: 1, limit: 0.4, light: 0.12, own: true },
  'quantum-double-slit': packet,
  'quantum-scars': packet,
};

/** The orbital scenes, whose Tilt button shows the electron cloud in the round, and how far it reaches in world units. */
const sceneClouds: Readonly<Record<string, number | undefined>> = {
  'orbital-beat': 0.42,
  'orbital-superposition': 1.45,
  'orbital-signed': 0.56,
  'orbital-4d': 0.68,
  'orbital-4s': 0.7,
  'orbital-bonding': 0.62,
  'orbital-antibonding': 0.62,
};

/** The scenes that stand in the round by themselves, as they open. */
const sceneRounds: Readonly<Record<string, ViewTilt | undefined>> = {
  'building-fall': { turn: 0.55, pitch: 1.05, height: 1, round: 0.105 },
  // From the plain, as steep as it goes.
  tornado: { turn: 0, pitch: tiltPitchLimit, height: 1, round: 0 },
  // From a little before it; without Tilt from the side, where the section reads as a drawing does.
  'steam-train': { turn: 0.44, pitch: 0.85 * tiltPitchLimit, height: 1, round: 0 },
  'petrol-engine': { turn: -0.24, pitch: 0.9 * tiltPitchLimit, height: 1, round: 0 },
  'reactor-rods': { turn: -0.3, pitch: 0.8 * tiltPitchLimit, height: 1, round: 0 },
};

/** How the open scene lies once tilted: in the round, a cloud, a relief, or nothing where it has no tilted view. */
export function sceneTilt({ viewState }: Pick<MainWorkspace, 'viewState'>): ViewTilt | undefined {
  const { provenance } = viewState,
    round = provenance.kind === 'preset' ? sceneRounds[provenance.id] : undefined,
    reach = provenance.kind === 'preset' ? sceneClouds[provenance.id] : undefined,
    { share, ...view } = openingCloudTilt;
  return round ?? (reach ? { ...view, cloud: { reach, share } } : sceneRelief({ viewState }) && openingTilt);
}
/** Tools that work on the flat picture alone: their handles and brush lie flat on the window, and nothing is read inside a cloud. */
export const needsFlat = ({ camera: { tilt } }: Pick<MainWorkspace, 'camera'>, tool: MainWorkspace['tool']) =>
  !!tilt && (tilt.cloud ? tool !== 'pan' : tool === 'edit' || tool === 'paint');

/** The surface the open scene can be tilted into. */
export function sceneRelief({ viewState: { provenance } }: Pick<MainWorkspace, 'viewState'>) {
  return provenance.kind === 'preset' ? sceneReliefs[provenance.id] : undefined;
}
/** The surface a tilted workspace shows, at the height its slider sets. */
export function tiltedRelief(workspace: MainWorkspace): SceneRelief | undefined {
  const { tilt } = workspace.camera,
    relief = tilt && sceneRelief(workspace);
  return (
    relief && {
      ...relief,
      scale: relief.scale * tilt.height,
      limit: relief.limit * Math.max(1, tilt.height),
    }
  );
}
