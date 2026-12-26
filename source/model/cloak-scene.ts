import { defaultGridDefinition } from './grid-field';
import {
  box,
  centre,
  cover,
  disc,
  everywhere,
  object,
  sum,
  thermalLook,
  type HeatScene,
} from './heat-shapes';
import type { ScenePlay } from './scene-play';

export const cloakSceneCatalogue = {
  id: 'grid-heat-thermal-cloak',
  name: 'Thermal cloak',
  group: 'Reaction-diffusion grid',
  fixed: ['plate-edges'],
  whole: ['cloaked'],
  description:
    'Heat flows through a metal plate from its hot edge to its cold one, past two boxes that let no heat in. The lines join places of equal temperature. They bend round the bare box; the ring of better metal round the other one makes up for it, so outside the ring nothing shows that a box is there.',
  tryThis: 'Drag the cloaked box: the lines outside its ring stay straight.',
  play: {
    sliders: [{ label: 'Hot edge', role: 'strength', of: 'hot-edge', range: [20, 100], unit: '°C' }],
    switches: [{ label: 'Cloak', of: 'cloak-ring' }],
  } satisfies ScenePlay,
} as const;

/** An odd number to the world unit puts the nodes half a cell from the middle, so edges on whole cells fall between them. */
const size = 161;
/** In world units from the middle of the grid; temperatures are in °C. */
export const cloakLayout = {
  width: 240 / size,
  height: 120 / size,
  /** How thick the held edges are. */
  edge: 8 / size,
  /** The boxes, and the ring round the cloaked one. */
  box: 0.11,
  ring: 0.18,
  bare: { x: -0.36, y: 0 },
  cloaked: { x: 0.36, y: 0 },
} as const;
const plate = 0.4;
/**
 * The ring that hides an insulator of radius b out to radius c, in a plate of conductivity k:
 * k (c² + b²) / (c² − b²) (Han et al., Physical Review Letters 112, 054302, 2014).
 */
const ring =
  (plate * (cloakLayout.ring ** 2 + cloakLayout.box ** 2)) / (cloakLayout.ring ** 2 - cloakLayout.box ** 2);

export function cloakScene(): HeatScene {
  const { width, height, edge, box: radius, ring: reach, bare, cloaked } = cloakLayout;
  const at = ({ x, y }: { x: number; y: number }) => [centre + x, centre + y] as const;
  // One minus the conductivity: the plate everywhere, then what the ring and the boxes change about it.
  const metal = sum('plate', 'Plate', [
    everywhere('plate-metal', 'Plate', 1 - plate),
    cover('bare', 'Bare box', [disc('bare-box', 'Bare box', ...at(bare), radius)]),
    sum('cloaked', 'Cloaked box', [
      cover('cloak-ring', 'Cloak', [disc('cloak-ring-disc', 'Cloak', ...at(cloaked), reach)], plate - ring),
      cover('cloaked-box', 'Box', [disc('cloaked-box-disc', 'Box', ...at(cloaked), radius)]),
    ]),
  ]);
  const [w, h] = [width / 2 + 0.01, height / 2 + 0.01];
  const inner = height / 2 - edge;
  // The edges are held, the lower one at 0 °C. Far below the level, what lies between floats.
  const edges = sum('plate-edges', 'Edges of the plate', [
    cover('hot-edge', 'Hot edge', [box('hot-edge-strip', 'Hot edge', [-w, -h, w, -inner])], 80),
    cover('between-edges', 'Plate between', [box('between-strip', 'Between', [-w, -inner, w, inner])], -1000),
  ]);
  const start = everywhere('starting-plate', 'Starting plate');
  const defaults = defaultGridDefinition('heat');
  const bounds = { min: 0, max: 100 };
  const look = thermalLook(bounds);
  return {
    media: [metal, edges, start],
    grid: {
      ...object('grid-heat-thermal-cloak-grid', 'Plate', centre, centre, 1),
      kind: 'grid',
      appearance: 'cloak-plate',
      grid: {
        ...defaults,
        size,
        extent: { width, height },
        params: { ...defaults.params, diffusivity: 0.035 },
        inputs: {
          conductivity: { object: metal.id, mapping: { gain: -1, min: 0, max: 1 } },
          held: { object: edges.id, mapping: { level: -500, scale: 1 } },
          initial: { object: start.id, mapping: { scale: 20 } },
        },
      },
    },
    look: {
      ...look,
      layers: [
        ...look.layers,
        { kind: 'contours', threshold: { color: '#ffffff' }, levels: { count: 14, colored: false } },
      ],
    },
    camera: { x: 0.4, y: 0.52, zoom: 0.76 },
    bounds,
  };
}
