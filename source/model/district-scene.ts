import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition, GridFieldObject } from './field-document';
import { gasShape, gasUnion } from './gas-parts';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';

/** The first charge's way to each gauge: down the narrow street, across the square and behind the town hall. */
const gaugeWay = 0.4;
/** How far a gauge's head stands over the roofs before it in the tilted view. */
export const gaugeHigh = 0.07;
/** The gauge at which one listens: it stands in the open, in sight of the first charge. */
export const districtListener = 'gauge-square';
/** World units to metres: the narrow street is 3.3 m wide. */
export const districtMetres = 55;
/**
 * What the highest pressure before a wall does to it, over the air's own: panes and tiles break, roofs and walls fall in
 * part, the house is lost. Rounded from W.P.M. Mercx, J. Weerheijm and Th.L.A. Verhagen, Some considerations on the damage
 * criteria and safety distances for industrial explosions, IChemE Symposium Series 124 (1991), tables 1 and 2.
 */
export const districtSteps = [
  { from: 0.05, name: 'Panes broken', colour: '#ffdf6b' },
  { from: 0.15, name: 'Roofs and walls damaged', colour: '#ff9a3d' },
  { from: 0.35, name: 'House collapsed', colour: '#ff4a4f' },
] as const;

export const districtSceneId = 'grid-gas-district';

/** The houses from above, each from its left and upper to its right and lower side in the world. */
export const districtHouses = {
  // Two terraces with a narrow street between them, which opens on the square.
  'terrace-north': { name: 'Northern terrace', x: [-0.7, 0.41], y: [0.31, 0.47] },
  'terrace-south': { name: 'Southern terrace', x: [-0.7, 0.41], y: [0.53, 0.69] },
  'town-hall': { name: 'Town hall', x: [0.47, 0.74], y: [0.2, 0.34] },
  'row-north': { name: 'Row in the north', x: [-0.7, 0.36], y: [0.01, 0.19] },
  'row-north-east': { name: 'Row in the north-east', x: [0.86, 1.7], y: [-0.05, 0.11] },
  'row-east': { name: 'Row in the east', x: [1.24, 1.42], y: [0.21, 0.66] },
  'row-south-west': { name: 'Row in the south-west', x: [-0.7, 0.4], y: [0.8, 0.97] },
  'house-south': { name: 'House in the south', x: [0.52, 0.88], y: [0.86, 1.02] },
  'row-south-east': { name: 'Row in the south-east', x: [1.02, 1.7], y: [0.79, 0.96] },
} as const;
/** Where the first charge goes off: in the mouth of the narrow street. */
export const districtCharge = { x: 0.48, y: 0.5 };

/** A district from above: the air between its houses, which reach up without end as far as the air knows. */
export function districtScene(): Readonly<{
  grid: GridFieldObject;
  houses: FieldGroupDefinition;
  gauges: readonly FieldObjectDefinition[];
  look: Look;
}> {
  const defaults = defaultGridDefinition('gas-dynamics'),
    middle = { x: 0.5, y: 0.5 },
    houses = gasUnion(
      'houses',
      'Houses',
      middle,
      Object.entries(districtHouses).map(([id, { name, x, y }]) => {
        const [wide, deep] = [(x[1] - x[0]) / 2, (y[1] - y[0]) / 2];
        return gasShape(
          id,
          name,
          { x: x[0] + wide, y: y[0] + deep, size: deep },
          { kind: 'shape', shape: 'box', aspect: wide / deep },
        );
      }),
    );
  return {
    houses,
    gauges: (
      [
        ['gauge-street', 'Street', -gaugeWay, 0],
        ['gauge-square', 'Square', gaugeWay, 0],
        ['gauge-hall', 'Behind the hall', 0.08, -Math.sqrt(gaugeWay ** 2 - 0.08 ** 2)],
      ] as const
    ).map(([id, name, x, y]) =>
      gasShape(
        id,
        name,
        { x: districtCharge.x + x, y: districtCharge.y + y, size: 0.014 },
        { kind: 'shape', shape: 'circle' },
        { appearance: 'pressure-gauge' },
      ),
    ),
    look: { layers: [], frame: { objects: 'skins' } },
    grid: {
      ...scalarObjectDefaults(`${districtSceneId}-grid`),
      name: 'Air',
      appearance: 'district',
      frame: { ...middle, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaults,
        size: 560,
        extent: { width: 2.1, height: 1.24 },
        timeStep: 0.8,
        edges: 'open',
        params: {
          ...defaults.params,
          density: 1,
          pressure: 0.056,
          burstPressure: 20 * 0.056,
          burstDensity: 2,
          burstRadius: 0.0125,
          cooling: 1.3,
          humidity: 0,
          keeps: 1,
          burstX: districtCharge.x - middle.x,
          burstY: districtCharge.y - middle.y,
        },
        inputs: { walls: { object: houses.id, mapping: { level: 0 } } },
      },
    },
  };
}
