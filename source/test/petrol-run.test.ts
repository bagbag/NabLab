import { expect, test } from 'vite-plus/test';

import { earRate } from '../model/engine-ear';
import { coilKilowatts, coilRated, coilWarmed, loadOn } from '../model/engine-load';
import { hotBulb, machines, wankel } from '../model/engine-machine';
import { exhaustStart } from '../model/exhaust-line';
import { createPetrolPlayback } from '../model/petrol-playback';
import {
  createPetrolRun,
  petrolChannels,
  petrolSamples,
  petrolSettings,
  type PetrolRun,
  type PetrolSettings,
} from '../model/petrol-run';
import type { PetrolShown } from '../model/petrol-shown';
import { petrolFieldWords, petrolWaves } from '../model/petrol-waves';

/** Runs on as the page does, and gives the lowest speed on the way. */
function on(run: PetrolRun, seconds: number) {
  let lowest = Infinity;
  for (let k = 0; k < 30 * seconds; k++) {
    run.advance(1 / 30);
    lowest = Math.min(lowest, run.moment.rpm);
  }
  return lowest;
}
function started(settings: Partial<PetrolSettings> = {}, seconds = 4) {
  const run = createPetrolRun({ ...petrolSettings, ...settings });
  run.order('crank');
  on(run, seconds);
  return run;
}

test('with a free generator the engine’s torque and the generator’s load decide the speed, from the starter to standstill', () => {
  const run = started({}, 6);
  expect(run.moment.state).toBe('running');
  expect(run.moment.rpm).toBeGreaterThan(machines.small.speeds.idle - 120);
  expect(run.moment.rpm).toBeLessThan(machines.small.speeds.idle + 120);
  const settled = (next: Partial<PetrolSettings>) => {
    run.set({ ...petrolSettings, ...next });
    on(run, 12);
    // Where it settles, the shaft gives what the generator takes, at the mean speed: one cylinder turns unevenly.
    let rpm = 0,
      torque = 0;
    for (let k = 0; k < 300; k++) {
      run.advance(0.0033);
      rpm += run.moment.rpm / 300;
      torque += run.moment.reading.torque / 300;
    }
    expect(Math.abs(torque - (next.load! * rpm) / 3000)).toBeLessThan(0.5);
    return rpm;
  };
  const light = settled({ throttle: 0.6, load: 25 }),
    heavy = settled({ throttle: 0.6, load: 35 });
  expect(light).toBeGreaterThan(2500);
  expect(heavy).toBeLessThan(light - 200);
  run.order('stop');
  on(run, 6);
  expect(run.moment.state).toBe('off');
  expect(run.moment.rpm).toBe(0);
});

test('unloaded and wide open the rev limiter holds it', () => {
  const run = started({ throttle: 1, load: 0 }, 7);
  expect(run.moment.rpm).toBeLessThan(machines.small.speeds.limit.petrol + 300);
  expect(run.moment.rpm).toBeGreaterThan(machines.small.speeds.limit.petrol - 500);
});

test('pulling hard at low speed on petrol that cannot knock, half burns just after the top', () => {
  const run = started({ hold: true, throttle: 1, speed: 2000, octane: 130 }, 6),
    { samples } = run.take()!,
    burnt = petrolChannels.indexOf('burnt'),
    half = Array.from(
      { length: petrolSamples / 4 },
      (_, k) => samples[k * petrolChannels.length + burnt]!,
    ).findIndex((share) => share >= 0.5),
    degrees = (720 * half) / petrolSamples;
  expect(degrees).toBeGreaterThan(6);
  expect(degrees).toBeLessThan(12);
});

test('the automatic ignition comes near the best torque that setting it by hand finds, without knocking', () => {
  const at = { hold: true, throttle: 1, speed: 3000 },
    auto = started(at, 10),
    byHand = [6, 8, 10, 12, 16, 22].map((spark) => {
      const run = started({ ...at, sparkOwn: true, spark }, 4);
      return run.moment.reading.knockShare > 0.02 ? 0 : run.moment.reading.torque;
    });
  expect(auto.moment.reading.torque).toBeGreaterThan(Math.max(...byHand) - 1);
  expect(auto.moment.reading.knockShare).toBeLessThan(0.1);
  expect(auto.moment.damage).toBeLessThan(0.02);
});

