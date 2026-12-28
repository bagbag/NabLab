import type { FiremanHands } from './loco-boiler';

/** Everything that hands do on the engine. */
export type LocoHands = FiremanHands & {
  /** 0 to 1, the lever -1 to 1. */
  throttle: number;
  lever: number;
  brake: number;
  sand: number;
  /** Cocks at the cylinders' ends. */
  drains: number;
};
/** What the crew sees from its place. */
export type LocoSight = Readonly<{
  /** s since the start. */
  time: number;
  /** m/s of the train, and how much faster the wheels' rims are. */
  speed: number;
  slip: number;
  /** Rise per metre now, and a train's length further on. */
  slope: number;
  ahead: number;
  /** m gone since the start. */
  gone: number;
  bar: number;
  level: number;
  /** kg of coal on the grate. */
  coal: number;
  draught: number;
  /** Water blown out of the cylinders, kg a second. */
  wet: number;
}>;

/** The crew's rules, simple enough to follow by hand. All of it is set. */
export const locoRules = { speed: 4.1, climbs: 0.004, calls: 1.2 } as const;

/** Driver and fireman. Each remembers only what it is about. */
export function createLocoCrew() {
  const mind = { eased: 0, feeds: false, shovels: 0 };
  return {
    mind,
    /** Long pushes to start, shorter ones once it runs; ease off and sand when the wheels slip; brake downhill. */
    drive(seconds: number, { time, speed, slip, slope, ahead, gone, wet }: LocoSight): Partial<LocoHands> {
      mind.eased = slip > 0.9 ? 1 : Math.max(0, mind.eased - seconds / 2);
      const short = locoRules.speed - speed,
        downhill = slope < -locoRules.climbs && short < 0.6,
        climbs = slope > locoRules.climbs || ahead > locoRules.climbs;
      return {
        lever: Math.max(0.4, Math.min(1, 0.45 + 0.35 * short + (climbs ? 0.12 : 0))),
        throttle: downhill ? 0 : Math.max(0, Math.min(0.6, short + 0.3)) * (1 - 0.85 * mind.eased),
        brake: Math.max(0, Math.min(1, -0.8 * short - 0.1)),
        sand: mind.eased > 0 ? 1 : 0,
        drains: gone < 5 || wet > 0.1 ? 1 : 0,
        // One long call before it moves off.
        whistle: time < locoRules.calls ? 1 : 0,
      };
    },
    /** A thick fire for the climb, water early and before the top, air shut when the pressure is high. Returns true to throw a shovel on. */
    fire(seconds: number, hands: Partial<LocoHands>, { slope, ahead, bar, level, coal, draught }: LocoSight) {
      const climbs = slope > locoRules.climbs || ahead > locoRules.climbs;
      mind.feeds = mind.feeds
        ? level < 0.8 && (bar > 11.2 || level < 0.45)
        : level < 0.4 || (level < 0.7 && bar > 12.1);
      Object.assign(hands, {
        injector: mind.feeds ? 1 : 0,
        damper: Math.max(0, Math.min(1, (12.9 - bar) / 0.3)),
        blower: draught < 0.6 && bar < 12.1 ? 1 : 0,
      });
      mind.shovels = Math.max(0, mind.shovels - seconds);
      if (coal < (climbs ? 45 : 32) && bar < 12.8 && mind.shovels === 0) {
        mind.shovels = 6;
        return true;
      }
      return false;
    },
  };
}
