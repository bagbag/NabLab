import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import type { LocoHands } from './loco-crew';
import { scalarObjectDefaults } from './scalar-document';
import type { GridRole, ScenePlay } from './scene-play';
import type { Steady } from './steady-sound';
import { steamFrame } from './steam-view';
import { tone, type Tone } from './tone-sound';

/**
 * What the chip publishes of the locomotive (`Machine` in fields/steam-gas.wgsl), one number each in this order. The
 * picture reads the block on the chip, the instruments read it back.
 */
export const steamNames = [
  // The engine and its way: radians (0 with the near piston furthest from the wheels), radians a second, m/s, m, rise a
  // metre, m above the valley; near piston and valve in cells of its cylinder.
  'angle',
  'turning',
  'speed',
  'place',
  'slope',
  'height',
  'piston',
  'valve',
  // What the hands hold, the crew's or one's own: 0 to 1, the lever -1 to 1; `gear` is where the valve's lever is on its way.
  'throttle',
  'lever',
  'brake',
  'sand',
  'drains',
  'damper',
  'blower',
  'injector',
  'whistle',
  'gear',
  // Boiler and fire: bar, part of the glass, °C, 0 or 1, °C, kg alight and just thrown on, kW into the water.
  'bar',
  'level',
  'crown',
  'plug',
  'fire',
  'bed',
  'fresh',
  'warms',
  // kg a second: air through the fire, coal burnt, steam up the chimney, water with it, out of the safety valve and the
  // cocks, water in.
  'draught',
  'burns',
  'puff',
  'wet',
  'safety',
  'cocks',
  'feeds',
  // °C, bar, °C; mm: the valve from its middle, and what it leaves open; parts of the stroke where steam was last shut off.
  'boiler_celsius',
  'chest_bar',
  'chest_celsius',
  'travel',
  'opens_left',
  'opens_right',
  'cut_left',
  'cut_right',
  // kN at the rail, what the pistons push with there and what it can bear, the part in use, m/s and % of slip, kW on the
  // pistons and at the rail.
  'pull',
  'push',
  'limit',
  'grip',
  'slip',
  'slip_part',
  'indicated',
  'rail_power',
  // kg an hour of coal, of steam for the cylinders, of all water that leaves; kg of steam a kWh; parts of the coal's heat.
  'coal_use',
  'steam_use',
  'water_use',
  'steam_rate',
  'efficiency',
  'rail_efficiency',
  // Since the start: s, m, kg; and s, kg of coal and kg of water as they were when the front first reached the top.
  'time',
  'gone',
  'burnt',
  'thrown',
  'steam',
  'boiled',
  'fed',
  'top_time',
  'top_burnt',
  'top_boiled',
  // bar on both sides of the near piston, and where the ring of puffs was written last.
  'left',
  'right',
  'head',
  // Only for the next step: kg of water, bar in the exhaust pipe, N of the jet, kg carried over, the crew's mind, the puff
  // under way.
  'water',
  'pipe',
  'blast',
  'carried',
  'eased',
  'feeding',
  'shovels',
  'mark',
  'puffed',
  'soaked',
] as const;
export type SteamName = (typeof steamNames)[number];
export type SteamReading = Readonly<Record<SteamName, number>>;
/** The numbers, and bar on both sides of the near piston at each mark of a turn (`indicatorMarks`), 0 where there is none yet. */
export type SteamState = Readonly<{ reading: SteamReading; indicator: Float32Array }>;
export const steamReading = (machine: ArrayLike<number>) =>
  Object.fromEntries(steamNames.map((name, k) => [name, machine[k]])) as SteamReading;

/** Everything that is done by hand on the engine, in the order of the chip's `mine`; `turns` where it is on or off. */
export const steamHands = [
  { key: 'throttle', own: 'ownThrottle', label: 'Steam', from: 0, turns: false },
  { key: 'lever', own: 'ownLever', label: 'Valve lever', from: -1, turns: false },
  { key: 'brake', own: 'ownBrake', label: 'Brake', from: 0, turns: false },
  { key: 'sand', own: 'ownSand', label: 'Sand', from: 0, turns: true },
  { key: 'drains', own: 'ownDrains', label: 'Cylinder cocks', from: 0, turns: true },
  { key: 'damper', own: 'ownDamper', label: 'Air to the fire', from: 0, turns: false },
  { key: 'blower', own: 'ownBlower', label: 'Blower', from: 0, turns: true },
  { key: 'injector', own: 'ownInjector', label: 'Water in', from: 0, turns: true },
  { key: 'whistle', own: 'ownWhistle', label: 'Whistle', from: 0, turns: true },
] as const satisfies readonly {
  key: keyof LocoHands;
  own: string;
  label: string;
  from: number;
  turns: boolean;
}[];
/** Whether the player throws the coal. */
export const ownCoal = 'ownCoal';
const owns = [...steamHands.map(({ own }) => own), ownCoal];
/** One bit for each of `steamHands` that is the player's, and then the coal. */
export const steamMine = (params: Readonly<Record<string, number>>) =>
  owns.reduce((sum, own, k) => sum + (params[own] ? 1 << k : 0), 0);
