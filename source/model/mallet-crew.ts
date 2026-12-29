import type { MalletFireHands } from './mallet-boiler';

/** Everything that hands do on the Mallet; the first of each pair is for the rear wheels. */
export type MalletHands = MalletFireHands & {
  throttle: number;
  /** -1 to 1, of both units; `front` is what the front one has beside that, an experiment. */
  lever: number;
  front: number;
  brake: number;
  sandRear: number;
  sandFront: number;
  drains: number;
  /** 0 or 1: all four cylinders take live steam. */
  boost: number;
  /** 0 or 1: the smoke goes round the superheater's loops. */
  superheat: number;
};
export type MalletSight = Readonly<{
  time: number;
  speed: number;
  /** m/s that each unit's rims run faster than the train. */
  slips: readonly number[];
  slope: number;
  /** Of the rail ahead of the engine. */
  ahead: number;
  gone: number;
  bar: number;
  level: number;
  coal: number;
  burns: number;
  /** kg of water behind the pistons. */
  wet: number;
  /** N along the rail: what the steam pushes now, what hill and rolling ask, and what the brake holds at its most. */
  pushes: number;
  asks: number;
  holds: number;
}>;
/** The crew's rules, all set. */
export const malletRules = {
  /** m/s that it takes up on the level and down the hill. */
  speed: 5.5,
  climbs: 0.004,
  calls: 1.5,
  /** m/s below which it takes boost on the climb, with sand under all wheels, and at which it goes back. */
  crawls: 2,
  runs: 3.2,
  /** m/s of slip at which it shuts the steam until they grip: half of it would keep them spinning. */
  spins: 2,
  /** m/s below which the brake holds on the climb what the steam does not yet push, and so many times that. */
  stands: 0.3,
  spare: 1.1,
  /** kg of coal on the grate. */
  bed: 260,
} as const;

export function createMalletCrew() {
  const mind = { eased: [0, 0], sands: [false, false], feeds: false, slow: 0, boost: false };
  return {
    mind,
    /** Not below a lever of 0.55: the rear's steam would find no room in front and lift the relief valves. Regulator wide and the lever long while it is slow, then shorter; eases off and sands whichever slips. */
    drive(seconds: number, sight: MalletSight): Partial<MalletHands> {
      const { time, speed, slips, slope, ahead, gone, wet, bar, pushes, asks, holds } = sight,
        its = malletRules,
        short = its.speed - speed,
        climbs = slope > its.climbs || ahead > its.climbs,
        downhill = slope < -its.climbs,
        stands = slope > its.climbs && speed < its.stands;
      for (let u = 0; u < 2; u++) {
        mind.eased[u] = slips[u] > 0.6 ? 1 : Math.max(0, mind.eased[u] - seconds / 4);
        mind.sands[u] = mind.eased[u] > 0 || mind.boost;
      }
      // What it stands or crawls on for a while in full gear needs boost, as long as the boiler has it.
      mind.slow = speed < its.crawls && time > its.calls + 4 && climbs ? mind.slow + seconds : 0;
      mind.boost = mind.boost ? speed < its.runs && bar > 10 : stands || mind.slow > 2;
      const eased = Math.max(...mind.eased);
      return {
        lever: Math.max(0.55, Math.min(1, climbs ? 1.25 - 0.09 * speed : 0.35 + 0.3 * short)),
        front: 0,
        throttle:
          time < its.calls ||
          (downhill && short < 0.6) ||
          (stands && speed < -0.05) ||
          Math.max(...slips) > its.spins
            ? 0
            : Math.max(0, Math.min(1, climbs ? 1 : short + 0.3)) * (1 - 0.5 * eased),
        // On the climb it lets go only as far as the steam takes over, and stops a train that runs back.
        brake: Math.max(
          0,
          Math.min(
            1,
            !climbs
              ? -0.6 * short - 0.1
              : !stands
                ? 0
                : speed < -0.05
                  ? 1
                  : (its.spare * asks - pushes) / holds,
          ),
        ),
        sandRear: mind.sands[0] ? 1 : 0,
        sandFront: mind.sands[1] ? 1 : 0,
        drains: gone < 6 || wet > 6 ? 1 : 0,
        whistle: time < its.calls ? 1 : 0,
        boost: mind.boost ? 1 : 0,
        superheat: 1,
      };
    },
    fire(hands: Partial<MalletHands>, { slope, ahead, bar, level, coal, burns }: MalletSight) {
      const climbs = slope > malletRules.climbs || ahead > malletRules.climbs;
      // On the climb the water stands higher at the glass, and the fire is needed for the steam.
      mind.feeds = mind.feeds
        ? level < 0.6 && (bar > 13.5 || level < 0.1)
        : level < (climbs ? 0.2 : 0.35) || (bar > 15.3 && level < 0.55);
      Object.assign(hands, {
        injector: mind.feeds && level < 0.9 ? 1 : 0,
        damper: Math.max(0, Math.min(1, (15.6 - bar) / 0.3)),
        blower: burns < 0.35 && bar < 14.8 ? 1 : 0,
        stoker: Math.max(0, Math.min(1, (malletRules.bed - coal) / 60)),
      });
    },
  };
}
