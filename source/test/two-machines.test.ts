import { describe, expect, it } from 'vite-plus/test';

import { stepRoomAir, stillAir } from '../model/room-air';
import {
  airNews,
  coldestWater,
  createMachineRoom,
  dewPoint,
  feltBy,
  floorWater,
  heatIn,
  machineKinds,
  machineRoom,
  machineSlice,
  settledRoom,
  stepAir,
  stepMachineRoom,
  stepMachines,
  type MachineKind,
  type RoomWeather,
} from '../model/two-machines';
import { createLoop } from '../runtime/machine-loop';

const winter = { heating: true, outside: -5, wanted: 21, sun: 0, moisture: 6 } as const,
  summer = { heating: false, outside: 33, wanted: 25, sun: 0.5, moisture: 11 } as const;
/** A room on a coarse grid that has run for so many seconds. */
function ran(weather: RoomWeather, from: number, seconds: number, nx = 24) {
  const room = createMachineRoom(from, weather, { nx });
  stepMachineRoom(room, weather, seconds);
  return room;
}
const seasons = [
  ['winter', winter, 20],
  ['summer', summer, 26],
] as const;

describe('room air', () => {
  it('blows like a plane jet and keeps its heat to the last bit that 32-bit numbers hold', () => {
    const air = stillAir(5.8, 3.1, 73, 20),
      flow = 0.035,
      speed = 4,
      row = 19;
    for (let k = 0; k < 160; k++) {
      stepRoomAir(
        air,
        0.05,
        [{ cell: row * air.nx + 2, flow, celsius: 20, across: speed, up: 0 }],
        [{ cell: row * air.nx + air.nx - 1, flow }],
      );
    }
    // 2.4·√(M/x) a metre from the mouth, as for any turbulent plane jet.
    const at = Math.round(1 / air.cell) + 3,
      fastest = Math.max(...Array.from({ length: air.ny }, (_, y) => air.across[y * (air.nx + 1) + at]));
    expect(fastest / (2.4 * Math.sqrt(flow * speed))).toBeGreaterThan(0.6);
    expect(fastest / (2.4 * Math.sqrt(flow * speed))).toBeLessThan(1.7);
    expect(Math.max(...air.celsius.map((celsius) => Math.abs(celsius - 20)))).toBeLessThan(0.01);
  });
});

/** Kelvin from the ankles to the head of a person who stands there. */
function between(runs: MachineKind) {
  const { head, ankles } = feltBy(ran({ ...winter, runs }, 20, 120, 18));
  return head - ankles;
}

