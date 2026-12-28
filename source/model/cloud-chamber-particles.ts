/** Charged particles and gamma rays through the air of a cloud chamber and a plate that stands in it. A particle crosses
 * the chamber in nanoseconds, so each is worked out at once, in three dimensions, and leaves only a list of the ions on
 * its way. Lengths in cm, energies in MeV, masses in g, the field in tesla and upright. */

export type Vector = readonly [x: number, y: number, z: number];
export type ParticleKind = 'alpha' | 'electron' | 'positron' | 'muon';
export type PlateMaterial = 'paper' | 'aluminium' | 'lead';
export type Plate = Readonly<{
  material: PlateMaterial;
  /** Middle of the plate, its length and thickness, and the angle of its thin side to x, in radians. */
  x: number;
  y: number;
  length: number;
  thickness: number;
  angle: number;
}>;
export type ParticleWorld = Readonly<{
  /** Width, depth and height; a particle ends where it leaves. */
  size: Vector;
  airDensity: number;
  field: number;
  plates?: readonly Plate[];
}>;
export type Random = () => number;
/** `pairs` ion pairs at a place. */
export type IonSink = (x: number, y: number, z: number, pairs: number, kind: ParticleKind) => void;
export type TrackEnd = Readonly<{
  at: Vector;
  direction: Vector;
  energy: number;
  /** Way flown. */
  path: number;
}>;

const electronMass = 0.510999;
const masses = { alpha: 3727.379, electron: electronMass, positron: electronMass, muon: 105.658 } as const;
const charges = { alpha: 2, electron: -1, positron: 1, muon: 1 } as const;
/** 4π N_A r_e² m c², in MeV cm²/g. */
const bethe = 0.307075;
const avogadro = 6.02214e23;
/** e² in MeV cm. */
const chargeSquared = 1.43996e-13;
/** Energy per ion pair in air, in MeV: ICRU report 31. */
const pairEnergy = 33.85e-6;
const alphaPairEnergy = 35.08e-6;
/** Electrons knocked out with more than this fly on by themselves (2 mm in the cold air). Set. */
const knockEnergy = 0.01;
/** Slower than this a particle stops where it is: an electron flies 0.1 mm more, an alpha less. Set. */
const stopEnergy = { alpha: 0.02, electron: 0.002, positron: 0.002, muon: 0.02 } as const;
/** Deflections with 1 − cos above this (8°) are single hits, the rest add up to a smooth bend. Set. */
const hardHit = 0.01;

type Matter = Readonly<{
  /** Protons and nucleons of the atom that stands for it, and grams per cm² in a radiation length. */
  protons: number;
  nucleons: number;
  excitation: number;
  radiation: number;
  /** Sternheimer's numbers for the density effect: C, X0, X1, a, m. */
  dense: readonly [number, number, number, number, number];
  /** Measured stopping power for alphas at `alphaEnergies`, NIST ASTAR, in MeV cm²/g. */
  alpha: readonly number[];
}>;
const alphaEnergies = [0.01, 0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 6, 8];
const matter: Readonly<Record<'air' | PlateMaterial, Matter>> = {
  air: {
    protons: 7.31,
    nucleons: 14.64,
    excitation: 85.7e-6,
    radiation: 36.62,
    dense: [10.5961, 1.7418, 4.2759, 0.10914, 3.3994],
    alpha: [362.5, 731, 1031, 1582, 1964, 2016, 1924, 1626, 1383, 1072, 886.5, 761.2, 670, 545.6],
  },
  // Alphas as in acrylic glass, which has nearly the same atoms.
  paper: {
    protons: 6.6,
    nucleons: 12.45,
    excitation: 77.6e-6,
    radiation: 41,
    dense: [3.3, 0.18, 2.8, 0.11, 3.3],
    alpha: [483, 937.5, 1301, 1932, 2305, 2306, 2176, 1849, 1576, 1218, 1004, 860.8, 756.8, 614.6],
  },
  aluminium: {
    protons: 13,
    nucleons: 26.98,
    excitation: 166e-6,
    radiation: 24.01,
    dense: [4.2395, 0.1708, 3.0127, 0.08024, 3.6345],
    alpha: [279, 644.4, 905.6, 1200, 1300, 1281, 1226, 1100, 985.9, 821.7, 699.1, 605.3, 536.1, 440.1],
  },
  lead: {
    protons: 82,
    nucleons: 207.2,
    excitation: 823e-6,
    radiation: 6.37,
    dense: [6.2018, 0.3776, 3.8073, 0.09359, 3.1608],
    alpha: [66.18, 141.6, 198.3, 302.5, 382, 404.1, 401.8, 381, 349.1, 294, 258.6, 233.1, 213.4, 184.6],
  },
};
export const plateDensity: Readonly<Record<PlateMaterial, number>> = {
  paper: 0.8,
  aluminium: 2.699,
  lead: 11.35,
};

