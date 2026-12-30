// The locomotive's sound: when its beats come, from readings that are late and few, and how loud each is.
import { expect, test } from 'vite-plus/test';

import { chuffLead, chuffSound, createLocoListener, locoSteady, valveEvents } from '../model/loco-sound';
import { steadyBeds, steadySound } from '../model/steady-sound';
import {
  steamNames,
  steamReading,
  type SteamName,
  type SteamRecord,
  type SteamState,
} from '../model/steam-scene';

const turn = 2 * Math.PI;

/** Both units with as much steam at the nozzle, and in both the same pressure at every mark. */
const state = (values: Partial<Record<SteamName, number>>, strongest = 8): SteamState => ({
  reading: steamReading(
    steamNames.map(
      (name) =>
        ({
          rear_gear: 0.7,
          front_gear: 0.7,
          rear_chest_bar: 14,
          front_chest_bar: 5,
          pipe: 1.1,
          bar: 15,
          fire: 1100,
          strongest,
          ...values,
        })[name] ?? 0,
    ),
  ),
  indicators: [4, 2].map((bar) => new Float32Array(144).fill(bar)),
  // What the run counts is not heard.
  record: {} as SteamRecord,
  goes: true,
});

type Run = Readonly<{
  /** Radians a second of the front unit from the start, and how much faster each second. */
  turning: number;
  gains?: number;
  seconds?: number;
  /** Scene seconds a picture. */
  picture?: number;
  /** s that each reading is old when it comes. */
  late?: number;
  strongest?: number;
  values?: Partial<Record<SteamName, number>>;
  /** Radians a second of the rear unit. */
  rear?: number;
}>;

/** Feeds a listener readings of cranks that turn so, taken every third picture. */
function run(
  { turning, gains = 0, seconds = 4, picture = 1 / 60, late = 0, strongest, values, rear = turning }: Run,
  listener = createLocoListener(),
) {
  const angleAt = (t: number, speed = turning) => 0.3 + speed * t + (gains * t * t) / 2,
    beats = new Map<object, { at: number; gain: number; spacing: number; seed: number }>(),
    began = 0.5;
  let shown = state({});
  for (let frame = 0; frame * picture < began + seconds; frame++) {
    const since = frame * picture,
      t = since - began - late;
    if (frame % 3 === 0 && t >= 0) {
      shown = state(
        {
          front_angle: angleAt(t),
          front_turning: turning + gains * t,
          rear_angle: angleAt(t, rear),
          rear_turning: rear + gains * t,
          time: t + 1e-6,
          ...values,
        },
        strongest,
      );
    }
    for (const sounding of listener(since, shown, late).sounds) {
      if (sounding.of.kind === 'chuff' && sounding.at < Infinity) {
        // Known before it has to start.
        if (!beats.has(sounding)) {
          expect(sounding.at).toBeGreaterThan(since - 0.061);
        }
        beats.set(sounding, { at: sounding.at + chuffLead, gain: sounding.gain!, ...sounding.of.of });
      }
    }
  }
  const chimney = [...beats.values()].sort((a, b) => a.at - b.at);
  /** When a unit's valve lets go, in scene seconds. */
  const due = (unit: 'rear' | 'front') => {
    const out: number[] = [],
      speed = unit === 'rear' ? rear : turning,
      marks = valveEvents(unit, 0.7, speed + gains < 0 ? -1 : 1).flatMap(({ angle }) => [
        angle,
        angle - turn / 4,
      ]);
    for (let t = 0; t < seconds; t += 1e-4) {
      for (const mark of marks) {
        if (
          Math.floor((angleAt(t + 1e-4, speed) - mark) / turn) !==
          Math.floor((angleAt(t, speed) - mark) / turn)
        ) {
          out.push(began + t);
        }
      }
    }
    return out;
  };
  return { chimney, due };
}

/** Every beat that is due between half a second and half a second before the end comes once, on time. */
function inStep({ chimney, due }: ReturnType<typeof run>, within = 0.02) {
  const all = due('front'),
    inner = all.filter((at) => at > 1 && at < all.at(-1)! - 0.4),
    worst = Math.max(...inner.map((t) => Math.min(...chimney.map(({ at }) => Math.abs(at - t)))));
  expect(worst).toBeLessThan(within);
  expect(chimney.filter(({ at }) => at > inner[0] - within && at < inner.at(-1)! + within).length).toBe(
    inner.length,
  );
}

