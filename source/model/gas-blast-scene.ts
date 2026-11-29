import type { Look } from '../looks';
import type { GridFieldObject, ScalarFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';

export const reflectedBlastSceneId = 'grid-gas-blast-wave';

export function reflectedBlast() {
  const defaults = defaultGridDefinition('gas-dynamics');
  const size = 320;
  const extent = { width: 1, height: 0.65 };
  const pressure = 0.01;
  const pulsePressure = 10;
  const radius = 0.024;
  const height = 0.115;
  const center = { x: 0.24, y: 0.5 + extent.height / 2 - height };
  const pulse: ScalarFieldObject = {
    ...scalarObjectDefaults('blast-pressure-disc'),
    name: 'Initial pressure disc',
    frame: { ...center, size: radius, rotation: 0 },
    motion: { mode: 'still' },
    kind: 'field',
    producer: { kind: 'shape', shape: 'circle' },
    gain: 1,
    offset: 0,
  };
  const grid: GridFieldObject = {
    ...scalarObjectDefaults(`${reflectedBlastSceneId}-grid`),
    name: 'Reflecting chamber',
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaults,
      size,
      extent,
      timeStep: 0.8,
      edges: 'reflect',
      params: { ...defaults.params, density: 1, pressure },
      inputs: { pressure: { object: pulse.id, mapping: { level: 0, value: pulsePressure } } },
    },
  };
  const output = { object: grid.id, kind: 'scalar', output: 'named', name: 'schlieren' } as const;
  const bounds = { min: 0.001, max: 0.6 };
  const look: Look = {
    layers: [{ kind: 'field', draw: 'palette' }],
    scales: [
      {
        quantity: { from: 'view' },
        palette: 'gray',
        colorRange: 'fixed',
        fixedBounds: bounds,
        mapping: 'log',
        reversed: true,
      },
    ],
    frame: { legend: true, readout: true },
  };
  return { grid, pulse, output, bounds, look };
}
