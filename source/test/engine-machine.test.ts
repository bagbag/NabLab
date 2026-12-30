import { expect, test } from 'vite-plus/test';

import { machines } from '../model/engine-machine';
import { createPetrolRun, petrolSettings, type PetrolRun, type PetrolSettings } from '../model/petrol-run';

function on(run: PetrolRun, seconds: number) {
  for (let k = 0; k < 30 * seconds; k++) {
    run.advance(1 / 30);
  }
  return run.moment;
}

test('the big slow engine runs on each fuel system: it starts, idles slowly and gives its rated power', () => {
  const { speeds, begins, flywheel } = machines.big,
    fuels: Readonly<Record<string, Partial<PetrolSettings>>> = {
      injector: {},
      carburettor: {
        idleOwn: true,
        carburettor: { choke: 0.75, tap: true, pump: true, screw: begins.screw },
      },
      diesel: {
        diesel: {
          start: 10,
          startOwn: false,
          injection: 800,
          compression: begins.diesel_compression,
          glow: false,
          cold: false,
        },
      },
    };
  for (const [name, own] of Object.entries(fuels)) {
    let settings: PetrolSettings = {
      ...petrolSettings,
      machine: 'big',
      flywheel: flywheel.petrol,
      compression: begins.compression,
      load: 0,
      ...own,
    };
    const run = createPetrolRun(settings),
      set = (next: Partial<PetrolSettings>) => run.set((settings = { ...settings, ...next }));
    run.order('crank');
    on(run, 6);
    if (settings.carburettor) {
      set({ throttle: 0.15, carburettor: { ...settings.carburettor, choke: 0.3 } });
      on(run, 45);
      set({ throttle: 0, carburettor: { ...settings.carburettor!, choke: 0 } });
    }
    const idle = on(run, 45);
    expect(idle.state, name).toBe('running');
    expect(idle.rpm, name).toBeGreaterThan(100);
    expect(idle.rpm, name).toBeLessThan(230);
    set({ throttle: 0.75, hold: true, speed: speeds.full });
    // 12.7 kW at 370 turns a minute.
    expect(on(run, 15).reading.power, name).toBeGreaterThan(12.7);
    expect(run.moment.reading.power, name).toBeLessThan(21);
  }
});

test('the starter also brings the heaviest flywheels to life', () => {
  for (const name of ['small', 'big'] as const) {
    const { begins, desk, speeds } = machines[name],
      run = createPetrolRun({
        ...petrolSettings,
        machine: name,
        flywheel: desk.flywheel[1],
        compression: begins.compression,
        load: begins.load,
      });
    run.order('crank');
    const { state, rpm } = on(run, 25);
    expect(state, name).toBe('running');
    expect(rpm, name).toBeGreaterThan(0.6 * speeds.idle);
    expect(rpm, name).toBeLessThan(1.5 * speeds.idle);
  }
});

test('from full throttle the idle control catches either engine without a stall', () => {
  for (const name of ['small', 'big'] as const) {
    const { begins, flywheel, speeds } = machines[name],
      settings = {
        ...petrolSettings,
        machine: name,
        flywheel: flywheel.petrol,
        compression: begins.compression,
        load: begins.load,
      },
      run = createPetrolRun(settings);
    run.order('crank');
    on(run, 6);
    run.set({ ...settings, throttle: 1 });
    on(run, 8);
    run.set(settings);
    let lowest = Infinity;
    for (let k = 0; k < 20; k++) {
      lowest = Math.min(lowest, on(run, 1).rpm);
    }
    expect(run.moment.state, name).toBe('running');
    expect(lowest, name).toBeGreaterThan(0.7 * speeds.idle);
  }
});