const momentum = (energy: number, mass: number) => Math.sqrt(energy * (energy + 2 * mass));

function densityEffect(momentumOverMass: number, [c, x0, x1, a, m]: Matter['dense']) {
  const x = Math.log10(momentumOverMass);
  return x < x0 ? 0 : 2 * Math.LN10 * x - c + (x < x1 ? a * (x1 - x) ** m : 0);
}

/** Energy lost to the atoms' electrons and to X-rays, in MeV cm²/g. */
export function stoppingPower(kind: ParticleKind, energy: number, material: 'air' | PlateMaterial) {
  const m = matter[material];
  if (kind === 'alpha') {
    let n = 1;
    while (n < alphaEnergies.length - 1 && alphaEnergies[n] < energy) {
      n++;
    }
    const share = Math.log(energy / alphaEnergies[n - 1]) / Math.log(alphaEnergies[n] / alphaEnergies[n - 1]);
    return m.alpha[n - 1] * (m.alpha[n] / m.alpha[n - 1]) ** share;
  }
  const mass = masses[kind],
    tau = energy / mass,
    gamma = tau + 1,
    beta2 = 1 - 1 / (gamma * gamma),
    strength = (bethe * m.protons) / m.nucleons / beta2,
    dense = densityEffect(Math.sqrt(tau * (tau + 2)), m.dense);
  if (kind === 'muon') {
    const most = heaviestKnock(energy, mass);
    return (
      strength *
      (0.5 * Math.log((2 * electronMass * beta2 * gamma * gamma * most) / m.excitation ** 2) -
        beta2 -
        dense / 2)
    );
  }
  // Berger and Seltzer, also for positrons, which lose 1 to 3% less. X-rays carry off about 0.82 T per radiation length.
  const f = 1 - beta2 + ((tau * tau) / 8 - (2 * tau + 1) * Math.LN2) / (gamma * gamma);
  return (
    (strength / 2) *
      (Math.log((tau * tau * (tau + 2)) / (2 * (m.excitation / electronMass) ** 2)) + f - dense) +
    (0.82 * energy) / m.radiation
  );
}

/** The most energy a heavy particle can hand to one electron. */
function heaviestKnock(energy: number, mass: number) {
  const gamma = energy / mass + 1,
    ratio = electronMass / mass;
  return (2 * electronMass * (gamma * gamma - 1)) / (1 + 2 * gamma * ratio + ratio * ratio);
}

/** Radius of the circle on which a particle flies across a field, in cm. */
export function bendRadius(kind: ParticleKind, energy: number, field: number) {
  return momentum(energy, masses[kind]) / (2.99792 * Math.abs(charges[kind]) * field);
}

export function normal(random: Random) {
  return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
}
function poisson(mean: number, random: Random) {
  if (mean > 30) {
    return Math.max(0, Math.round(mean + Math.sqrt(mean) * normal(random)));
  }
  let n = 0;
  for (let left = Math.exp(-mean), p = random(); p > left; p *= random()) {
    n++;
  }
  return n;
}
const exponential = (random: Random) => -Math.log(1 - random());

