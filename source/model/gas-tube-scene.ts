import type { Look } from '../looks';
import type { FieldObjectDefinition, GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { exactRiemann } from './riemann';
import { scalarObjectDefaults } from './scalar-document';

export const tubeSceneId = 'grid-gas-dynamics-sod';

/** The parts of the picture in the world, whose tube is 1 long about (0.5, 0.5): the tube's half height, the gauges and the screen. */
export const tubeLayout = {
  half: 0.062,
  /** Where the gauges sit along the tube, and how high above its middle. */
  gauges: [0.1, 0.36, 0.64, 0.9],
  gaugeUp: 0.165,
  screen: { x: 0.5, y: 0.785, halfWidth: 0.5, halfHeight: 0.13 },
  top: 0.27,
  bottom: 0.95,
} as const;

/**
 * Sod's problem in a tube 1 long: the gas on the left of the diaphragm is eight times as dense and has ten times the
 * pressure of the gas on the right (the ambient state). Both pressures are a hundredth of Sod's, which slows every wave
 * tenfold: t seconds after the burst the tube shows Sod's solution at t / 10.
 */
export function tubeScene(): Readonly<{ grid: GridFieldObject; left: FieldObjectDefinition; look: Look }> {
  const defaults = defaultGridDefinition('gas-dynamics'),
    left: FieldObjectDefinition = {
      ...scalarObjectDefaults('left-gas'),
      name: 'Left gas',
      frame: { x: 0.2, y: 0.5, size: 0.3, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'field',
      gain: 1,
      offset: 0,
      producer: { kind: 'shape', shape: 'box', aspect: 1 },
    };
  return {
    left,
    grid: {
      ...scalarObjectDefaults(`${tubeSceneId}-grid`),
      name: 'Gas grid',
      appearance: 'glass-tube',
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaults,
        size: 800,
        extent: { width: 1, height: 2 * tubeLayout.half },
        edges: 'reflect',
        params: { ...defaults.params, density: 0.125, pressure: 0.001, hold: 0.7 },
        inputs: {
          density: { object: left.id, mapping: { level: 0, value: 1 } },
          pressure: { object: left.id, mapping: { level: 0, value: 0.01 } },
        },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}

/** The exact solution of the tube as it stands; its diaphragm is in the middle. Undefined without a higher pressure on the left. */
export function tubeSolution({ grid: { params, inputs, extent } }: GridFieldObject) {
  const pressure = inputs.pressure?.mapping.value ?? params.pressure,
    density = inputs.density?.mapping.value ?? params.density;
  if (pressure <= params.pressure) {
    return undefined;
  }
  const exact = exactRiemann([density, 0, 0, pressure], [params.density, 0, 0, params.pressure]),
    { head, shock } = exact.speeds;
  return {
    ...exact,
    left: { density, pressure },
    right: { density: params.density, pressure: params.pressure },
    /** Scene seconds from the burst until a wave comes back from an end of the tube, which the solution does not know. */
    ends: extent.width / 2 / Math.max(-head, shock),
  };
}
