import { describe, expect, it } from 'vite-plus/test';

import { desktopPresetFamilies } from '../model/desktop-preset-catalogue';
import { defaultGridDefinition } from '../model/grid-field';
import { drawnFloors, heapHeight, heapSlope, towerSettings } from '../model/tower-scene';
import {
  createTower,
  crushedStorey,
  eddyRhythm,
  groundWave,
  quakeSeconds,
  stepTower,
  steadyBend,
  storeyStrength,
  swayingMass,
  towerBend,
  towerBuild,
  towerStep,
  type TowerKind,
  type TowerSettings,
} from '../model/towers';

const { params } = defaultGridDefinition('towers'),
  usual = towerSettings(params),
  storm = { ...usual, locked: true },
  { period, storeys, height, width, breaks, yields } = towerBuild,
  { sqrt, PI, sin, abs, max, min } = Math;
type Shaking = Readonly<{ ground?: (t: number) => number; wind?: number; force?: (t: number) => number }>;
/** Runs a tower; its furthest bend and that of a storey, in the last `tail` seconds. */
function run(
  kind: TowerKind,
  settings: TowerSettings,
  { ground = () => 0, wind = 0, force }: Shaking,
  seconds: number,
  tail = seconds,
) {
  const tower = createTower(kind);
  tower.wake = wind ? 0.3 : 0;
  let bend = 0,
    drift = 0,
    before = ground(0);
  for (let n = 1; n * towerStep <= seconds; n++) {
    const t = n * towerStep,
      now = ground(t);
    stepTower(tower, settings, {
      ground: now,
      groundSpeed: (now - before) / towerStep,
      wind,
      ...(force && { force: force(t) }),
    });
    before = now;
    if (t > seconds - tail) {
      bend = max(bend, abs(towerBend(tower)));
      for (let i = 1; i <= storeys; i++) {
        drift = max(drift, abs(tower.x[i] - tower.x[i - 1]));
      }
    }
  }
  return { tower, bend, drift };
}
const swaying =
  (size: number, seconds: number, grows = 4) =>
  (t: number) =>
    min(1, t / grows) * size * sin((2 * PI * t) / seconds);