/** Turns a direction off its way by an angle, to a random side. */
function turned([x, y, z]: Vector, cosine: number, random: Random, side = 2 * Math.PI * random()): Vector {
  const sine = Math.sqrt(Math.max(0, 1 - cosine * cosine)),
    a = sine * Math.cos(side),
    b = sine * Math.sin(side),
    flat = Math.hypot(x, y);
  if (flat < 1e-6) {
    return [a, b, Math.sign(z) * cosine];
  }
  const turnedTo = [
      x * cosine + (a * x * z - b * y) / flat,
      y * cosine + (a * y * z + b * x) / flat,
      z * cosine - a * flat,
    ],
    length = Math.hypot(...turnedTo);
  return [turnedTo[0] / length, turnedTo[1] / length, turnedTo[2] / length];
}
export function anyDirection(random: Random, steepest = 1): Vector {
  const z = steepest * (2 * random() - 1),
    flat = Math.sqrt(1 - z * z),
    turn = 2 * Math.PI * random();
  return [flat * Math.cos(turn), flat * Math.sin(turn), z];
}

/** The plate a particle is in, how far it flies until that changes, and how far off the plate's nearest face is. */
function surroundings([x, y]: Vector, [dx, dy]: Vector, plates: readonly Plate[] = []) {
  let reach = Infinity;
  for (const plate of plates) {
    const cos = Math.cos(plate.angle),
      sin = Math.sin(plate.angle);
    let enter = -Infinity,
      leave = Infinity,
      depth = Infinity;
    for (const [at, along, half] of [
      [(x - plate.x) * cos + (y - plate.y) * sin, dx * cos + dy * sin, plate.thickness / 2],
      [(y - plate.y) * cos - (x - plate.x) * sin, dy * cos - dx * sin, plate.length / 2],
    ]) {
      const a = (-half - at) / along,
        b = (half - at) / along;
      depth = Math.min(depth, half - Math.abs(at));
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
    }
    if (enter < leave && leave > 0) {
      if (enter <= 0) {
        return { inside: plate, reach: leave, depth };
      }
      reach = Math.min(reach, enter);
    }
  }
  return { inside: undefined, reach, depth: 0 };
}
const isIn = ([x, y, z]: Vector, [width, depth, height]: Vector) =>
  x >= 0 && x <= width && y >= 0 && y <= depth && z >= 0 && z <= height;