test('long heavy knocking damages the piston, which costs power until it is repaired', () => {
  const hands = { hold: true, throttle: 1, sparkOwn: true, spark: 32, compression: 12, octane: 85 },
    run = started(hands, 3);
  expect(run.moment.damage).toBeLessThan(0.15);
  on(run, 35);
  expect(run.moment.damage).toBeGreaterThan(0.2);
  const worn = run.moment.reading.torque;
  run.order('repair');
  on(run, 1);
  expect(run.moment.damage).toBeLessThan(0.02);
  expect(run.moment.reading.torque).toBeGreaterThan(worn + 1.5);
});

test('a task’s best counts only by one’s own hand: most power, and idling under a sudden load', () => {
  const power = { task: 1, hold: true, throttle: 1, compression: 9, spark: 18 },
    crew = started(power, 14),
    own = started({ ...power, sparkOwn: true, mixtureOwn: true }, 14);
  expect(crew.moment.task.score).toBeUndefined();
  expect(own.moment.task.score).toBeGreaterThan(5);
  const idle = (throttle: number) => started({ task: 3, idleOwn: true, throttle, load: 0 }, 15).moment;
  const held = idle(0.11);
  expect(held.task.score).toBeGreaterThan(700);
  expect(held.task.score).toBeLessThan(1400);
  expect(idle(0.09).ended).toBe('stalled');
});

test('the picture plays a kept cycle slowly, stands with the engine, and shows the waves of a knock', () => {
  const run = started({ hold: true, throttle: 1, sparkOwn: true, spark: 32 }, 2),
    cycle = run.take()!,
    playback = createPetrolPlayback(),
    shown = (moment = run.moment) =>
      playback.shown(moment, cycle.hands, 'chamber', waves, {
        machine: 'small',
        flywheel: 0.2,
        camshaft: 'mild',
        exhaustPipes: exhaustStart,
        hold: false,
        load: 25,
      });
  let waves: ReturnType<typeof petrolWaves>;
  playback.take(cycle);
  const rpm = cycle.hands.speed;
  playback.advance(1.5, rpm, 100);
  const before = shown();
  expect(before.seconds).toBeCloseTo(0.015, 6);
  // The same slowdown at twice the speed: the crank turns twice as fast.
  const turned = (rpm_: number) => {
    const from = shown().angle;
    playback.advance(0.01, rpm_, 100);
    return shown().angle - from;
  };
  expect(turned(2 * rpm) / turned(rpm)).toBeCloseTo(2, 5);
  const stood = shown();
  playback.advance(4, 0, 100);
  const still = shown({ ...run.moment, rpm: 0 });
  expect(still.seconds).toBe(stood.seconds);
  // Its crank has come to where the engine's stands.
  expect(Math.cos(still.angle - run.moment.angle)).toBeCloseTo(1, 6);

  waves = petrolWaves(cycle.knock!.from)!;
  const at = (slow: number) => {
    // To just after the waves begin.
    const fresh = createPetrolPlayback(),
      turns = (((waves!.onset - 3 * Math.PI + 4 * Math.PI) % (4 * Math.PI)) + 0.05) / ((cycle.hands.speed * Math.PI) / 30); // prettier-ignore
    fresh.take(cycle);
    fresh.advance(0, rpm, slow);
    fresh.advance(turns * slow, rpm, slow);
    return fresh.shown(run.moment, cycle.hands, 'chamber', waves, {
      machine: 'small',
      flywheel: 0.2,
      camshaft: 'mild',
      exhaustPipes: exhaustStart,
      hold: false,
      load: 25,
    });
  };
  const momentary = at(2000),
    envelope = at(100);
  expect(momentary.rings).toBe(true);
  expect(envelope.rings).toBe(false);
  expect(momentary.field).toHaveLength(petrolFieldWords);
  expect(Math.min(...momentary.field!.filter((_, k) => !(k % 2)))).toBeLessThan(-0.5);
  expect(Math.min(...envelope.field!)).toBeGreaterThanOrEqual(0);
});