describe('towers', () => {
  it('sways by itself in its own rhythm', () => {
    const tower = createTower('plain');
    // Each floor as high up as aside: its slowest sway.
    tower.x.forEach((_, i) => (tower.x[i] = i <= storeys ? 0.01 * i : 0));
    const crossings: number[] = [];
    for (let n = 1, before = 1; n < 10 * period * 500; n++) {
      stepTower(tower, usual, { ground: 0, groundSpeed: 0, wind: 0 });
      const now = towerBend(tower);
      if (before < 0 && now >= 0) {
        crossings.push(n * towerStep);
      }
      before = now;
    }
    expect((crossings.at(-1)! - crossings[0]) / (crossings.length - 1)).toBeCloseTo(period, 2);
  });

  // Den Hartog, Mechanical Vibrations (1956), chapter 3: a mass ratio μ, the best tuning 1 / (1 + μ) and the best
  // damping √(3μ / 8(1 + μ)³) leave an undamped mass that is pushed in any rhythm at most √(1 + 2 / μ) of its bend at rest.
  // The tower's faster sways, which his two masses do not have, let it give a little more, the heavier the weight.
  it.each([
    [0.005, 1.03],
    [0.015, 1.06],
    [0.025, 1.09],
  ])('a tuned weight of %f of the tower calms it as Den Hartog says', (share, most) => {
    const ratio = (share * storeys * towerBuild.mass) / swayingMass,
      settings: TowerSettings = {
        ...usual,
        damping: 0,
        share,
        weight: period * (1 + ratio),
        weightDamping: sqrt((3 * ratio) / (8 * (1 + ratio) ** 3)),
      },
      still = steadyBend('plain', settings, 1000, { force: 1 });
    const worst = (of: TowerSettings) =>
      max(
        ...Array.from(
          { length: 600 },
          (_, k) => steadyBend('weight', of, period * (0.7 + 0.001 * k), { force: 1 }) / still,
        ),
      );
    // At rest a tower bends in its faster sways as well, which hardly answer here.
    const alone = 1 / (swayingMass * ((2 * PI) / period) ** 2) / still;
    expect(worst(settings) / alone / sqrt(1 + 2 / ratio)).toBeGreaterThan(0.98);
    expect(worst(settings) / alone / sqrt(1 + 2 / ratio)).toBeLessThan(most);
    for (const off of [0.7, 1.4]) {
      expect(worst({ ...settings, weight: off * settings.weight })).toBeGreaterThan(3 * worst(settings));
    }
  });

  it('moves in time as its curves say', () => {
    for (const [kind, seconds] of [
      ['plain', 1.5],
      ['plain', 2.6],
      ['weight', 2],
      ['weight', 2.4],
      ['bearings', 2],
      ['bearings', 5],
    ] as const) {
      const size = 0.01,
        { bend } = run(kind, usual, { ground: swaying(size, seconds, 20) }, 90, 2 * seconds);
      expect(bend / steadyBend(kind, usual, seconds, { ground: size }), `${kind} ${seconds} s`).toBeCloseTo(
        1,
        1,
      );
    }
  });

  it('bearings spare the storeys in fast shaking and strain them more in shaking as slow as their own', () => {
    const drift = (kind: TowerKind, seconds: number) =>
      run(kind, usual, { ground: swaying(0.02, seconds) }, 60, 12).drift;
    for (const seconds of [1.5, 2, 2.5]) {
      expect(drift('bearings', seconds) / drift('plain', seconds), `${seconds} s`).toBeLessThan(0.35);
    }
    expect(drift('bearings', usual.bearings) / drift('plain', usual.bearings)).toBeGreaterThan(1.5);
  });

  it('sways most in the wind whose eddies come in its own rhythm, on held bearings just as much, with the weight less', () => {
    const winds = Array.from({ length: 17 }, (_, k) => 25 + 1.5 * k),
      // Too slight a pull to bend anything for good.
      swayed = (kind: TowerKind) => winds.map((wind) => run(kind, storm, { wind }, 14).bend),
      plain = swayed('plain'),
      most = plain.indexOf(max(...plain));
    expect(eddyRhythm(winds[most])).toBeGreaterThan(0.88 * period);
    expect(eddyRhythm(winds[most])).toBeLessThan(1.08 * period);
    expect(plain[0]).toBeLessThan(0.2 * plain[most]);
    expect(plain.at(-1)!).toBeLessThan(0.6 * plain[most]);
    expect(run('bearings', storm, { wind: winds[most] }, 14).bend).toBeCloseTo(plain[most], 6);
    expect(run('weight', storm, { wind: winds[most] }, 40).bend).toBeLessThan(0.8 * plain[most]);
  });

  // What Forces shows. At rest under a steady push the whole of it passes through every storey to the ground.
  it('a steady push loads each storey by its share of what it bears, and passes through the bearings', () => {
    const push = 2e5,
      plain = run('plain', usual, { force: () => push }, 60, 1).tower;
    for (let i = 1; i <= storeys; i++) {
      // What leans on is carried by the frame as well.
      expect((plain.load[i] * storeyStrength(i)) / push, `storey ${i}`).toBeGreaterThan(0.98);
      expect((plain.load[i] * storeyStrength(i)) / push, `storey ${i}`).toBeLessThan(1.25);
    }
    expect([plain.bearingForce, plain.cablePull]).toEqual([0, 0]);
    expect(run('bearings', usual, { force: () => push }, 90, 1).tower.bearingForce / push).toBeCloseTo(1, 2);
  });
  it('the pull of the weight is what moves it', () => {
    const tower = createTower('weight'),
      mass = usual.share * storeys * towerBuild.mass;
    tower.x[storeys + 1] = 0.4;
    stepTower(tower, usual, { ground: 0, groundSpeed: 0, wind: 0 });
    expect(tower.cablePull).toBeGreaterThan(0);
    expect(tower.cablePull / ((mass * abs(tower.v[storeys + 1])) / towerStep)).toBeCloseTo(1, 6);
    // Against the top storey, on whose measure it is coloured: seen, and well short of its most.
    expect(tower.cablePull / storeyStrength(storeys)).toBeGreaterThan(0.1);
    expect(tower.cablePull / storeyStrength(storeys)).toBeLessThan(0.6);
  });
  it('a storey is fully loaded as it bends for good, stays so as it tears, and bears no colour once down', () => {
    const tower = createTower('plain'),
      bend = (share: number) => {
        tower.x.forEach((_, i) => (tower.x[i] = i ? share * height : 0));
        tower.v.fill(0);
        stepTower(tower, usual, { ground: 0, groundSpeed: 0, wind: 0 });
        return tower.load[1];
      };
    expect(tower.load[1]).toBe(0);
    expect(bend(0.5 * yields)).toBeCloseTo(0.5, 1);
    expect(bend(2 * yields)).toBe(1);
    expect(bend(0.8 * breaks)).toBe(1);
    expect(bend(1.1 * breaks)).toBe(0);
    expect(tower.fallen[1]).toBeGreaterThanOrEqual(0);
  });
  it('is offered as Forces in Show', () => {
    expect(desktopPresetFamilies.towers.views.map(({ id }) => id)).toContain('forces');
  });

  /** The scene's earthquake as the grid drives it. */
  const quake =
    (strength: number, rhythm = params.rhythm) =>
    (t: number) =>
      min(1, t / quakeSeconds.grows) *
      max(0, min(1, (quakeSeconds.ends - t) / (quakeSeconds.ends - quakeSeconds.fades))) *
      strength *
      rhythm *
      groundWave(t / rhythm, false);
  const down = (kind: TowerKind, settings: TowerSettings, strength = params.strength) => {
    const { tower } = run(kind, settings, { ground: quake(strength) }, 36);
    return {
      fell: tower.fallen.some((fallen) => fallen >= 0),
      bumps: tower.bumps,
      worst: max(...tower.worst),
    };
  };
  it('as it opens, the quake brings down the plain tower only; badly set, the others fall or hit the edge', () => {
    expect(down('plain', usual).fell).toBe(true);
    expect(down('bearings', usual)).toMatchObject({ fell: false, bumps: 0 });
    expect(down('bearings', usual).worst).toBeLessThan(0.5 * yields);
    expect(down('weight', usual)).toMatchObject({ fell: false });
    expect(down('weight', usual).worst).toBeLessThan(0.5 * breaks);
    expect(down('weight', { ...usual, weight: 1.2 }).fell).toBe(true);
    expect(down('bearings', { ...usual, bearings: 1 }).fell).toBe(true);
    expect(down('bearings', { ...usual, bearings: 8 }).bumps).toBeGreaterThan(0);
  });
  it('what gives way at the foot brings the whole tower down, a top floor alone does not', () => {
    const crushed = (storey: number) => {
      const tower = createTower('plain');
      tower.fallen[storey] = 0;
      for (let t = 0; t < 8; t += towerStep) {
        stepTower(tower, usual, { ground: 0, groundSpeed: 0, wind: 0 });
      }
      return tower.fallen.filter((down) => down >= 0).length;
    };
    expect([1, 5, storeys].map(crushed)).toEqual([storeys, storeys, 1]);
  });
  it('the rubble of a whole tower keeps its room and lies low and wide, and floors only come down meanwhile', () => {
    const high = heapHeight(storeys),
      foot = width + (2 * high) / heapSlope,
      room = storeys * (height - crushedStorey) * width * width;
    expect((high * (width * width + width * foot + foot * foot)) / 3 / room).toBeCloseTo(1, 3);
    expect(high).toBeLessThan(0.25 * foot);
    for (const storey of [1, 5]) {
      const tower = createTower('plain');
      tower.fallen[storey] = 0;
      let before = drawnFloors(tower);
      for (let t = 0; t < 8; t += towerStep) {
        stepTower(tower, usual, { ground: 0, groundSpeed: 0, wind: 0 });
        const floors = drawnFloors(tower);
        expect(floors.every(({ y }, i) => y <= before[i].y + 0.01 && y >= (floors[i - 1]?.y ?? 0))).toBe(
          true,
        );
        before = floors;
      }
      expect(before[storeys].y).toBeCloseTo(high, 5);
    }
  });
  it('as it opens, the wind brings down the plain tower and the one on held bearings, not the one with a weight', () => {
    const fell = (kind: TowerKind) =>
      run(kind, storm, { wind: params.wind / 3.6 }, 60).tower.fallen.some((fallen) => fallen >= 0);
    expect(['plain', 'bearings', 'weight'].map((kind) => fell(kind as TowerKind))).toEqual([
      true,
      true,
      false,
    ]);
  });
});
