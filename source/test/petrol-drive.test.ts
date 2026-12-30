import { expect, test } from 'vite-plus/test';

import { defaultGridDefinition } from '../model/grid-field';
import { createPetrolDrive, petrolDriveSettings, petrolVehicle, type PetrolDrive, type PetrolDriveSettings } from '../model/petrol-drive'; // prettier-ignore
import { createPetrolRun, petrolSettings } from '../model/petrol-run';
import { petrolChosen, petrolDriveSettingsOf, petrolSettingsOf } from '../model/petrol-scene';

/** The engine on its bench with the vehicle behind it, started, as the page runs it. */
function bench(asked: Partial<PetrolDriveSettings> = {}) {
  let settings = { ...petrolDriveSettings, ...asked };
  const drive = createPetrolDrive(settings),
    run = createPetrolRun(petrolSettings);
  run.couple(drive);
  /** Runs on with this accelerator, until `done` says so. */
  function go(
    seconds: number,
    throttle: number,
    next: Partial<PetrolDriveSettings> = {},
    done?: () => boolean,
  ) {
    settings = { ...settings, ...next };
    run.set({ ...petrolSettings, throttle });
    drive.set(settings);
    for (let k = 0; k < Math.round(30 * seconds) && !done?.(); k++) {
      run.advance(1 / 30);
    }
  }
  run.order('crank');
  go(1.5, 0);
  return { run, drive, go };
}

/** J that the ledger does not account for, as a share of the engine's work. */
function missing(drive: PetrolDrive) {
  const { engine, ...gone } = drive.energy;
  return Math.abs(engine - Object.values(gone).reduce((sum, one) => sum + one, 0)) / engine;
}

/** 0 to 80 by hand on the gears, up at this many turns a minute. */
function sprint(up: number) {
  const car = bench({ task: 1, gearOwn: true });
  for (let gear = 1; gear <= 5 && car.drive.task.score === undefined; gear++) {
    const overall = [18, 11.5, 8, 6, 4.6][gear - 1]!;
    car.go(20, 1, { gear }, () => {
      const rpm = ((car.drive.reading.kmh / 3.6 / petrolVehicle.wheel) * overall * 30) / Math.PI;
      return car.drive.task.score !== undefined || (gear < 5 && rpm > up);
    });
  }
  return car;
}

test('the sprint is won by shifting near the best power and lost by shifting late; the energy adds up, and braking to a stand does not stall', () => {
  const good = sprint(4500),
    late = sprint(6100);
  expect(good.drive.task.won).toBe(true);
  expect(late.drive.task.won).toBe(false);
  expect(late.drive.task.score).toBeGreaterThan(good.drive.task.score! + 2);
  // On with the helpers, then hard on the brake.
  good.go(5, 1, { gearOwn: false, task: 1 });
  good.go(12, 0, { brake: 0.8 });
  expect(good.drive.reading.kmh).toBeLessThan(0.5);
  expect(good.run.moment.state).toBe('running');
  expect(missing(good.drive)).toBeLessThan(0.01);
});

test('top speed is where the engine’s power meets drag and rolling resistance', () => {
  // Half the weight gets there sooner; the air's share stays.
  const car = bench({ mass: 200 });
  car.go(32, 1);
  const v = car.drive.reading.kmh / 3.6,
    { air, drag, rolls } = petrolVehicle,
    road = (0.5 * air * drag * v * v + rolls * 200 * 9.81) * v,
    engine = (car.run.moment.reading.torque * car.run.moment.rpm * Math.PI) / 30;
  expect(car.drive.reading.gear).toBe(5);
  expect(v * 3.6).toBeGreaterThan(100);
  expect(Math.abs(road / engine - 1)).toBeLessThan(0.03);
});

test('a dropped clutch stalls the engine and a slipped one drives off; rolling starts it again', () => {
  const launch = (seconds: number, throttle: number) => {
    const car = bench({ gearOwn: true, gear: 3, clutchOwn: true, clutch: 1 });
    car.go(0.5, throttle);
    for (let k = 0; k <= 20; k++) {
      car.go(seconds / 20, throttle, { clutch: 1 - k / 20 });
    }
    car.go(1, throttle);
    return car;
  };
  const dropped = launch(0, 0),
    slipped = launch(4, 0.3);
  expect(dropped.run.moment.ended).toBe('stalled');
  expect(slipped.run.moment.state).toBe('running');
  expect(slipped.drive.reading.kmh).toBeGreaterThan(15);
  expect(slipped.drive.reading.clutch.heat).toBeGreaterThan(1);
  // Clutch down and down the hill, then let in.
  dropped.go(5, 0.2, { clutch: 1, gear: 2, hill: -12 });
  dropped.go(2, 0.2, { clutch: 0 });
  expect(dropped.run.moment.state).toBe('running');
  expect(missing(slipped.drive)).toBeLessThan(0.01);
  // Across a stall, a fall of the road and a rolling start.
  expect(dropped.drive.energy.height).toBeLessThan(-1000);
  expect(missing(dropped.drive)).toBeLessThan(0.01);
  // Switched off and standing, no more fuel is counted.
  dropped.run.order('stop');
  dropped.go(6, 0, { brake: 1, hill: 0 });
  const used = dropped.drive.reading.litres;
  dropped.go(3, 0);
  expect(dropped.run.moment.rpm).toBe(0);
  expect(dropped.drive.reading.litres).toBe(used);
});

