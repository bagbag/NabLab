/**
 * The pressure waves of one knocking cycle: the cycle is worked out again from where it began, up to where its rest ignites
 * by itself, and from there in the chamber seen from above (`model/petrol-knock.ts`). Some seconds of work.
 */
import { createDirectInjection } from './injection';
import { createPetrolEngine } from './petrol-engine';
import { createKnockField, knockCells } from './petrol-knock';
import type { PetrolSnapshot } from './petrol-run';
import { fitted } from './valve-train';

/** Seconds of the waves that are kept, and between two pictures of them. */
const span = 2e-3,
  apart = 2e-5,
  /** Seconds over which the ringing's strength is taken: a swing and a half. */
  swings = 2.5e-4,
  /** Seconds that gas shines after it has lit by itself: picked, so that the flash is seen. */
  shines = 6e-4;

/**
 * Pictures of the waves from where they begin on the circle of 4 pi, `apart` seconds each. Every picture has two numbers
 * for each of the 64 by 32 cells, row by row from the cut, columns from the inlet's side: `momentary`, the pressure off the
 * mean in bar and the flash, 1 where all of it has just burnt; `envelope`, how strongly it rings there, never negative, and
 * the flash.
 */
export type PetrolWaves = Readonly<{
  onset: number;
  apart: number;
  count: number;
  momentary: Float32Array<ArrayBuffer>;
  envelope: Float32Array<ArrayBuffer>;
}>;
export const petrolFieldWords = knockCells * (knockCells / 2) * 2;

/** None where the cycle does not ignite by itself after all. */
export function petrolWaves(from: PetrolSnapshot): PetrolWaves | undefined {
  const machine = fitted(from.machine, from.camshaft, from.weakSprings),
    direct = from.direct && createDirectInjection(machine, () => from.direct!.saved.set),
    engine = createPetrolEngine(from.hands, {}, undefined, machine, direct, from.line.boost?.kind),
    by = Math.PI / 360;
  if (from.direct) {
    direct!.load(from.direct.saved);
    Object.assign(engine.meter, from.direct.meter);
    Object.assign(engine.drew, from.direct.drew);
  }
  Object.assign(engine.gas, from.gas);
  engine.line.load(from.line);
  Object.assign(engine.inlet, from.inlet);
  Object.assign(engine.varies, from.varies);
  engine.valves.load(from.valves);
  engine.begin();
  while (!(engine.flame.lit && engine.rest.near[0]! >= 0.97)) {
    if (engine.angle > Math.PI) {
      return undefined;
    }
    engine.step(by);
  }
  const front = engine.flame.fast + engine.flame.slow,
    waves = createKnockField(engine, engine.gives(), () => front),
    count = Math.round(span / apart),
    momentary = new Float32Array(count * petrolFieldWords),
    envelope = new Float32Array(count * petrolFieldWords),
    rings = new Float64Array(petrolFieldWords / 2),
    keeps = Math.exp(-apart / swings),
    had = new Float64Array(petrolFieldWords / 2).fill(1),
    flash = new Float64Array(petrolFieldWords / 2),
    fades = Math.exp(-apart / shines),
    onset = (engine.angle + 4 * Math.PI) % (4 * Math.PI);
  for (let k = 0; k < count; k++) {
    while (waves.time < k * apart) {
      waves.step();
    }
    const { mean } = waves.sums(),
      pressure = waves.plain[3]!,
      burnt = waves.plain[4]!;
    for (let j = 0; j < knockCells / 2; j++) {
      for (let i = 0; i < knockCells; i++) {
        const c = waves.at(i, j),
          cell = j * knockCells + i,
          at = k * petrolFieldWords + 2 * cell;
        if (!waves.inside[c]) {
          continue;
        }
        const off = (pressure[c]! - mean) / 1e5;
        rings[cell] = Math.max(Math.abs(off), rings[cell]! * keeps);
        momentary[at] = off;
        envelope[at] = rings[cell]!;
        flash[cell] = Math.min(1, flash[cell]! * fades + Math.max(0, burnt[c]! - had[cell]!));
        had[cell] = burnt[c]!;
        momentary[at + 1] = envelope[at + 1] = flash[cell]!;
      }
    }
  }
  return { onset, apart, count, momentary, envelope };
}
