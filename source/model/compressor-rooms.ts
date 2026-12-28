import type { HeatPumpReading } from './heat-pump';
import { cutaway } from './heat-pump-scene';

/**
 * What moves in a compressor, by its turn from the start on: the picture's metal (fields/field-heat-pump.wgsl) and what
 * the gas in it runs into (runtime/compressor-metal.ts) both follow from here. Lengths are the compressor's own, from
 * its middle.
 */
const { chamber } = cutaway.compressor;
const full = 2 * Math.PI;
/** A crank and the cylinder to the right of it, from the housing's middle; `head` is where the cylinder ends: both pipes come in behind it, through a port each, so far from the middle. */
export const cylinder = {
  crank: -66,
  throw: 24,
  rod: 58,
  crown: 10,
  head: 30,
  half: 57,
  port: [12, 38],
} as const;
/** Two spirals, each wound off a circle of radius `base` between these angles; one circles in the other without turning. `port` is the hole in the middle that the gas leaves by. */
export const spirals = { base: 4, wall: 4.5, first: 2.95, last: 22.8, port: 12 } as const;
/** How deep the groove is that leads the last gas of a rolling piston to the outlet, and how wide the chamber is where it is wider than usual: the circling spiral needs the room. */
export const grooveDepth = 6;
export const chamberAt = { rolling: chamber, piston: chamber, scroll: chamber + 10, turbo: chamber } as const;
/** The wheel's eye and rim, how far its blades lean back, and the housing round it that widens to the outlet. */
export const wheel = { eye: 17, rim: 58, blades: 9, lean: 0.9, housing: [79, 97], outlet: -0.7 } as const;
/**
 * Where a second stream of gas comes into a compressor, once the room there has closed. A rolling piston's runs in its housing, so
 * far out, to a hole in the chamber's wall that the piston passes only at the end of the turn. A scroll's runs behind the
 * plate to a hole for each room of a pair.
 */
export const injectionPorts = {
  /** Where the pipe comes to the housing. */
  from: [-91, -94],
  rolling: { enters: -84, round: 114, angle: 1.528 * Math.PI, half: 5.5 },
  scroll: [
    [-34, -21.5],
    [33, 21.5],
  ],
} as const;

/** The gas before and behind the compressor, and how much denser it leaves. */
export function roomGas({ evaporator, condenser, discharge, suctionDensity, compressor }: HeatPumpReading) {
  const tight = Math.max(1.001, discharge.density / suctionDensity);
  return {
    kind: compressor,
    low: evaporator.pressure,
    high: Math.max(evaporator.pressure, condenser.pressure),
    suction: evaporator.pipes.compressor.temperature,
    discharge: discharge.temperature,
    tight,
  };
}
/** The piston's crown at a turn, from the housing's middle; it is nearest to the head at 0. */
export function crownAt(turn: number) {
  const angle = full * turn,
    { crank, throw: arm, rod, crown } = cylinder;
  return crank + arm * Math.cos(angle) + Math.sqrt(rod ** 2 - (arm * Math.sin(angle)) ** 2) + crown;
}
/** The angle that the circling spiral has come to: its rooms move inwards. */
export const circledTo = (turns: number) => -full * (turns % 1);