/** Settings that leave these to the player and the rest to the crew. */
const leaves = (mine: readonly string[]): Readonly<Record<GridRole, number>> =>
  Object.fromEntries(owns.map((own) => [`@grid.params.${own}`, +mine.includes(own)]));

/** What matters now, in one line; the first that holds. */
export function steamAdvice(reading: SteamReading) {
  const { plug, level, slip, bar, bed, fresh, top_time, top_burnt, top_boiled } = reading;
  if (plug) {
    return 'The firebox ran dry and its lead plug melted. Press Replay.';
  }
  if (level < 0.12) {
    return 'Water low: open Water in.';
  }
  if (Math.abs(slip) > 0.9) {
    return 'The wheels slip: less steam, or sand.';
  }
  if (bed + fresh < 14) {
    return 'The fire is thin: throw coal on.';
  }
  if (bar < 7) {
    return 'Pressure low: more fire, less steam.';
  }
  if (top_time > 0) {
    return `Top reached after ${top_time.toFixed(0)} s with ${top_burnt.toFixed(1)} kg of coal and ${top_boiled.toFixed(0)} kg of water.`;
  }
  return undefined;
}

/** What a driver does; the crew fires, and sands as the wheels slip. */
const yours = ['ownThrottle', 'ownLever', 'ownBrake'];
export const steamSceneCatalogue = [
  {
    id: 'steam-train',
    name: 'Steam locomotive',
    group: 'Machines',
    description:
      'A tank engine of 1907, cut open, takes three carriages over a hill. Fire, boiler, steam, valve gear, wheels and rails are calculated while you drive. The boiler holds far less water than a real one, so the hill can empty it.',
    tryThis: 'Set off. How little coal and water takes the train over the hill?',
    play: {
      events: [
        { buttons: [{ label: 'Set off', event: 'go' }] },
        {
          buttons: [{ label: 'Throw coal on', event: 'coal' }],
          when: { role: '@grid.params.ownCoal', value: 1 },
        },
      ],
      choices: [
        {
          label: 'Who does it',
          role: '@grid.params.crew',
          options: [
            {
              label: 'Auto',
              value: 0,
              sets: leaves([]),
              tryThis: 'Set off: it drives and fires itself. Take over one control after the other.',
            },
            {
              label: 'You drive',
              value: 1,
              sets: leaves(yours),
              tryThis: 'Set off, then find the most steam that the rails can bear.',
            },
            {
              label: 'All by hand',
              value: 2,
              sets: leaves(owns),
              tryThis: 'Half the steam, coal every 20 seconds, and water before the glass is empty.',
            },
          ],
        },
      ],
      sliders: [
        {
          label: 'Steam',
          role: '@grid.params.throttle',
          range: [0, 1],
          ends: ['shut', 'open'],
          when: { role: '@grid.params.ownThrottle', value: 1 },
        },
        {
          label: 'Valve lever',
          role: '@grid.params.lever',
          range: [-1, 1],
          ends: ['back', 'forward'],
          when: { role: '@grid.params.ownLever', value: 1 },
        },
        {
          label: 'Brake',
          role: '@grid.params.brake',
          range: [0, 1],
          ends: ['off', 'full'],
          when: { role: '@grid.params.ownBrake', value: 1 },
        },
      ],
      switches: [{ label: 'All controls', role: '@grid.params.board' }],
    } satisfies ScenePlay,
  },
] as const;
export type SteamSceneId = (typeof steamSceneCatalogue)[number]['id'];

/** What leaves the chimney hisses, louder with each puff. */
/** Hz that the whistle's chambers sing at under 13 bar. */
const whistleBells = [440, 554, 659] as const;
export const steamSounds = ({ puff, safety, whistle, bar }: SteamReading): readonly (Steady | Tone)[] => {
  const level = Math.min(0.5, 0.25 * Math.max(0, puff - 0.1) + 0.15 * safety);
  const blows = whistle * Math.min(1, Math.max(0, bar - 1.013) / 12);
  return [
    { of: { kind: 'steady', bed: 'roar' }, level, side: 0 },
    { of: { kind: 'steady', bed: 'foam' }, level: 0.35 * level + 0.12 * blows, side: 0 },
    // A bell with three chambers: they sing together, a little higher the harder the steam blows.
    ...whistleBells.map((hertz) => tone(`whistle ${hertz}`, hertz * (0.94 + 0.06 * blows), 0.7 * blows)),
  ];
};

export function steamSceneParts(id: SteamSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  const definition = defaultGridDefinition('steam');
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Locomotive',
      appearance: 'steam-train',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...definition,
        // It opens with the driver's controls in one's own hands, half the steam and a push for most of each stroke.
        params: {
          ...definition.params,
          crew: 1,
          throttle: 0.5,
          lever: 0.7,
          ...Object.fromEntries(yours.map((own) => [own, 1])),
        },
        size: steamFrame.wide,
        extent: { width: 1, height: steamFrame.high / steamFrame.wide },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