test('without a kept cycle crank and gas are the run’s present moment; its playing takes over where the crank is', () => {
  const run = started({ hold: true, speed: 2000, throttle: 1 }),
    cycle = run.take()!,
    playback = createPetrolPlayback(),
    shown = (moment = run.moment) =>
      playback.shown(moment, cycle.hands, 'chamber', undefined, { machine: 'small', flywheel: 0.2, camshaft: 'mild', exhaustPipes: exhaustStart, hold: false, load: 25 }); // prettier-ignore
  playback.advance(0.01, run.moment.rpm, 40);
  const first = shown();
  expect(first.angle).toBe(run.moment.angle);
  expect(first.pace).toBeCloseTo((run.moment.rpm * Math.PI) / 30, 6);
  run.advance(0.001);
  playback.advance(0.001, run.moment.rpm, 40);
  const next = shown();
  expect(next.seconds - first.seconds).toBeCloseTo(0.001, 4);
  expect(next.pipes.mouth).toBe(run.moment.now!.samples[petrolChannels.indexOf('mouth')]);
  playback.take(cycle);
  playback.advance(0, run.moment.rpm, 40);
  expect(shown().angle).toBeCloseTo(run.moment.angle, 6);
  // A new start leaves nothing of it.
  run.order('stop');
  run.order('crank');
  run.advance(0.01);
  playback.advance(0.01, run.moment.rpm, 40);
  expect(shown().angle).toBe(run.moment.angle);
  expect(playback.cycle).toBeUndefined();
});

test('stopped and started again, every engine’s drawn crank swings to where the engine rests and starts from there', () => {
  const diesel = { start: 10, startOwn: false, injection: 800, compression: 18, glow: false, cold: false },
    engines: Record<string, Partial<PetrolSettings>> = {
      petrol: {},
      diesel: { diesel },
      Wankel: { rotary: true, flywheel: wankel.flywheel },
      'two-stroke': { machine: 'big', flywheel: hotBulb.flywheel, bulb: { lamp: true, backwards: false } },
    };
  for (const [name, more] of Object.entries(engines)) {
    const settings = { ...petrolSettings, load: 0, ...more },
      run = createPetrolRun(settings),
      playback = createPetrolPlayback(),
      picture = () => {
        run.advance(1 / 30);
        const cycle = run.take();
        if (cycle) {
          playback.take(cycle);
        }
        playback.advance(1 / 30, run.moment.rpm, 40);
        return playback.shown(run.moment, { compression: 8 } as never, 'chamber', undefined, { machine: settings.machine, flywheel: settings.flywheel, camshaft: 'mild', exhaustPipes: exhaustStart, hold: false, load: 0 }).angle; // prettier-ignore
      };
    if (settings.bulb) {
      on(run, 25);
    }
    // Stopped at another moment each time, so that picture and engine rest apart in other ways.
    for (const seconds of [6, 7.3, 6.7]) {
      run.order('crank');
      // (The two-stroke's hand takes some seconds first.)
      for (let k = 0; k < 30 * 9 && run.moment.state === 'cranking'; k++) {
        picture();
      }
      for (let k = 0; k < 30 * (seconds - 3); k++) {
        picture();
      }
      expect(run.moment.state, name).toBe('running');
      run.order('stop');
      let stood = picture();
      while (run.moment.rpm > 0) {
        stood = picture();
      }
      // It swings there softly: from half of the Wankel's three turns away by 0.46 a picture at most.
      for (let k = 0; k < 90; k++) {
        const now = picture();
        expect(Math.abs(Math.atan2(Math.sin(now - stood), Math.cos(now - stood))), name).toBeLessThan(0.47); // prettier-ignore
        stood = now;
      }
      run.order('crank');
      const next = picture(),
        // The starter or the hand has had a thirtieth of a second.
        most = ((run.moment.rpm + 60) * Math.PI) / 30 / 30;
      expect(Math.abs(Math.atan2(Math.sin(next - stood), Math.cos(next - stood))), name).toBeLessThan(most); // prettier-ignore
      run.order('stop');
      while (run.moment.rpm > 0) {
        picture();
      }
    }
  }
});

test('a shown cycle lights once: its flame grows until it has burnt all, and then is gone at once', () => {
  const run = started({ hold: true, speed: 3000, throttle: 1 }),
    cycle = run.take()!,
    playback = createPetrolPlayback(),
    burnt: number[] = [];
  playback.take(cycle);
  playback.advance(0, cycle.hands.speed, 100);
  for (let k = 0; k < 2800; k++) {
    burnt.push(
      playback.shown(run.moment, cycle.hands, 'chamber', undefined, {
        machine: 'small',
        flywheel: 0.2,
        camshaft: 'mild',
        exhaustPipes: exhaustStart,
        hold: false,
        load: 25,
      }).flame.burnt,
    );
    playback.advance((100 * 120) / cycle.hands.speed / 2880, cycle.hands.speed, 100);
  }
  const falls = burnt.filter((now, k) => k && now < burnt[k - 1]! - 1e-9);
  expect(falls).toEqual([0]);
  expect(Math.max(...burnt)).toBeGreaterThan(0.99);
});

