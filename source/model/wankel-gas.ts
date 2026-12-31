/**
 * What the Wankel tells of the moment it shows (model/gas-asks.ts): the shaft's angle, which moves the rotor, and for each
 * chamber what passes its ports, its gas and where it burns.
 */
import { wankel } from './engine-machine';
import { createGasAsks, outside, type Teller } from './gas-asks';
import { petrol } from './petrol-engine';
import type { ShownChamber } from './petrol-shown';

const { PI, min, max } = Math,
  calm = { reach: 0, speed: 0, widens: 0, drives: 0 };

/** All but burnt out, it burns from end to end. */
export const flameIn = ({ burnt, from, to }: ShownChamber) =>
  burnt > 0.93 ? ([0, 1] as const) : ([from, to] as const);

const rotary: Teller = (shown) => {
  const { angle, hands, pipes } = shown,
    thin = min(1.5, pipes.denseIn / outside),
    thinOut = max(0.15, min(1.5, pipes.denseOut / outside));
  return {
    angle,
    turn: 6 * PI,
    jump: 1.5,
    // Nobody could see single strokes.
    smeared: shown.blur > 0.5,
    through: shown.through,
    // The housing's width, in dm².
    deep: 2 * 10 * wankel.width,
    thin,
    thinOut,
    mouth: thin,
    dense: [1, thin, thinOut],
    chambers: shown.rotary!.chambers.map((one) => {
      const fire = flameIn(one);
      return {
        pressure: one.pressure,
        gamma: petrol.fresh.gamma,
        intake: one.intake,
        exhaust: one.exhaust,
        burnt: 1 - one.fresh,
        burns: fire[1] > fire[0],
        had: one.burnt,
        fire: () => fire,
        dense: one.pressure / 287 / one.heat / outside,
        heat: max(one.hot, one.heat),
      };
    }),
    comes: pipes.mouth,
    passes: pipes.throttle,
    onward: pipes.onward,
    crown: angle,
    liftIn: 0,
    liftOut: 0,
    plate: 0.12 + 1.4 * hands.throttle,
    jet: calm,
    soot: 0,
    bang: 0,
    sprays: 0,
    idles: 0,
    pumps: 0,
    choke: 0,
  };
};
export const createWankelGas = () => createGasAsks(rotary);