/** Flies one particle, and every electron it knocks out of the air, until they stop or leave. */
export function flyParticle(
  kind: ParticleKind,
  start: Readonly<{ at: Vector; direction: Vector; energy: number }>,
  world: ParticleWorld,
  random: Random,
  ion?: IonSink,
): TrackEnd {
  const mass = masses[kind],
    charge = charges[kind],
    light = mass === electronMass;
  let { at, direction, energy } = start,
    path = 0;
  while (energy > stopEnergy[kind] && isIn(at, world.size)) {
    const { inside, reach, depth } = surroundings(at, direction, world.plates),
      material = inside ? inside.material : 'air',
      m = matter[material],
      density = inside ? plateDensity[inside.material] : world.airDensity,
      p = momentum(energy, mass),
      beta = p / (energy + mass),
      loss = density * stoppingPower(kind, energy, material),
      turn = (2.99792 * charge * world.field) / p;
    // Too slow to get out of the plate again: it loses the least per cm near 1 MeV.
    if (inside && light && energy < depth * density * stoppingPower(kind, Math.min(energy, 1), material)) {
      break;
    }
    // Screened Rutherford scattering off nuclei, for light particles off the atoms' electrons too (Molière's screening).
    const push =
        2 *
        Math.PI *
        ((density * avogadro) / m.nucleons) *
        m.protons *
        (m.protons + (light ? 1 : 0)) *
        ((charge * chargeSquared) / (p * beta)) ** 2,
      screen =
        0.5 *
        ((4.2121e-3 * Math.cbrt(m.protons) * electronMass) / p) ** 2 *
        (1.13 + 3.76 * ((charge * m.protons) / 137.036 / beta) ** 2),
      soft = push * (Math.log((hardHit + screen) / screen) - hardHit / (hardHit + screen)),
      hard = push * (1 / (hardHit + screen) - 1 / (2 + screen)),
      // Electrons knocked out of the air, dN ∝ 1/T².
      knock = (0.5 * bethe * density * m.protons * charge * charge) / m.nucleons / (beta * beta),
      mostKnock = light ? energy / 2 : heaviestKnock(energy, mass),
      knocks = !inside && mostKnock > knockEnergy ? knock * (1 / knockEnergy - 1 / mostKnock) : 0,
      toHit = exponential(random) / hard,
      toKnock = knocks > 0 ? exponential(random) / knocks : Infinity,
      smooth = Math.min((0.05 * energy) / loss, 0.02 / soft, 0.05 / Math.abs(turn), inside ? Infinity : 0.2),
      // A hair past the plate's face, so that the next step starts on the other side.
      step = Math.max(1e-6, Math.min(smooth, toHit, toKnock, reach + 1e-6));

    // Energy that goes with fast electrons is taken off when they are knocked out.
    const fast =
        knocks > 0
          ? knock *
            (Math.log(mostKnock / knockEnergy) - (light ? 0 : beta * beta * (1 - knockEnergy / mostKnock)))
          : 0,
      middle = Math.max(energy - 0.5 * loss * step, 0.5 * energy);
    const even = Math.max(0, density * stoppingPower(kind, middle, material) - fast) * step;
    let lost = even;
    if (!light) {
      // Bohr's straggling: what the many small knocks scatter.
      const most = Math.min(mostKnock, knocks > 0 ? knockEnergy : Infinity);
      lost = Math.max(0, lost + Math.sqrt(knock * most * step) * normal(random));
    }
    lost = Math.min(lost, energy);

    const from = at,
      angle = turn * step,
      bend = (part: number): Vector => {
        // The field turns the way and leaves the speed: an exact rotation, for any step.
        const cos = Math.cos(angle * part),
          sin = Math.sin(angle * part);
        return [
          direction[0] * cos + direction[1] * sin,
          direction[1] * cos - direction[0] * sin,
          direction[2],
        ];
      },
      half = bend(0.5);
    at = [at[0] + half[0] * step, at[1] + half[1] * step, at[2] + half[2] * step];
    direction = turned(bend(1), 1 - Math.min(2, soft * step * exponential(random)), random);
    path += step;
    energy -= lost;

    if (!inside && ion) {
      // By the even loss: the clumps scatter by themselves.
      ionise(kind, from, at, even, knock * step, random, ion);
    }
    if (toHit <= step) {
      // 1 − cos of a single hit, by its odds.
      const a = 1 / (hardHit + screen),
        b = 1 / (2 + screen);
      direction = turned(direction, 1 - (1 / (a - random() * (a - b)) - screen), random);
    } else if (toKnock <= step) {
      const given = 1 / (1 / knockEnergy - random() * (1 / knockEnergy - 1 / mostKnock));
      // Few are knocked out as hard as can be (heavy particles).
      if (given < energy && (light || random() < 1 - (beta * beta * given) / mostKnock)) {
        const own = momentum(given, electronMass),
          cosine = Math.min(1, (given * (energy + mass + electronMass)) / (own * p)),
          side = 2 * Math.PI * random();
        flyParticle(
          'electron',
          { at, direction: turned(direction, cosine, random, side), energy: given },
          world,
          random,
          ion,
        );
        const left = momentum(energy - given, mass),
          back = Math.min(1, (p - own * cosine) / left);
        direction = turned(direction, back, random, side + Math.PI);
        energy -= given;
      }
    }
  }
  return { at, direction, energy, path };
}