test('too lean or too rich the flame goes out in some cycles, then in all; what is left bangs in the exhaust behind a hot one', () => {
  const held = (mixture: number) => {
    const run = started({ hold: true, speed: 2000, throttle: 0.4 }, 2);
    run.set({ ...petrolSettings, hold: true, speed: 2000, throttle: 0.4, mixture, mixtureOwn: true });
    on(run, 3);
    let bangs = 0,
      misfires = 0;
    for (let k = 0; k < 240; k++) {
      run.advance(1 / 60);
      bangs += +!!run.take()?.bang;
      misfires += run.moment.reading.misfires / 240;
    }
    return { ...run.moment.reading, bangs, misfires };
  };
  const right = held(1),
    // While the engine warms, what dries off the port's wall makes it a hundredth richer than asked.
    lean = held(0.645);
  expect(right.misfires).toBeLessThan(0.001);
  expect(right.bangs).toBe(0);
  expect(lean.misfires).toBeGreaterThan(0.03);
  expect(lean.misfires).toBeLessThan(0.8);
  expect(lean.bangs).toBeGreaterThan(0);
  expect(lean.torque).toBeLessThan(0.6 * right.torque);
  for (const mixture of [0.55, 1.75]) {
    const run = started({ hold: true, speed: 2000, throttle: 0.4 }, 2);
    run.set({ ...petrolSettings, hold: true, speed: 2000, throttle: 0.4, mixture, mixtureOwn: true });
    on(run, 15);
    expect(run.moment.ended).toBe('stalled');
  }
});

test('the holding brake only takes: the engine reaches the speed by itself, and without throttle it falls to idle', () => {
  const at = { ...petrolSettings, hold: true, speed: 3000, throttle: 0.6 },
    run = started(at, 6),
    mean = () => {
      let sum = 0;
      for (let k = 0; k < 60; k++) {
        run.advance(1 / 60);
        sum += run.moment.rpm / 60;
      }
      return sum;
    };
  expect(mean()).toBeGreaterThan(2950);
  expect(mean()).toBeLessThan(3050);
  run.set({ ...at, throttle: 0 });
  on(run, 16);
  expect(run.moment.state).toBe('running');
  expect(mean()).toBeLessThan(1.3 * machines.small.speeds.idle);
});

test('the throttle’s plate follows the hand evenly, also at idle, in the engine and in the picture', () => {
  const settings: PetrolSettings = { ...petrolSettings, load: 0 },
    run = createPetrolRun(settings),
    playback = createPetrolPlayback();
  run.order('crank');
  for (let k = 0; k < 240; k++) {
    run.advance(1 / 30);
  }
  playback.take(run.take()!);
  const seen: number[] = [];
  for (let k = 0; k < 60; k++) {
    // Half a second from shut to half open, drawn 120 times a second; the engine answers 30 times.
    if (!(k % 4)) {
      run.set({ ...settings, throttle: 0.2 + 0.3 * (k / 60) });
      run.advance(1 / 30);
    }
    playback.advance(1 / 120, run.moment.rpm, 40);
    seen.push(
      playback.shown(run.moment, playback.cycle!.hands, 'chamber', undefined, {
        machine: 'small',
        flywheel: 0.2,
        camshaft: 'mild',
        exhaustPipes: exhaustStart,
        hold: false,
        load: 25,
      }).hands.throttle,
    );
  }
  const steps = seen.slice(1).map((now, k) => now - seen[k]!);
  expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
  // No picture jumps far more than the mean one.
  expect(Math.max(...steps.slice(20))).toBeLessThan(3 * (0.3 / 60));
  expect(seen.at(-1)).toBeGreaterThan(0.4);
});

