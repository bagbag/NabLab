import type { Look } from '../looks';
import type { Plate, PlateMaterial, SourceKind } from './cloud-chamber-particles';
import { chamberCells, chamberSize } from './cloud-chamber-vapour';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

/** By the grid's `source`. The last three are the puzzle's. */
export const chamberSources: readonly Readonly<{ name: string; kind: SourceKind }>[] = [
  { name: 'Americium', kind: 'alpha' },
  { name: 'Strontium', kind: 'beta' },
  { name: 'Caesium', kind: 'gamma' },
  { name: 'Unknown A', kind: 'gamma' },
  { name: 'Unknown B', kind: 'alpha' },
  { name: 'Unknown C', kind: 'beta' },
];
/** Rays a second that leave the slit. Set: an alpha source any stronger uses up the vapour around it. */
export const chamberRates: Readonly<Record<SourceKind, number>> = { alpha: 1.5, beta: 12, gamma: 5000 };
/** The source's height over the floor, in the middle of the layer where trails form. */
export const sourceHeight = 1.6;
/** Muons a second through each cm², at sea level. */
export const skyRate = 1 / 60;

/** By the grid's `plate`. */
const chamberPlates: readonly (Readonly<{ material: PlateMaterial; thickness: number }> | undefined)[] = [
  undefined,
  { material: 'paper', thickness: 0.01 },
  { material: 'aluminium', thickness: 0.5 },
  { material: 'lead', thickness: 2 },
];
type Place = Readonly<{ x: number; y: number }>;
/** The plate beside a source, on the side with more room. */
export function plateBeside(source: Place, plate: number): Plate | undefined {
  const made = chamberPlates[plate];
  return (
    made && {
      ...made,
      x: source.x + (source.x < chamberSize[0] / 2 ? 1 : -1) * (1.6 + made.thickness / 2),
      y: source.y,
      length: 6,
      angle: 0,
    }
  );
}

/** Tesla. */
export const researchField = 1.5;
/** The hard photon: its energy in MeV, and the lead it hits, there while the strong magnet is on. Set. */
export const photonEnergy = 25;
/** After a hard photon time runs at this share of its speed for so many seconds, or its trails would be on the floor within one. Set. */
export const photonSlow = { share: 0.2, seconds: 3.6 } as const;
const paceEase = 0.15;
/** The share of its speed the chamber's time runs at next, `left` seconds before the slow motion ends: it eases in and out. */
export const chamberPace = (pace: number, left: number, seconds: number) =>
  pace + ((left > 0 ? photonSlow.share : 1) - pace) * (1 - Math.exp(-seconds / paceEase));
export const photonTarget: Plate = { material: 'lead', x: 6, y: 5.6, length: 2.4, thickness: 0.5, angle: 0 };

export const cloudChamberSceneCatalogue = [
  {
    id: 'cloud-chamber',
    name: 'Cloud chamber',
    group: 'Nuclei',
    description:
      "Droplets, drawn large, show where particles flew. The research magnet matches a hospital scanner's.",
    tryThis: 'Click into the chamber to put a source in. Which rays does paper stop?',
    play: {
      choices: [
        {
          label: 'Source',
          role: '@grid.params.source',
          options: [
            { label: 'Alpha', value: 0 },
            {
              label: 'Beta',
              value: 1,
              tryThis: 'Paper does not stop these. Find what does, then try a magnet.',
            },
            {
              label: 'Gamma',
              value: 2,
              tryThis: 'Gamma rays show only where they knock out an electron. Put aluminium in their way.',
            },
            ...(['A', 'B', 'C'] as const).map((label, k) => ({
              label: `Unknown ${label}`,
              value: 3 + k,
              sets: { '@grid.params.sky': 0 },
              tryThis: 'A, B and C are alpha, beta and gamma, but which is which? The plates tell.',
            })),
          ],
        },
        {
          label: 'Plate',
          role: '@grid.params.plate',
          list: 'tight',
          options: [
            { label: 'None', value: 0 },
            { label: 'Paper', value: 1 },
            { label: 'Aluminium', value: 2 },
            { label: 'Lead 20 mm', value: 3 },
          ],
        },
        {
          label: 'Magnet',
          role: '@grid.params.field',
          list: 'tight',
          options: [
            { label: 'Off', value: 0 },
            { label: 'School 0.1 T', value: 0.1, sets: { '@grid.params.sky': 0 } },
            { label: 'Research 1.5 T', value: researchField, sets: { '@grid.params.sky': 0 } },
          ],
        },
      ],
      sliders: [],
      switches: [
        {
          label: 'Particles from the sky',
          role: '@grid.params.sky',
          when: { role: '@grid.params.field', value: 0 },
        },
      ],
      events: [
        {
          when: { role: '@grid.params.field', value: researchField },
          buttons: [{ label: 'Hard photon on lead', event: 'photon' }],
        },
      ],
      again: 'Empty chamber',
    } satisfies ScenePlay,
  },
] as const;
export type CloudChamberSceneId = (typeof cloudChamberSceneCatalogue)[number]['id'];

/** The chamber, and the Look that leaves the picture to it. */
export function cloudChamberSceneParts(
  id: CloudChamberSceneId,
): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Cloud chamber',
      appearance: 'cloud-chamber',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('cloud-chamber'),
        // The sky is let in from the start: trails show before anything is done.
        params: { ...defaultGridDefinition('cloud-chamber').params, sky: 1 },
        size: chamberCells[0],
        extent: { width: 1, height: chamberSize[1] / chamberSize[0] },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