test('the valve lets steam out four times a turn: each end of both cylinders, forwards and back', () => {
  for (const way of [1, -1] as const) {
    const out = valveEvents('front', 0.7 * way, way);
    expect(out.map(({ end }) => end).sort()).toEqual([0, 1]);
    // Half a turn apart, but for what the rod's slant shifts.
    expect(Math.abs(Math.abs(out[0].angle - out[1].angle) - Math.PI)).toBeLessThan(0.2);
  }
});

test('one beat for each of the front unit, in step with its crank', () => {
  inStep(run({ turning: 11.8 }));
  inStep(run({ turning: -5 }));
  inStep(run({ turning: 1, gains: 3 }), 0.04);
  // Slow motion shows more pictures for each scene second.
  inStep(run({ turning: 11.8, picture: 1 / 240 }));
  // The chip answers late.
  inStep(run({ turning: 11.8, late: 0.05 }));
});

test('in boost the rear unit beats too, each unit by its own crank', () => {
  const { chimney, due } = run({ turning: 5, rear: 12, values: { boost: 1 } }),
    from = 1,
    to = 4,
    during = (list: readonly number[]) => list.filter((at) => at > from && at < to),
    beats = during(chimney.map(({ at }) => at));
  for (const unit of ['rear', 'front'] as const) {
    for (const at of during(due(unit))) {
      expect(Math.min(...chimney.map((one) => Math.abs(one.at - at)))).toBeLessThan(0.02);
    }
  }
  expect(Math.abs(beats.length - during(due('rear')).length - during(due('front')).length)).toBeLessThan(3);
});

test('at rest, coasting and after a Restart there is nothing to beat', () => {
  expect(run({ turning: 0 }).chimney).toEqual([]);
  expect(run({ turning: 8, strongest: 0.02 }).chimney).toEqual([]);
  const listener = createLocoListener();
  run({ turning: 8 }, listener);
  expect(listener(0, state({})).sounds.filter(({ at }) => at < Infinity)).toEqual([]);
  inStep(run({ turning: 8 }, listener));
});

test('a paused picture places no more beats', () => {
  const listener = createLocoListener(),
    going = state({ time: 1, front_turning: 8, front_angle: 1 });
  const first = listener(2, going).sounds;
  expect(listener(2, going).sounds).toEqual(first);
});

test('much steam is louder, a slower engine draws each beat out, and two in a row are never the same', () => {
  const hard = run({ turning: 5, strongest: 14 }).chimney,
    soft = run({ turning: 5, strongest: 2 }).chimney;
  expect(hard[8].gain).toBeGreaterThan(2 * soft[8].gain);
  expect(run({ turning: 1.5, strongest: 14 }).chimney[2].spacing).toBeGreaterThan(2 * hard[8].spacing);
  expect(run({ turning: 30, strongest: 14 }).chimney[8].spacing).toBeLessThan(hard[8].spacing);
  for (let k = 1; k < hard.length; k++) {
    expect(hard[k].seed).not.toBe(hard[k - 1].seed);
  }
});

test('a long beat is kept until it has died away', () => {
  const listener = createLocoListener(),
    going = (angle: number) => state({ time: 1, front_turning: 1.6, front_angle: angle }, 14);
  // Turn the crank on until a beat is placed.
  let long;
  for (let k = 0; !long && k < 200; k++) {
    const now = going(1);
    long = listener(2 + k / 60, {
      ...now,
      reading: { ...now.reading, time: 1 + k / 60, front_angle: 1 + (1.6 * k) / 60 },
    }).sounds.find(({ at }) => at < Infinity);
  }
  // Standing still from here on: nothing new, and the beat under way goes on.
  const still = state({ time: 9, front_turning: 0 });
  expect(listener(long!.at + 1.1, still).sounds).toContain(long);
});