test('the bulb flickers with the crank’s speed of the moment, and the switched coils warm without flicker', () => {
  const run = createPetrolRun({
      ...petrolSettings,
      machine: 'big',
      flywheel: 80,
      load: 70,
      compression: 5.5,
      throttle: 0,
    }),
    playback = createPetrolPlayback();
  run.order('crank');
  for (let k = 0; k < 600; k++) {
    run.advance(1 / 30);
  }
  const cycle = run.take()!;
  playback.take(cycle);
  const bench = {
      machine: 'big',
      flywheel: 80,
      camshaft: 'mild',
      exhaustPipes: exhaustStart,
      hold: false,
      load: 70,
    } as const,
    seen: PetrolShown['bank'][] = [];
  for (let k = 0; k < 400; k++) {
    playback.advance(1 / 100, run.moment.rpm, 1);
    seen.push(playback.shown(run.moment, cycle.hands, 'engine', undefined, bench).bank);
  }
  const bulb = seen.slice(200).map((bank) => bank.bulb),
    coil = seen.slice(200).map((bank) => bank.coils[0]!),
    last = seen.at(-1)!;
  // 70 N m of 700 are one of the ten coils.
  expect(last.on).toBeCloseTo(1);
  expect(last.coils[0]).toBeGreaterThan(last.coils[1]!);
  // With a light wheel the speed swings in each turn, and the bulb with it; the coil only warms.
  expect(Math.max(...bulb) - Math.min(...bulb)).toBeGreaterThan(0.1 * Math.max(...bulb));
  expect(coil.every((kelvin, at) => at === 0 || kelvin >= coil[at - 1]!)).toBe(true);
});

test('each coil takes a tenth of the largest load and glows by what it takes, radiating as the fourth power', () => {
  expect(coilKilowatts(machines.big)).toBeCloseTo(2.7, 1);
  expect(coilKilowatts(machines.small)).toBeCloseTo(1.26, 1);
  // At half the full speed a free generator gives a quarter of the rating; a holding one, whose voltage is held, all of
  // it to as many coils as take the torque's power.
  expect(loadOn(machines.big, false, 70, 185)).toEqual({ on: 1, share: 0.25 });
  expect(loadOn(machines.big, true, 140, 185)).toEqual({ on: 1, share: 1 });
  expect(coilWarmed(293, 1, 60)).toBeCloseTo(coilRated, 0);
  // A quarter of the power leaves it far warmer than a quarter of the way: just about where it begins to show.
  expect(coilWarmed(293, 0.25, 60)).toBeCloseTo((293 ** 4 + 0.25 * (coilRated ** 4 - 293 ** 4)) ** 0.25, 0);
});

test('where the generator holds the speed, it takes off the shaft what the engine gives beyond that speed', () => {
  const run = createPetrolRun({ ...petrolSettings, hold: true, speed: 2000, throttle: 0.6 });
  run.order('crank');
  for (let k = 0; k < 300; k++) {
    run.advance(1 / 30);
  }
  expect(run.moment.takes).toBeGreaterThan(0);
  run.set({ ...petrolSettings, hold: true, speed: 2000, throttle: 0 });
  for (let k = 0; k < 300; k++) {
    run.advance(1 / 30);
  }
  // Slower than set it takes nothing.
  expect(run.moment.takes).toBe(0);
});

test('letting go under the idle control neither shuts the plate on petrol still coming nor sets the idle hunting', () => {
  /** After the hand lets go: the longest time in which it misses, and how far the speed swings in the end. */
  const lets = (settings: Partial<PetrolSettings>, seconds: number) => {
    const run = started({ ...settings, throttle: 0.3 }, 6);
    run.set({ ...petrolSettings, ...settings, throttle: 0 });
    let missing = 0,
      longest = 0,
      low = Infinity,
      high = 0;
    for (let k = 0; k < 30 * seconds; k++) {
      run.advance(1 / 30);
      missing = run.moment.reading.misfires > 0.5 ? missing + 1 / 30 : 0;
      longest = Math.max(longest, missing);
      if (k > 30 * (seconds - 40)) {
        low = Math.min(low, run.moment.rpm);
        high = Math.max(high, run.moment.rpm);
      }
    }
    return { longest, low, high };
  };
  const big = lets({ machine: 'big', flywheel: machines.big.flywheel.petrol, load: 0 }, 100);
  // One cycle that misses is read for about a second.
  expect(big.longest).toBeLessThan(2);
  // The mean is idle's; one cylinder swings about it within a cycle.
  expect(big.high - big.low).toBeLessThan(40);
  const small = lets({ load: 0 }, 45);
  expect(small.longest).toBeLessThan(0.5);
});

