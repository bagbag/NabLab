import {
  bulkOf,
  groundAt,
  laySnow,
  packedOf,
  shearShare,
  snowGravity,
  snowGridOf,
  snowPatience,
  snowStill,
  snowTile,
  snowView,
  standBrake,
  standSlow,
  type SnowSetup,
} from '../model/snowslide';

/** The hut, six spruces and the wall, which is there only where it was asked for. */
export const avalancheStands = 8;
/** Points beside those of the slab, which a hand lets fall as new snow. */
export const newSnow = 12_000;
/** How many of the points show as lumps where the snow is broken. */
export const snowLumps = 2600;
/** Words of a point, of a stand and of the parameters in fields/avalanche.wgsl. */
export const pointWords = 16,
  standWords = 8,
  snowWords = 56;
/** The powder's air: metres a cell, twice as wide where snow stirs it, and as many cells as cover the picture. */
export const powderCell = 0.25,
  powderCells = [snowView.width / powderCell, Math.ceil(snowView.height / powderCell / 4) * 4] as const,
  powderSums = 7;
/** How far the ground goes on behind the cut, metres. */
const behind = 9;
export const reliefSize = [1440, 64] as const;

export const avalancheConstantsWgsl = [
  `const GRAVITY = ${snowGravity};`,
  `const STILL = ${snowStill};`,
  `const STANDING = ${standBrake.tree};`,
  `const FALLEN = ${standBrake.fallen};`,
  `const RUIN = ${standBrake.ruin};`,
  `const SLOW = ${standSlow};`,
  `const STANDS = ${avalancheStands};`,
  `const WALL = ${avalancheStands - 1}u;`,
  `const NEW_SNOW = ${newSnow}u;`,
  `const LUMPS = ${snowLumps}u;`,
  // Snow is where it fills this much of a place.
  'const ISO = 0.45;',
  `const DEEP = ${behind}.0;`,
  `const DUST_CELL = ${powderCell};`,
  'const DUST_LEFT = 0.0;',
  `const STIR_CELL = ${2 * powderCell};`,
  `const STIRRED = ${powderSums}u;`,
  // The powder, set by eye: from how fast on snow comes off, in m/s, and how much; how hard its bursts are thrown up, and how
  // far ahead of the snow. Real slides raise a cloud at some three times this speed.
  'const LIFTS = 2.5;',
  'const LIFT = 25.0;',
  'const THROW = 3.4;',
  'const AHEAD = 1.5;',
].join('\n');
/** fields/city-dust.wgsl over the mountain: no fires, and powder that weighs less than dust and is gone sooner. */
export const powderConstantsWgsl = [
  `const DUST_CELL = ${powderCell};`,
  'const DUST_LEFT = 0.0;',
  `const STIR_CELL = ${2 * powderCell};`,
  `const STIRRED = ${powderSums};`,
  'const DUST_WEIGHT = 0.15;',
  'const DUST_THINS = 0.1;',
  'const CHARGES = 1u;',
  'const AIR_GROUND = 0.0;',
].join('\n');

export type AvalancheHand = Readonly<{
  /** Metres. */
  x: number;
  y: number;
  /** How hard a boulder is pressed down, m/s², or 0. */
  press?: number;
  /** From and to along the slope. */
  saw?: readonly [number, number];
  /** The first new point and how many fall in this frame, and the middle along the slope. */
  fall?: readonly [first: number, count: number, along: number];
}>;
/** How far a boulder reaches, and new snow to both sides, in metres. */
export const boulder = 1.3,
  snowfallHalf = 5;

export function packSnow(
  setup: SnowSetup,
  count: number,
  now: Readonly<{ damping: number; time: number; passed: number; hand?: AvalancheHand | undefined }>,
): Float32Array<ArrayBuffer> {
  const { nx, ny, h, dt, volume } = snowGridOf(setup),
    { hand } = now,
    words = new Float32Array(snowWords),
    whole = new Uint32Array(words.buffer),
    a = (setup.slope.angle * Math.PI) / 180;
  words.set([dt, h, volume, 1 - now.damping * dt]);
  whole.set([nx, ny, nx / snowTile, ny / snowTile, count, Math.ceil(snowPatience / dt)], 4);
  words.set([setup.bedFriction, now.time], 10);
  setup.snows.forEach((s, k) => {
    const bulk = bulkOf(s);
    words.set([bulk, bulk * shearShare, s.cohesion, s.friction], 12 + 4 * k);
    words.set([s.hardening, packedOf(s), s.density * volume, s.brittle], 24 + 4 * k);
  });
  words.set([hand?.x ?? 0, hand?.y ?? 0, boulder, hand?.press ?? 0], 36);
  words.set([...(hand?.saw ?? [0, 0]), hand?.saw ? 1 : 0, setup.snows[1].collapse], 40);
  words.set([hand?.fall?.[2] ?? 0, snowfallHalf, hand?.fall?.[0] ?? 0, hand?.fall?.[1] ?? 0], 44);
  words.set([Math.sin(a), Math.cos(a), groundAt(setup, setup.width).height, setup.width], 48);
  words.set([now.passed, setup.slab.old + setup.slab.weak + setup.slab.thick + 2.5], 52);
  return words;
}

/** The laid snow, how much of it is the weak layer, and behind it what waits to fall. */
export function packPoints(
  setup: SnowSetup,
): Readonly<{ laid: number; weak: number; words: Float32Array<ArrayBuffer> }> {
  const { count, x, y, kind, strain, along, out } = laySnow(setup),
    words = new Float32Array(pointWords * (count + newSnow)),
    whole = new Uint32Array(words.buffer),
    packed = setup.snows.map(packedOf);
  for (let i = 0; i < count; i++) {
    const n = pointWords * i,
      k = kind[i]!;
    words.set([x[i]!, y[i]!], n);
    words.set([...strain.slice(3 * i, 3 * i + 3), packed[k]!, along[i]!, out[i]!], n + 8);
    whole[n + 14] = k;
  }
  for (let i = count; i < count + newSnow; i++) {
    // Fresh snow holds together a little.
    words[pointWords * i + 11] = 0.25 * packed[0]!;
    whole[pointWords * i + 15] = 2;
  }
  return { laid: count, weak: kind.filter((k) => k === 1).length, words };
}

export function packStands(setup: SnowSetup): Float32Array<ArrayBuffer> {
  const words = new Float32Array(standWords * avalancheStands);
  for (let k = 0; k < avalancheStands; k++) {
    const s = setup.stands[k];
    words.set(
      s ? [s.x, s.half, Number(s.kind === 'tree'), s.bears, 0, -1] : [-99, 0, 0, 1e9, 0, -1],
      standWords * k,
    );
  }
  return words;
}