/** Ions along one step: most stand alone, some in clumps where an electron came out with energy to spare. */
function ionise(
  kind: ParticleKind,
  from: Vector,
  to: Vector,
  lost: number,
  knock: number,
  random: Random,
  ion: IonSink,
) {
  const place = (share: number, pairs: number) =>
    ion(
      from[0] + share * (to[0] - from[0]),
      from[1] + share * (to[1] - from[1]),
      from[2] + share * (to[2] - from[2]),
      pairs,
      kind,
    );
  if (kind === 'alpha') {
    // Too many to tell apart: a portion every 0.1 mm.
    const parts = Math.ceil(100 * Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]));
    for (let n = 0; n < parts; n++) {
      place((n + random()) / parts, lost / alphaPairEnergy / parts);
    }
    return;
  }
  const put = (pairs: number) => place(random(), pairs),
    most = Math.max(2 * pairEnergy, Math.min(knockEnergy, lost)),
    clumps = knock * (1 / pairEnergy - 1 / most),
    inClumps = knock * Math.log(most / pairEnergy);
  for (let n = poisson(Math.max(0, lost - inClumps) / pairEnergy, random); n > 0; n--) {
    put(1);
  }
  for (let n = poisson(clumps, random); n > 0; n--) {
    put(Math.max(1, Math.round(1 / (1 - random() * (1 - pairEnergy / most)))));
  }
}

/** Gamma rays absorbed or scattered per cm²/g: Compton (Klein and Nishina), photo effect and pairs. */
export function gammaOdds(energy: number, material: 'air' | PlateMaterial) {
  const m = matter[material],
    k = energy / electronMass,
    log = Math.log(1 + 2 * k),
    // 2π r_e² = 4.9893e-25 cm².
    perElectron =
      4.9893e-25 *
      (((1 + k) / (k * k)) * ((2 * (1 + k)) / (1 + 2 * k) - log / k) +
        log / (2 * k) -
        (1 + 3 * k) / (1 + 2 * k) ** 2);
  return {
    compton: (perElectron * avogadro * m.protons) / m.nucleons,
    // Both fitted to NIST's attenuation tables, within 15% from 0.2 to 20 MeV in lead.
    photo: 0.054 * (energy / 0.6) ** -2.3 * (m.protons / 82) ** 4 * (207.2 / m.nucleons),
    pair:
      energy > 2 * electronMass
        ? (0.778 / m.radiation) * Math.min(1, Math.max(0, 0.3 + 0.216 * Math.log(energy / 10)))
        : 0,
  };
}

/** Flies a gamma ray, which leaves nothing until it throws out an electron. Returns the energy that leaves unscattered. */
export function flyGamma(
  start: Readonly<{ at: Vector; direction: Vector; energy: number }>,
  world: ParticleWorld,
  random: Random,
  ion?: IonSink,
) {
  let { at, direction, energy } = start,
    scattered = false;
  while (energy > 0.02) {
    const { inside, reach } = surroundings(at, direction, world.plates),
      material = inside ? inside.material : 'air',
      odds = gammaOdds(energy, material),
      all = odds.compton + odds.photo + odds.pair,
      free = exponential(random) / (all * (inside ? plateDensity[inside.material] : world.airDensity)),
      step = Math.min(free, reach + 1e-6);
    at = [at[0] + direction[0] * step, at[1] + direction[1] * step, at[2] + direction[2] * step];
    if (!isIn(at, world.size)) {
      return scattered ? 0 : energy;
    }
    if (free > reach) {
      continue;
    }
    scattered = true;
    const throwOut = (kind: ParticleKind, given: number, cosine: number, side?: number) =>
        flyParticle(
          kind,
          { at, direction: turned(direction, cosine, random, side), energy: given },
          world,
          random,
          ion,
        ),
      pick = random() * all;
    if (pick < odds.pair) {
      // An electron and a positron share what their making leaves over, a few degrees off the ray.
      const shared = energy - 2 * electronMass,
        part = shared * random();
      throwOut('electron', part, Math.cos(electronMass / (part + electronMass)));
      throwOut('positron', shared - part, Math.cos(electronMass / (shared - part + electronMass)));
      return 0;
    }
    if (pick < odds.pair + odds.photo) {
      throwOut('electron', energy, 1);
      return 0;
    }
    // Compton: draw the angle by the Klein-Nishina formula, by trial.
    let cosine: number, share: number;
    do {
      cosine = 2 * random() - 1;
      share = 1 / (1 + (energy / electronMass) * (1 - cosine));
    } while (random() * 2 > share * share * (share + 1 / share - 1 + cosine * cosine));
    const given = energy * (1 - share),
      side = 2 * Math.PI * random();
    if (given > stopEnergy.electron) {
      throwOut(
        'electron',
        given,
        Math.min(1, (energy - energy * share * cosine) / momentum(given, electronMass)),
        side + Math.PI,
      );
    }
    direction = turned(direction, cosine, random, side);
    energy *= share;
  }
  return 0;
}