test('on the overrun the injectors give no petrol, and give it again in time for the engine to idle', () => {
  for (const direct of [undefined, { start: 280, pressure: 150 }]) {
    const run = started({ load: 0, throttle: 1, direct }, 6),
      { idle } = machines.small.speeds,
      full = run.moment.reading.fuel;
    run.set({ ...petrolSettings, load: 0, direct });
    on(run, 2);
    expect(run.moment.rpm).toBeGreaterThan(2 * idle);
    // Only what still dries off the port's wall goes on.
    expect(run.moment.reading.fuel).toBeLessThan(direct ? 0.01 : 0.25 * full);
    // It comes back above the idle speed, and catches without missing.
    expect(on(run, 20)).toBeGreaterThan(0.8 * idle);
    expect(run.moment.state).toBe('running');
    expect(run.moment.reading.fuel).toBeGreaterThan(0.05);
    expect(run.moment.reading.misfires).toBeLessThan(0.05);
  }
});

test('set to pop, the overrun burns petrol into the exhaust, which bangs, and the engine still comes down', () => {
  const let_go = (pops: boolean) => {
    const run = started({ load: 0, throttle: 1, pops }, 6);
    run.set({ ...petrolSettings, load: 0, pops });
    let fuel = 0,
      burns = 0;
    for (let k = 0; k < 30 * 4; k++) {
      run.advance(1 / 30);
      fuel += run.moment.reading.fuel / 30;
      burns += run.take()?.bang?.fuel ?? 0;
    }
    const heat = run.moment.reading.exhaustHeat;
    on(run, 16);
    return { fuel, burns, heat, rpm: run.moment.rpm };
  };
  const cut = let_go(false),
    popping = let_go(true);
  expect(popping.fuel).toBeGreaterThan(3 * cut.fuel);
  expect(popping.heat).toBeGreaterThan(cut.heat + 100);
  // Cut, only what still dries off the port's wall can bang.
  expect(popping.burns).toBeGreaterThan(2 * cut.burns);
  expect(popping.rpm).toBeLessThan(1.2 * machines.small.speeds.idle);
});

test('a throttle opened after the direct injector has metered gets a second pulse, and no cycle misses', () => {
  const settings = { load: 25, direct: { start: 280, pressure: 150 } },
    run = started({ ...settings, throttle: 0.08 }, 45);
  run.set({ ...petrolSettings, ...settings, throttle: 1 });
  let worst = 0;
  for (let k = 0; k < 30; k++) {
    run.advance(1 / 30);
    worst = Math.max(worst, run.moment.reading.misfires);
  }
  expect(worst).toBeLessThan(0.05);
});

test('the piston sweeps on between the crank’s steps: no tone at their rate comes out of the intake', () => {
  const big = machines.big,
    run = createPetrolRun({
      ...petrolSettings,
      machine: 'big',
      flywheel: big.flywheel.diesel,
      compression: big.begins.compression,
      load: 0,
      hold: true,
      speed: 150,
      diesel: { start: 10, startOwn: false, injection: 800, compression: big.begins.diesel_compression, glow: false, cold: false }, // prettier-ignore
    });
  run.order('crank');
  on(run, 6);
  run.heard();
  const mouth: number[] = [];
  for (let k = 0; k < 45; k++) {
    run.advance(1 / 30);
    mouth.push(...(run.heard()?.mouth ?? []));
  }
  /** Power of the stream's change at this pitch. */
  const at = (hertz: number) => {
      let re = 0,
        im = 0;
      for (let i = 1; i < mouth.length; i++) {
        const soft = 1 - Math.cos((2 * Math.PI * i) / mouth.length),
          turn = (2 * Math.PI * hertz * i) / earRate,
          change = (mouth[i]! - mouth[i - 1]!) * soft;
        re += change * Math.cos(turn);
        im += change * Math.sin(turn);
      }
      return re * re + im * im;
    },
    most = (from: number, to: number) =>
      Math.max(...Array.from({ length: 200 }, (_, k) => at(from + ((to - from) * k) / 199))),
    // Half a degree of the crank takes 1 / (12 rpm) s.
    steps = 12 * run.moment.rpm;
  // The tone's own swing of the flow beside the flow's: were the piston to jump with each step, it would be over 1 %.
  const tone =
      (2 * Math.sqrt(most(0.85 * steps, 1.15 * steps))) / mouth.length / ((2 * Math.PI * steps) / earRate),
    flow = Math.sqrt(mouth.reduce((sum, value) => sum + value * value, 0) / mouth.length);
  expect(tone).toBeLessThan(0.002 * flow);
});
