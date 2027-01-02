/**
 * What the Wankel tells of the moment it shows (model/gas-asks.ts): the shaft's angle, which moves the rotor, and for each
 * chamber what passes its ports, its gas and where it burns.
 */
import { wankel } from './engine-machine';
import { boostTold, createGasAsks, outside, type Teller } from './gas-asks';
import { petrol } from './petrol-engine';
import { portShare } from './wankel-geometry';

const { PI, min, max } = Math,
  calm = { reach: 0, speed: 0, widens: 0, drives: 0 };

const rotary: Teller = (shown) => {
  const { angle, hands, pipes } = shown,
    thin = min(shown.boost ? 3 : 1.5, pipes.denseIn / outside),
    thinOut = max(0.15, min(1.5, pipes.denseOut / outside)),
    smeared = shown.blur > 0.5,
    /** The share that each chamber has of what its port is open to. */
    open = (port: Parameters<typeof portShare>[1]) => {
      const all = [0, 1, 2].map((k) => portShare(angle + 2 * PI * k, port)),
        sum = all.reduce((a, b) => a + b);
      return all.map((one) => one / sum);
    },
    // With a turbo the gas begins and ends far from the ports: it only streams where a chamber at the port takes it. (The
    // pipes alone stream from edge to edge.)
    through =
      smeared && shown.boost ? { in: open(wankel.ports.intake), out: open(wankel.ports.exhaust) } : undefined;
  return {
    angle,
    turn: 6 * PI,
    jump: 1.5,
    // Nobody could see single strokes.
    smeared,
    through: shown.through,
    // The housing's width, in dm².
    deep: 2 * 10 * wankel.width,
    thin,
    thinOut,
    mouth: thin,
    dense: [shown.boost ? pipes.denseCharge / outside : 1, thin, thinOut],
    chambers: shown.rotary!.chambers.map((one, k) => ({
      through: through && { in: through.in[k]!, out: through.out[k]! },
      pressure: one.pressure,
      gamma: petrol.fresh.gamma,
      intake: one.intake,
      exhaust: one.exhaust,
      burnt: 1 - one.fresh,
      burns: one.to > one.from,
      had: one.burnt,
      dense: one.pressure / 287 / one.heat / outside,
      heat: max(one.hot, one.heat),
    })),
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
    ...boostTold(shown),
  };
};
export const createWankelGas = () => createGasAsks(rotary);
