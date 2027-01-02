/**
 * Petrol sprayed into the intake: a part of it wets the wall and comes later (Aquino 1981), and of a cold pipe only the
 * light parts evaporate. For the carburettor and the port injector, each with its own numbers. kg and s.
 */
export type WallWetting = Readonly<{
  /** Share of the petrol that wets the wall and s in which it dries there, on a warm and on a cold pipe. */
  warm: Readonly<{ share: number; dries: number }>;
  cold: Readonly<{ share: number; dries: number }>;
}>;
export const wallFilm = {
  /** Of the petrol in the pipe, the share whose vapour burns while all is cold: its light parts (set). */
  volatile: 0.4,
  /** The most kg of petrol that stays on the wall, the rest runs off; and as mist by the pipe's gas, the rest falls on
   * the wall (set). */
  holds: { wall: 2e-3, mist: 0.4 },
} as const;

/** The share of the petrol that evaporates, by how warm the pipe is (0 to 1). */
export const evaporates = (warmth: number) => wallFilm.volatile + warmth * (1 - wallFilm.volatile);

/**
 * On by some s: `gives` kg/s of petrol come into the pipe, which holds `holds` kg of gas, of which `gone` kg/s go on
 * into the cylinder. `pipe` keeps kg on the wall, and as vapour and mist. `most` scales what the wall holds. `back`: kg of
 * petrol by kg of air in what comes back out of the cylinder; without it, that is as what the pipe holds.
 */
export function wetsWall(
  pipe: { film: number; mist: number },
  wetting: WallWetting,
  seconds: number,
  gives: number,
  gone: number,
  holds: number,
  warmth: number,
  most: number,
  back?: number,
) {
  const on = (name: 'share' | 'dries') =>
      wetting.cold[name] + warmth * (wetting.warm[name] - wetting.cold[name]),
    dries = pipe.film * (1 - Math.exp(-seconds / on('dries')));
  pipe.film += on('share') * gives * seconds - dries;
  pipe.mist += (1 - on('share')) * gives * seconds + dries;
  pipe.mist -=
    gone < 0 && back !== undefined
      ? (gone * seconds * back) / (1 + back)
      : Math.min(pipe.mist, (pipe.mist * gone * seconds) / holds);
  const rains = Math.max(0, pipe.mist - wallFilm.holds.mist * holds);
  pipe.mist -= rains;
  pipe.film = Math.min(most * wallFilm.holds.wall, pipe.film + rains);
}