export type SourceKind = 'alpha' | 'beta' | 'gamma';
/** Am-241; Sr-90 with its daughter Y-90; Cs-137. */
export const sourceLines = { alpha: 5.486, beta: [0.546, 2.279], gamma: 0.6617 } as const;

/** An energy off the spectrum of an allowed beta decay. */
export function betaEnergy(end: number, daughter: number, random: Random) {
  for (;;) {
    const energy = end * random(),
      p = momentum(energy, electronMass),
      total = energy + electronMass,
      pull = (2 * Math.PI * daughter * total) / 137.036 / p,
      odds =
        ((p * total * (end - energy) ** 2 * pull) / (1 - Math.exp(-pull))) * (1 / (end + electronMass) ** 4);
    if (random() * 0.6 < odds) {
      return energy;
    }
  }
}

/** The source sits in a flat slit, which lets out only rays this near to level, as the sine of their slope. Set. */
export const slit = 0.35;
/** One ray of a source. */
export function decay(source: SourceKind, at: Vector, world: ParticleWorld, random: Random, ion?: IonSink) {
  const direction = anyDirection(random, slit);
  if (source === 'gamma') {
    flyGamma({ at, direction, energy: sourceLines.gamma }, world, random, ion);
  } else if (source === 'alpha') {
    flyParticle('alpha', { at, direction, energy: sourceLines.alpha }, world, random, ion);
  } else {
    const which = random() < 0.5 ? 0 : 1;
    flyParticle(
      'electron',
      { at, direction, energy: betaEnergy(sourceLines.beta[which], 39 + which, random) },
      world,
      random,
      ion,
    );
  }
}

/** A muon from the sky that crosses the chamber's middle height at a place, by cos² of its angle to straight down. The
 * energies are set: a power law with the measured mean of 4 GeV. */
export function skyMuon(world: ParticleWorld, x: number, y: number, random: Random) {
  const down = random() ** 0.25,
    flat = Math.sqrt(1 - down * down),
    turn = 2 * Math.PI * random(),
    direction: Vector = [flat * Math.cos(turn), flat * Math.sin(turn), -down],
    up = world.size[2] / 2 / down;
  // Where it comes in: through the lid, or through a wall below it.
  let back = up;
  for (const n of [0, 1]) {
    if (direction[n] !== 0) {
      back = Math.min(back, (direction[n] > 0 ? [x, y][n] : [x, y][n] - world.size[n]) / direction[n]);
    }
  }
  back *= 1 - 1e-6;
  return {
    at: [x - direction[0] * back, y - direction[1] * back, world.size[2] / 2 + down * back] as Vector,
    direction,
    energy: 4000 * (1 / Math.sqrt(1 - random()) - 1) + 1,
  };
}