describe('a room with two machines', () => {
  it('opens at rest: hardly any warmer or colder within half a minute', () => {
    for (const weather of [winter, summer]) {
      const room = settledRoom(weather),
        before = feltBy(room);
      expect(Math.abs(before.felt - weather.wanted)).toBeGreaterThan(1);
      // The card says so: the air at the feet is the colder one.
      expect(before.ankles).toBeLessThan(before.head);
      stepMachineRoom(room, weather, 30);
      const after = feltBy(room);
      for (const place of ['felt', 'ankles', 'head'] as const) {
        expect(Math.abs(after[place] - before[place])).toBeLessThan(0.5);
      }
    }
  });

  it('stays calm when the air tells how warm it is two seconds late', () => {
    // On the graphics chip a few frames pass, each with fifteen slices while hours go by.
    for (const [weather, runs] of [
      [winter, 'unit'],
      [summer, 'unit'],
      [winter, 'floor'],
    ] as const) {
      const [prompt, late] = [settledRoom(weather), settledRoom(weather)],
        told = Array.from({ length: 45 }, () => airNews(late.air));
      stepMachineRoom(prompt, { ...weather, runs }, 60);
      for (let k = 0; k < 60 / machineSlice; k++) {
        told.push(airNews(late.air));
        stepAir(
          late.air,
          stepMachines(late, { ...weather, runs }, told.shift()!, machineSlice),
          machineSlice,
        );
      }
      expect(Math.abs(feltBy(late).felt - feltBy(prompt).felt)).toBeLessThan(0.4);
      expect(Math.abs(feltBy(late).mean - feltBy(prompt).mean)).toBeLessThan(0.6);
    }
  });

  it('never sends colder water into the floor than it may', () => {
    for (const moisture of [11, 16]) {
      const weather = { ...summer, moisture, runs: 'floor' } as const,
        room = createMachineRoom(27, weather, { nx: 12 }),
        least = coldestWater(weather);
      let coldest = 99;
      for (let k = 0; k < 1500; k++) {
        stepMachineRoom(room, weather, 0.05);
        coldest = Math.min(coldest, floorWater(room, weather).supply);
      }
      expect(coldest).toBeGreaterThan(least - 0.01);
      expect(coldest).toBeLessThan(least + 1.5);
    }
  });

  it('gives through its floor what a real one gives, as fast', () => {
    // Ning, Schiavon and Bauman (2015), table 2: 81.6 W/m² after a time constant of 66 minutes, here seconds.
    const weather = { ...winter, outside: 20, wanted: 20 },
      room = createMachineRoom(20, weather, { nx: 12 }),
      seen: number[] = [];
    for (let k = 0; k < 3000; k++) {
      // Water held at 35 °C, as it is in the published case.
      room.water = 35;
      stepMachineRoom(room, weather, 0.1);
      for (const name of ['ceiling', 'left', 'right', 'glass', 'sides'] as const) {
        room.surface[name] = 20;
      }
      room.air.celsius.fill(20);
      seen.push(room.surface.floor);
    }
    const watts = (1000 * room.flows.toFloor) / (machineRoom.width * machineRoom.depth),
      after = seen.findIndex((celsius) => celsius - 20 > 0.632 * (seen[seen.length - 1] - 20));
    expect(Math.abs(watts - 81.6)).toBeLessThan(8);
    expect(Math.abs(after / 10 - 66)).toBeLessThan(10);
  });

  it.each(
    seasons.flatMap(([season, weather, from]) =>
      machineKinds.map((runs) => ({ season, runs, weather, from })),
    ),
  )('loses no heat in $season with the $runs', ({ weather, runs, from }) => {
    const room = createMachineRoom(from, weather, { nx: 24 }),
      before = heatIn(room);
    stepMachineRoom(room, { ...weather, runs }, 20);
    const { came, lost } = room.sums;
    expect(Math.abs(came)).toBeGreaterThan(5);
    expect(Math.abs(heatIn(room) - before - (came - lost))).toBeLessThan(0.02 * (Math.abs(came) + lost));
  });

  it.each(
    seasons.flatMap(([season, weather, from]) =>
      machineKinds.map((runs) => ({ season, runs, weather, from })),
    ),
  )('shows energy and propane of the $runs in $season as they are', ({ weather, runs, from }) => {
    const room = createMachineRoom(from, weather, { nx: 12 }),
      machine = room.machine[runs],
      loop = createLoop(runs, machine);
    let kept = 0,
      moved = 0,
      given = 0,
      brought = 0;
    for (let k = 0; k < 1200; k++) {
      stepMachineRoom(room, { ...weather, runs }, 0.05);
      loop.advance(room.reading!, 0.05);
      if (k >= 600) {
        const { machine: gives, moist, electric, outdoors, brings } = room.flows;
        // What comes from outdoors and the socket goes into the room; while it cools it goes the other way round.
        kept += outdoors + electric - gives - moist;
        moved += Math.abs(outdoors) + electric;
        given += gives + moist;
        brought += brings;
      }
    }
    expect(Math.abs(kept) / moved).toBeLessThan(0.1);
    // The COP's heat: over half a minute metal keeps little of it.
    expect(Math.abs(brought / given - 1)).toBeLessThan(0.15);
    // As many parcels outdoors as propane, within a tenth of all.
    const parcels = loop.specks.length / 8,
      outdoors = Array.from({ length: parcels }, (_, n) => loop.placeOf(n)).filter((at) => at < 16).length;
    expect(
      Math.abs(outdoors / parcels - machine.outdoor.mass / (machine.outdoor.mass + machine.indoor.mass)),
    ).toBeLessThan(0.1);
    expect(loop.specks.every(Number.isFinite)).toBe(true);
  });

  it('leaves the feet cold under warm air, not on a warm floor', () => {
    expect(between('unit')).toBeGreaterThan(between('floor') + 1);
  });

  it('keeps the floor dry in damp air', () => {
    const damp = { ...summer, moisture: 16, runs: 'floor' } as const,
      dew = dewPoint(damp.moisture);
    expect(dew).toBeGreaterThan(machineRoom.coldestWater);
    const room = ran(damp, 27, 150, 12);
    expect(room.surface.floor).toBeGreaterThan(dew);
    expect(coldestWater(damp)).toBeGreaterThan(coldestWater(summer));
  });
});
