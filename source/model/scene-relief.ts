import type { MainWorkspace } from './field-workspace';
import type { SceneRelief } from './view-tilt';

const potential: SceneRelief = { scale: 0.22, limit: 0.13, light: 0.5, lines: 0.05 };
const sea: SceneRelief = { scale: 3.5, limit: 0.1, light: 0.25 };
const wave: SceneRelief = { scale: 0.04, limit: 0.08, light: 0.6 };
const packet: SceneRelief = { scale: 0.1, limit: 0.15, light: 0.5 };
/** The scenes whose picture is a height in truth, or gains by being one: their Tilt button lays it on a surface. */
const sceneReliefs: Readonly<Record<string, SceneRelief | undefined>> = {
  'water-beach': sea,
  'water-island': sea,
  'water-rotating-tank': { scale: 3.5, limit: 0.1, light: 0.4 },
  'ripple-interference': wave,
  waves: wave,
  'crossing-waves': wave,
  'standing-waves': wave,
  'wave-chladni': wave,
  'wave-two-slits': wave,
  'wave-grating': wave,
  'wave-doppler': wave,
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
  'quantum-double-slit': packet,
  'quantum-scars': packet,
};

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