test('of both ends the one that lets go more steam beats louder, forwards and in reverse', () => {
  for (const way of [1, -1] as const) {
    const out = valveEvents('front', 0.7 * way, way),
      marked = (side: 1 | -1) => {
        // High pressure only on one side of each release, in the way the crank turns.
        const indicator = new Float32Array(144).fill(1.1);
        for (const { angle, end } of out) {
          for (let k = 1; k <= 4; k++) {
            const mark = Math.floor((angle / turn) * 72) - side * way * k;
            indicator[2 * ((mark + 72) % 72) + end] = end ? 2 : 5;
          }
        }
        const listener = createLocoListener(),
          now = state({ time: 1, front_turning: 6 * way, front_angle: 1, front_gear: 0.7 * way });
        return Array.from({ length: 60 }, (_, k) =>
          listener(2 + k / 60, {
            ...now,
            indicators: [indicator, indicator],
            reading: { ...now.reading, time: 1 + k / 60, front_angle: 1 + (6 * way * k) / 60 },
          }),
        )
          .at(-1)!
          .sounds.filter(({ at }) => at < Infinity)
          .map(({ gain }) => gain!);
      },
      before = marked(1);
    expect(before.length).toBeGreaterThan(2);
    expect(Math.max(...before)).toBeGreaterThan(1.8 * Math.min(...before));
    expect(marked(-1)).toEqual([]);
  }
});

test('a beat is a jet, not a bang: it rises, lasts longer the slower the engine, and has body', () => {
  const rate = 24000,
    lead = chuffLead * rate,
    of = (spacing: number) => chuffSound({ spacing, seed: 1 }, rate)[1],
    loud = (wave: Float32Array, from: number, to = from + 0.02) =>
      Math.hypot(...wave.subarray(lead + from * rate, lead + to * rate)) / Math.sqrt((to - from) * rate),
    short = of(0.12),
    long = of(0.68);
  expect(
    of(0.3)
      .subarray(0, lead)
      .every((v) => v === 0),
  ).toBe(true);
  expect(loud(long, 0, 0.01)).toBeLessThan(0.4 * loud(long, 0.05));
  expect(long.length).toBeGreaterThan(2 * short.length);
  expect(loud(long, 0.2) / loud(long, 0.05)).toBeGreaterThan(loud(short, 0.2) / loud(short, 0.03));
  expect(Math.max(...long.map(Math.abs))).toBeLessThan(0.65);
  // It has body: a good part lies low, what a mean over 2.5 ms keeps of it, and it is still no drum.
  const low = long.map((_, i) => long.subarray(Math.max(0, i - 59), i + 1).reduce((a, v) => a + v, 0) / 60),
    share = Math.hypot(...low) / Math.hypot(...long);
  expect(share).toBeGreaterThan(0.33);
  expect(share).toBeLessThan(0.85);
});

test('what goes on keeps its place in the list, and follows safety valve, cocks, blower and brake', () => {
  const at = (values: Partial<Record<SteamName, number>>) => locoSteady(state(values)),
    total = (values: Partial<Record<SteamName, number>>) =>
      at(values).reduce((sum, { level }) => sum + level, 0),
    rest = total({});
  // It simmers.
  expect(rest).toBeGreaterThan(0.03);
  expect(rest).toBeLessThan(0.2);
  expect(total({ safety: 2.5 })).toBeGreaterThan(rest + 0.4);
  expect(total({ blower: 1 })).toBeGreaterThan(rest + 0.2);
  expect(total({ rear_head_blows: 0.5, rear_far_crank_blows: 0.5 })).toBeGreaterThan(rest + 0.1);
  // Each unit's wheels roar at their own place.
  const loud = (values: Partial<Record<SteamName, number>>) =>
    at(values).map(({ level }, k) => level > at({})[k].level);
  expect(total({ rear_slip: 8 })).toBeGreaterThan(rest + 0.2);
  expect(loud({ rear_slip: 8 })).not.toEqual(loud({ front_slip: 8 }));
  expect(total({ brake: 1, speed: 6 })).toBeGreaterThan(total({ brake: 1, speed: 0.3 }) + 0.3);
  expect(at({ safety: 5 }).length).toBe(at({}).length);
});

test('a beat has some width, and nothing of it is lost where both ears come together', () => {
  const [left, right] = chuffSound({ spacing: 0.34, seed: 2 }, 24000),
    energy = (wave: Float32Array) => wave.reduce((sum, v) => sum + v * v, 0),
    both = energy(left.map((v, i) => (v + right[i]) / 2)),
    each = (energy(left) + energy(right)) / 2;
  expect(left.some((v, i) => Math.abs(v - right[i]) > 0.02)).toBe(true);
  expect(both / each).toBeGreaterThan(0.7);
});

test('the engine rumbles the same at both ears, in two waves that a worker can hand on', () => {
  const [left, right] = steadySound(steadyBeds.tread, 24000);
  expect(left).toEqual(right);
  expect(left.buffer).not.toBe(right.buffer);
});