test('downhill the engine holds the vehicle back, and stopped in gear it holds it on a slope', () => {
  const down = (clutch: number) => {
    const car = bench({ gearOwn: true, gear: 2, clutchOwn: true, clutch: 1, hill: -10 });
    car.go(3, 0);
    car.go(6, 0, { clutch });
    return car.drive.reading.kmh;
  };
  expect(down(0)).toBeLessThan(down(1) - 10);
  const parked = bench({ gearOwn: true, gear: 1, hill: 15, brake: 1, clutchOwn: true });
  parked.run.order('stop');
  parked.go(2, 0);
  parked.go(4, 0, { brake: 0 });
  expect(Math.abs(parked.drive.reading.distance)).toBeLessThan(0.1);
  // With the helpers, heavy, it rolls back fast on a steep hill: flooring it then stops that without stalling.
  const back = bench({ mass: 600, hill: 20 });
  back.go(5, 0);
  expect(back.drive.reading.kmh).toBeLessThan(-15);
  back.go(10, 1);
  expect(back.run.moment.state).toBe('running');
  expect(back.drive.reading.kmh).toBeGreaterThan(0);
  expect(Math.abs(back.drive.energy.height)).toBeGreaterThan(1000);
  expect(missing(back.drive)).toBeLessThan(0.01);
});

test('the hill start is won with the throttle up before the brake goes, and lost by rolling back or stalling', () => {
  /** The pedal comes up over these seconds; the brake goes when it is this far up. */
  const start = (throttle: number, seconds: number, releases: number) => {
    const car = bench({ task: 2, clutchOwn: true, clutch: 1, gearOwn: true, brake: 1 });
    car.go(0.5, throttle);
    for (let k = 1; k <= 60 && !car.drive.task.won; k++) {
      const up = Math.min(1, k / (10 * seconds));
      car.go(0.1, throttle, { clutch: 1 - up, brake: up > releases ? 0 : 1 });
    }
    return car;
  };
  const good = start(0.5, 2, 0.5),
    early = start(0.5, 4, 0),
    idle = start(0, 2, 0.5);
  expect(good.drive.task.score).toBeLessThanOrEqual(30);
  expect(early.drive.task.won).toBe(false);
  expect(early.drive.task.line).toMatch(/rolled back/);
  expect(idle.run.moment.ended).toBe('stalled');
  expect(idle.drive.task.won).toBe(false);
});

/**
 * 5 km take minutes, more than a test has for the engine: its mean torque and fuel as measured on the bench stand in for it,
 * and the drive and the task are the real ones.
 */
function economy(pedal: (kmh: number, was: number) => number) {
  const drive = createPetrolDrive({ ...petrolDriveSettings, task: 3 }),
    at = (table: readonly number[], rpm: number) => {
      const k = Math.max(0, Math.min(table.length - 1.001, rpm / 1000 - 1));
      return table[Math.floor(k)]! + (k % 1) * (table[Math.floor(k) + 1]! - table[Math.floor(k)]!);
    };
  let crank = 100,
    throttle = 0;
  for (let k = 0; k < 500 / 0.01 && !drive.task.score && !drive.task.line.startsWith('Too'); k++) {
    throttle = pedal(drive.reading.kmh, throttle);
    const rpm = (crank * 30) / Math.PI,
      open = Math.min(1, Math.max(throttle / 0.6, (900 - rpm) / 400)),
      shut = at([-4, -9.5, -11, -13, -16, -18], rpm),
      torque = shut + open * (at([30, 30, 31.5, 28, 22, 17], rpm) - shut),
      // As measured: fuel by the work the gas does on the piston.
      burns = 0.036 + (torque - shut) * crank * 6e-5;
    crank = drive.step(0.01, crank + (torque / 0.2) * 0.01, { state: 'running', throttle, burns });
  }
  return drive.task;
}

test('5 km are won at a steady moderate pace and lost by flooring it and braking, or by dawdling', () => {
  const holds = (kmh: number) => economy((now) => Math.max(0, Math.min(1, 0.25 + (kmh - now) * 0.08))),
    steady = holds(47),
    wild = economy((kmh, was) => (kmh > 85 ? 0 : kmh < 50 || was === 1 ? 1 : 0)),
    slow = holds(38);
  expect(steady.won).toBe(true);
  expect(wild.won).toBe(false);
  expect(wild.score).toBeGreaterThan(steady.score! + 1);
  expect(slow.score).toBeUndefined();
  expect(slow.line).toMatch(/late/);
});

test('choosing on the desk sets what the drive and the engine read, and leaves nothing of the last choice', () => {
  const start = defaultGridDefinition('petrol').params,
    hill = { ...start, ...petrolChosen(5, false) };
  expect(petrolDriveSettingsOf(hill)).toMatchObject({ task: 2, clutchOwn: true, clutch: 1, brake: 1 });
  expect(petrolSettingsOf(hill).task).toBe(0);
  const free = { ...hill, ...petrolChosen('drive', true) };
  expect(petrolDriveSettingsOf(free)).toMatchObject({ task: 0, clutchOwn: false, gearOwn: false, brake: 0 });
  const bench = { ...free, ...petrolChosen(1, true) };
  expect(petrolDriveSettingsOf(bench)).toBeUndefined();
  expect(petrolSettingsOf(bench)).toMatchObject({ task: 1, hold: true });
});
