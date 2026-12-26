import { gasGamma } from './grid-field';

export type Primitive = readonly [rho: number, u: number, v: number, p: number];

/**
 * The exact solution of a Riemann problem for γ = 1.4 (Toro, ch. 4): Newton on the star pressure, then the wave pattern.
 * `at` gives the state at x/t = s, `speeds` a left fan's two ends, the contact and the right shock.
 */
export function exactRiemann(left: Primitive, right: Primitive) {
  const g = gasGamma,
    [rl, ul, , pl] = left,
    [rr, ur, , pr] = right,
    cl = Math.sqrt((g * pl) / rl),
    cr = Math.sqrt((g * pr) / rr);
  const branch = (p: number, rho: number, pk: number, c: number): [number, number] => {
    if (p > pk) {
      const a = 2 / ((g + 1) * rho),
        b = ((g - 1) / (g + 1)) * pk,
        root = Math.sqrt(a / (p + b));
      return [(p - pk) * root, root * (1 - (p - pk) / (2 * (b + p)))];
    }
    const ratio = p / pk;
    return [
      ((2 * c) / (g - 1)) * (ratio ** ((g - 1) / (2 * g)) - 1),
      (1 / (rho * c)) * ratio ** (-(g + 1) / (2 * g)),
    ];
  };
  let star = 0.5 * (pl + pr);
  for (let k = 0; k < 50; k++) {
    const [fl, dl] = branch(star, rl, pl, cl),
      [fr, dr] = branch(star, rr, pr, cr);
    star = Math.max(1e-9, star - (fl + fr + ur - ul) / (dl + dr));
  }
  const [fl] = branch(star, rl, pl, cl),
    [fr] = branch(star, rr, pr, cr),
    um = 0.5 * (ul + ur) + 0.5 * (fr - fl),
    behindShock = (rho: number, p: number) => {
      const ratio = star / p,
        k = (g - 1) / (g + 1);
      return rho * ((ratio + k) / (k * ratio + 1));
    },
    head = ul - cl,
    tail = um - cl * (star / pl) ** ((g - 1) / (2 * g)),
    shock = ur + cr * Math.sqrt(((g + 1) / (2 * g)) * (star / pr) + (g - 1) / (2 * g)),
    starLeft = star > pl ? behindShock(rl, pl) : rl * (star / pl) ** (1 / g),
    starRight = behindShock(rr, pr);
  return {
    star: { pressure: star, left: starLeft, right: starRight },
    speeds: { head, tail, contact: um, shock },
    at(s: number): Primitive {
      if (s <= um) {
        if (star > pl) {
          const front = ul - cl * Math.sqrt(((g + 1) / (2 * g)) * (star / pl) + (g - 1) / (2 * g));
          return s <= front ? left : [starLeft, um, 0, star];
        }
        if (s <= head) {
          return left;
        }
        if (s >= tail) {
          return [starLeft, um, 0, star];
        }
        const u = (2 / (g + 1)) * (cl + ((g - 1) / 2) * ul + s),
          c = (2 / (g + 1)) * (cl + ((g - 1) / 2) * (ul - s));
        return [rl * (c / cl) ** (2 / (g - 1)), u, 0, pl * (c / cl) ** ((2 * g) / (g - 1))];
      }
      if (star > pr) {
        return s >= shock ? right : [starRight, um, 0, star];
      }
      throw Error('only a right shock is needed here');
    },
  };
}
