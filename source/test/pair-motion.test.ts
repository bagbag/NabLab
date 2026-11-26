import { expect, test } from 'vite-plus/test';

import {
  advancePairBodies,
  defaultMotionSettings,
  gravityConstant,
  sampleLivingField,
  sourceFormulas,
  splineForceKernel,
  type MotionSettings,
  type PairBody,
  type PairCarry,
  type PairLaw,
} from '../field';
import {
  defaultSliceRate,
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../model/field-document';
import { createShapeUnionScene } from '../model/field-scenes';
import { squareLattice } from '../model/lattice';
import { scalarObjectDefaults } from '../model/scalar-document';
import { convertSceneDefinition } from '../model/scene-document';
import { validateCompositionMotion } from '../model/spatial-document';
import {
  createOrderedFieldProgram,
  prepareFieldProgram,
  prepareFieldScalarDiagnostics,
  prepareFieldWavePhaseDiagnostics,
} from '../runtime/field-plan';
import {
  advanceSpatialState,
  createSpatialState,
  enabledSourcePositions,
  removedObjects,
  spatialStrength,
  spatialWorldFrames,
  type MotionGroup,
  type SpatialRuntimeState,
} from '../runtime/spatial-state';
import { createScene } from '../scenes';

const slice = 1 / defaultSliceRate;
const settings = (overrides: Partial<MotionSettings> = {}): MotionSettings => ({
  ...defaultMotionSettings,
  ...overrides,
});
const body = (
  x: number,
  y: number,
  vx: number,
  vy: number,
  strength: number,
  core: number,
  law?: PairLaw,
  overrides: Partial<MotionSettings> = {},
): PairBody => ({
  x,
  y,
  vx,
  vy,
  strength,
  core,
  ...(law ? { mover: { law, settings: settings(overrides) } } : {}),
});
const momentum = (bodies: readonly PairBody[]) =>
  bodies
    .filter((item) => !item.removed)
    .reduce(
      (sum, item) => ({
        x: sum.x + Math.abs(item.strength) * item.vx,
        y: sum.y + Math.abs(item.strength) * item.vy,
      }),
      { x: 0, y: 0 },
    );

test('a Kepler ellipse keeps its orientation and shape outside the core', () => {
  // A light mover about a fixed unit mass, starting at aphelion on +x with 0.75 of the circular speed.
  const sun = body(0.5, 0.5, 0, 0, 1, 0.018),
    planet = body(0.7, 0.5, 0, 0.75 * Math.sqrt(gravityConstant / 0.2), 0, 0, 'gravity');
  // The eccentricity (Runge-Lenz) vector points at perihelion; any softening tail inside the orbit turns it.
  const eccentricity = () => {
    const x = planet.x - 0.5,
      y = planet.y - 0.5,
      r = Math.hypot(x, y),
      l = x * planet.vy - y * planet.vx;
    const ex = (planet.vy * l) / gravityConstant - x / r,
      ey = (-planet.vx * l) / gravityConstant - y / r;
    return { angle: (Math.atan2(ey, ex) * 180) / Math.PI, size: Math.hypot(ex, ey) };
  };
  const start = eccentricity(),
    aphelia: { angle: number; size: number }[] = [];
  let previous = 0.2,
    rising = false,
    closest = Infinity;
  for (let step = 0; step < 1e5 && aphelia.length < 10; step++) {
    advancePairBodies([sun, planet], 1, slice, gravityConstant);
    const r = Math.hypot(planet.x - 0.5, planet.y - 0.5);
    closest = Math.min(closest, r);
    if (r > previous) {
      rising = true;
    } else if (rising && r < previous) {
      aphelia.push(eccentricity());
      rising = false;
    }
    previous = r;
  }
  expect(closest).toBeGreaterThan(0.018 * 3);
  expect(aphelia).toHaveLength(10);
  // Leapfrog's own error turns it about 0.02° an orbit; Plummer softening of the same core turns it 12°.
  expect(Math.abs(Math.abs(aphelia[9].angle) - Math.abs(start.angle)) / 10).toBeLessThan(0.05);
  for (const orbit of aphelia) {
    expect(orbit.size).toBeCloseTo(start.size, 3);
  }
});

test('energy of an eccentric binary stays bounded over many orbits', () => {
  const a = body(0.35, 0.5, 0, -0.25 / 3, 1, 0.01, 'gravity'),
    b = body(0.65, 0.5, 0, 0.5 / 3, 0.5, 0.01, 'gravity');
  const energy = () => {
    const r = Math.hypot(b.x - a.x, b.y - a.y);
    return (
      0.5 *
        (Math.abs(a.strength) * (a.vx ** 2 + a.vy ** 2) + Math.abs(b.strength) * (b.vx ** 2 + b.vy ** 2)) -
      (gravityConstant * Math.abs(a.strength * b.strength)) / r
    );
  };
  const start = energy();
  expect(start).toBeLessThan(0);
  // About 60 orbits of 3.7 s; leapfrog's error swings within each orbit but does not grow (RK4's would).
  const errors: number[] = [];
  let closest = Infinity;
  for (let step = 0; step < 220 * defaultSliceRate; step++) {
    advancePairBodies([a, b], 1, slice, gravityConstant);
    errors.push(Math.abs(energy() / start - 1));
    closest = Math.min(closest, Math.hypot(b.x - a.x, b.y - a.y));
  }
  expect(closest).toBeGreaterThan(0.05);
  const window = 20 * defaultSliceRate,
    early = Math.max(...errors.slice(0, window)),
    late = Math.max(...errors.slice(-window));
  expect(early).toBeLessThan(1e-3);
  expect(late).toBeLessThan(early * 1.1);
  const p = momentum([a, b]);
  expect(Math.hypot(p.x, p.y)).toBeLessThan(1e-12);
});

test('Coulomb pushes like charges apart and pulls opposite charges together, by the same constant', () => {
  const like = [body(0.4, 0.5, 0, 0, 1, 0.01, 'coulomb'), body(0.6, 0.5, 0, 0, 2, 0.01, 'coulomb')];
  advancePairBodies(like, 1, slice, gravityConstant);
  const like0 = like[0].vx;
  // One slice from rest: v ≈ a·slice with a = G·q_other/r² away from the other charge.
  expect(like[0].vx / ((-gravityConstant * 2) / 0.04 / defaultSliceRate)).toBeCloseTo(1, 3);
  advancePairBodies(like, defaultSliceRate, slice, gravityConstant);
  expect(like[1].x - like[0].x).toBeGreaterThan(0.25);
  expect(Math.abs(momentum(like).x)).toBeLessThan(1e-12);
  const opposite = [body(0.4, 0.5, 0, 0, 1, 0.01, 'coulomb'), body(0.6, 0.5, 0, 0, -1, 0.01, 'coulomb')];
  advancePairBodies(opposite, defaultSliceRate / 2, slice, gravityConstant);
  expect(opposite[1].x - opposite[0].x).toBeLessThan(0.15);
  // Both moving Coulomb charges scale by Force strength, so their pair exchange scales quadratically.
  const push = (forceStrength: number) => {
    const pair = [
      body(0.4, 0.5, 0, 0, 1, 0.01, 'coulomb', { forceStrength }),
      body(0.6, 0.5, 0, 0, 2, 0.01, 'coulomb', { forceStrength }),
    ];
    advancePairBodies(pair, 1, slice, gravityConstant);
    return pair[0].vx;
  };
  expect(push(1)).toBe(like0);
  // One leapfrog step: the second half kick sees the moved pair, hence not exact.
  expect(push(2.5) / push(1)).toBeCloseTo(6.25, 2);
  expect(push(0)).toBe(0);
});

test('a merge keeps momentum at the centre of mass, adds strength by sign, and a zero result vanishes', () => {
  const collide = (sa: number, sb: number) => {
    const a = body(0.45, 0.5, 0.1, 0, sa, 0.03, 'gravity', { collision: 'merge' }),
      b = body(0.5, 0.5, -0.3, 0.05, sb, 0.03, 'gravity', { collision: 'merge' });
    const before = momentum([a, b]),
      ma = Math.abs(sa),
      mb = Math.abs(sb),
      centre = { x: (ma * a.x + mb * b.x) / (ma + mb), vx: (ma * 0.1 + mb * -0.3) / (ma + mb) };
    advancePairBodies([a, b], 1, slice, 0);
    return { a, b, before, centre: { ...centre, x: centre.x + centre.vx * slice } };
  };
  const same = collide(2, 1);
  expect(same.b.removed).toBe(true);
  expect(same.a.removed).toBeFalsy();
  expect(same.a.strength).toBe(3);
  expect(momentum([same.a, same.b]).x).toBeCloseTo(same.before.x, 12);
  expect(momentum([same.a, same.b]).y).toBeCloseTo(same.before.y, 12);
  expect(same.a.x).toBeCloseTo(same.centre.x, 12);
  // Opposite signs: strength by sign, the survivor at the pair's centre-of-mass velocity (fx-79zny).
  const mixed = collide(-1, 2);
  expect(mixed.a.removed).toBe(true);
  expect(mixed.b.strength).toBe(1);
  expect(mixed.b.vx).toBeCloseTo(mixed.centre.vx, 12);
  const cancel = collide(1, -1);
  expect(cancel.a.removed && cancel.b.removed).toBe(true);
  // Disagreeing collision settings pass through.
  const pass = [
    body(0.45, 0.5, 0, 0, 1, 0.03, 'gravity', { collision: 'merge' }),
    body(0.5, 0.5, 0, 0, 1, 0.03, 'gravity', { collision: 'bounce' }),
  ];
  advancePairBodies(pass, 1, slice, 0);
  expect(pass.some((item) => item.removed)).toBe(false);
});

test('a bounce keeps momentum, returns the restitution share of the approach speed and separates the cores', () => {
  const a = body(0.45, 0.5, 0.2, 0, 2, 0.03, 'gravity', { collision: 'bounce', restitution: 0.5 }),
    b = body(0.5, 0.5, -0.1, 0, 1, 0.03, 'gravity', { collision: 'bounce', restitution: 0.5 });
  const before = momentum([a, b]),
    approach = b.vx - a.vx;
  advancePairBodies([a, b], 1, slice, 0);
  expect(a.removed || b.removed).toBeFalsy();
  expect(momentum([a, b]).x).toBeCloseTo(before.x, 12);
  expect(momentum([a, b]).y).toBeCloseTo(before.y, 12);
  expect(b.vx - a.vx).toBeCloseTo(-0.5 * approach, 12);
  expect(a.vy).toBe(0);
  expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(0.06, 12);
});

/** Kinetic plus pair potential energy, the potential being the drawn mass well's (spline core of the larger body). */
const pairEnergy = (bodies: readonly PairBody[]) => {
  const well = sourceFormulas.find((item) => item.id === 'well')!.evaluate;
  let energy = 0;
  for (const [i, a] of bodies.entries()) {
    energy += 0.5 * Math.abs(a.strength) * (a.vx ** 2 + a.vy ** 2);
    for (const b of bodies.slice(i + 1)) {
      const h = Math.max(a.core, b.core);
      energy += Math.abs(a.strength * b.strength) * well(Math.hypot(b.x - a.x, b.y - a.y), 0, 0, h);
    }
  }
  return energy;
};
const angularMomentum = (bodies: readonly PairBody[]) =>
  bodies.reduce((sum, item) => sum + Math.abs(item.strength) * (item.x * item.vy - item.y * item.vx), 0);

test('a damped bounce never gains energy: a pair spinning in contact loses angular momentum only to damping (fx-xctf5)', () => {
  // Touching at 0.08 and turning at half the speed that would hold them apart: gravity presses the contact.
  const speed = 0.5 * Math.sqrt(gravityConstant / 0.08 / 4),
    bounce = { collision: 'bounce', restitution: 0.5, damping: 0.1 } as const;
  const pair = [
    body(0.46, 0.5, 0, -speed, 1, 0.04, 'gravity', bounce),
    body(0.54, 0.5, 0, speed, 1, 0.04, 'gravity', bounce),
  ];
  const spin = angularMomentum(pair),
    start = pairEnergy(pair);
  let lowest = start,
    rise = 0;
  for (let step = 0; step < 3 * defaultSliceRate; step++) {
    advancePairBodies(pair, 1, slice, gravityConstant);
    const energy = pairEnergy(pair);
    rise = Math.max(rise, energy - lowest);
    lowest = Math.min(lowest, energy);
    expect(Math.hypot(pair[1].x - pair[0].x, pair[1].y - pair[0].y)).toBeGreaterThanOrEqual(0.08 - 1e-12);
  }
  // Only damping takes angular momentum away: contacts are central.
  expect(angularMomentum(pair) / spin).toBeCloseTo(Math.exp(-0.1 * 3), 9);
  expect(Math.hypot(momentum(pair).x, momentum(pair).y)).toBeLessThan(1e-12);
  // Leapfrog leaves a wobble of about 1e-3 of the energy; pushing the cores apart in place climbed 6% in 3 s.
  expect(rise).toBeLessThan(2e-3 * Math.abs(start));
  expect(pairEnergy(pair)).toBeLessThan(start);
});

test('Falling wells clumps and stays clumped under its damped bounce, and keeps bouncing when elastic (fx-xctf5)', () => {
  const root = convertSceneDefinition(createScene('falling-wells')).root,
    ids = root.children.map((item) => item.id);
  const wells = (state: SpatialRuntimeState) =>
    root.children.map((item): PairBody => ({
      x: state.poses[item.id].frame.x,
      y: state.poses[item.id].frame.y,
      vx: state.poses[item.id].velocity.x,
      vy: state.poses[item.id].velocity.y,
      strength: (item as ScalarFieldObject).gain,
      core: 0.04,
    }));
  const spread = (state: SpatialRuntimeState) =>
    Math.max(
      ...ids.flatMap((a) =>
        ids.map((b) =>
          Math.hypot(
            state.poses[a].frame.x - state.poses[b].frame.x,
            state.poses[a].frame.y - state.poses[b].frame.y,
          ),
        ),
      ),
    );
  let state = createSpatialState(root);
  while (state.time < 15 - 1e-9) {
    state = advanceSpatialState(root, state, 1 / 60, defaultSliceRate);
  }
  const clumped = pairEnergy(wells(state));
  expect(spread(state)).toBeLessThan(0.2);
  let widest = 0,
    highest = -Infinity;
  while (state.time < 90 - 1e-9) {
    state = advanceSpatialState(root, state, 1 / 60, defaultSliceRate);
    widest = Math.max(widest, spread(state));
    highest = Math.max(highest, pairEnergy(wells(state)));
  }
  expect(widest).toBeLessThan(0.2);
  expect(highest - clumped).toBeLessThan(1e-3 * Math.abs(clumped));
  // Undamped at restitution 1 the same wells keep bouncing rather than settling into that clump.
  const elastic = {
    ...root,
    memberMotion: {
      ...root.memberMotion,
      settings: { ...root.memberMotion.settings!, restitution: 1, damping: 0 },
    },
  } as MotionGroup;
  let free = createSpatialState(elastic),
    lowest = Infinity;
  while (free.time < 60 - 1e-9) {
    free = advanceSpatialState(elastic, free, 1 / 60, defaultSliceRate);
    lowest = Math.min(lowest, pairEnergy(wells(free)));
  }
  expect(lowest).toBeGreaterThan(clumped / 2);
}, 30_000);

const elastic = { collision: 'bounce', restitution: 1, damping: 0 } as const;

test('two equal bodies meeting head-on elastically swap velocities and keep their energy (fx-imupa)', () => {
  const pair = [
    body(0.3, 0.5, 0.2, 0, 1, 0.04, 'gravity', elastic),
    body(0.7, 0.5, -0.2, 0, 1, 0.04, 'gravity', elastic),
  ];
  advancePairBodies(pair, 2 * defaultSliceRate, slice, 0);
  expect(pair[0].vx).toBeCloseTo(-0.2, 12);
  expect(pair[1].vx).toBeCloseTo(0.2, 12);
});

test('a touching pair moving apart does not hide a contact at the start of the slice (fx-imupa)', () => {
  const speed = 0.3;
  // The pair meeting at time 0 is listed first; the touching, separating pair after it must not read as a contact
  // at time 0 too and shadow it.
  const bodies = [
    body(0.46, 0.7, speed, 0, 1, 0.04, 'gravity', elastic),
    body(0.54 - 1e-12, 0.7, -speed, 0, 1, 0.04, 'gravity', elastic),
    body(0.46, 0.2, -0.01, 0, 1, 0.04, 'gravity', elastic),
    body(0.54 - 1e-12, 0.2, 0.01, 0, 1, 0.04, 'gravity', elastic),
  ];
  advancePairBodies(bodies, 1, slice, 0);
  // It bounced at time 0 and flew back the whole slice, rather than drifting in and being pushed out afterwards.
  expect(bodies[0].x).toBeCloseTo(0.46 - speed * slice, 9);
  expect(bodies[1].x).toBeCloseTo(0.54 + speed * slice, 9);
});

test('a single elastic bounce under gravity keeps its energy within 1e-3 at any phase of the slice (fx-imupa)', () => {
  let worst = 0;
  for (let k = 0; k < 40; k++) {
    const gap = 0.3 + (k / 40) * 0.01;
    const pair = [
      body(0.5 - gap / 2, 0.5, 0, 0, 1, 0.04, 'gravity', elastic),
      body(0.5 + gap / 2, 0.5, 0, 0, 1, 0.04, 'gravity', elastic),
    ];
    const start = pairEnergy(pair);
    // Fall together, bounce once, and fly apart again to the gap the energy allows.
    for (let step = 0, bounced = false; step < 20 * defaultSliceRate && !bounced; step++) {
      const approaching = pair[1].vx < pair[0].vx;
      advancePairBodies(pair, 1, slice, gravityConstant);
      bounced = approaching && pair[1].vx > pair[0].vx;
    }
    advancePairBodies(pair, 24, slice, gravityConstant);
    worst = Math.max(worst, Math.abs(pairEnergy(pair) - start) / Math.abs(start));
  }
  expect(worst).toBeLessThan(1e-3);
});

test('resting elastic clusters gain no energy over 30 s (fx-imupa)', () => {
  const h = (0.08 * Math.sqrt(3)) / 2;
  const mass = (x: number, y: number) => body(x, y, 0, 0, 1, 0.04, 'gravity', elastic);
  const cases: Record<string, () => PairBody[]> = {
    row: () => [mass(0.42, 0.5), mass(0.5, 0.5), mass(0.58, 0.5)],
    triangle: () => [mass(0.46, 0.5), mass(0.54, 0.5), mass(0.5, 0.5 + h)],
    diamond: () => [mass(0.46, 0.5), mass(0.54, 0.5), mass(0.5, 0.5 + h), mass(0.5, 0.5 - h)],
  };
  for (const [name, make] of Object.entries(cases)) {
    const bodies = make(),
      start = pairEnergy(bodies);
    let highest = -Infinity;
    for (let step = 0; step < 30 * defaultSliceRate; step++) {
      advancePairBodies(bodies, 1, slice, gravityConstant);
      highest = Math.max(highest, pairEnergy(bodies) - start);
    }
    // Measured peak gain is under 0.2% of |E0|, creeping to 0.3% by 300 s (it was +27% for the diamond before
    // contacts split the slice).
    expect(highest, name).toBeLessThan(0.005 * Math.abs(start));
  }
});

test('elastic Falling wells stays bound over 300 s (fx-imupa)', () => {
  const base = convertSceneDefinition(createScene('falling-wells')).root;
  const root = {
    ...base,
    memberMotion: {
      ...base.memberMotion,
      settings: { ...base.memberMotion.settings!, restitution: 1, damping: 0 },
    },
  } as MotionGroup;
  const wells = (state: SpatialRuntimeState) =>
    root.children.map((item): PairBody => ({
      x: state.poses[item.id].frame.x,
      y: state.poses[item.id].frame.y,
      vx: state.poses[item.id].velocity.x,
      vy: state.poses[item.id].velocity.y,
      strength: (item as ScalarFieldObject).gain,
      core: 0.04,
    }));
  let state = createSpatialState(root);
  const start = pairEnergy(wells(state));
  let highest = -Infinity;
  while (state.time < 300 - 1e-9) {
    state = advanceSpatialState(root, state, 1 / 10, defaultSliceRate);
    highest = Math.max(highest, pairEnergy(wells(state)) - start);
  }
  // Close passes still wander the energy by a few percent either way (leapfrog; fx-o7pit's substeps); it was
  // +117% of |E0| and unbound before contacts split the slice.
  expect(highest).toBeLessThan(0.1 * Math.abs(start));
  expect(start + highest).toBeLessThan(0);
}, 30_000);

const leaf = (id: string, overrides: Partial<ScalarFieldObject> = {}): ScalarFieldObject => ({
  ...scalarObjectDefaults(id),
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'influence', formula: 'well', code: '', softness: 0.12 },
  ...overrides,
});
const node = (id: string, children: readonly FieldObjectDefinition[], overrides: object = {}) =>
  ({
    ...scalarObjectDefaults(id),
    kind: 'group',
    motion: { mode: 'still' },
    memberMotion: { mode: 'still' },
    aggregate: null,
    children,
    ...overrides,
  }) as FieldGroupDefinition;

test('masses step together in fixed slices, so any frame pace gives one trajectory with momentum kept', () => {
  const root = node('root', [
    leaf('a', { frame: { x: 0.4, y: 0.5, size: 0.1, rotation: 0 }, initialVelocity: { x: 0, y: -0.05 } }),
    leaf('b', {
      gain: 0.5,
      frame: { x: 0.6, y: 0.5, size: 0.1, rotation: 0 },
      initialVelocity: { x: 0, y: 0.1 },
    }),
  ]) as MotionGroup;
  const gravity = { ...root, memberMotion: { mode: 'gravity', settings: settings() } } as MotionGroup;
  const play = (paces: readonly number[]) => {
    let state = createSpatialState(gravity);
    for (let frame = 0; frame < 600; frame++) {
      state = advanceSpatialState(gravity, state, paces[frame % paces.length], defaultSliceRate);
    }
    return state;
  };
  const even = play([1 / 60]),
    uneven = play([1 / 144, 1 / 30, 1 / 75, 0.05]);
  const p = (state: SpatialRuntimeState) => ({
    x: state.poses.a.velocity.x + 0.5 * state.poses.b.velocity.x,
    y: state.poses.a.velocity.y + 0.5 * state.poses.b.velocity.y,
  });
  expect(Math.hypot(p(even).x, p(even).y)).toBeLessThan(1e-12);
  expect(Math.hypot(p(uneven).x, p(uneven).y)).toBeLessThan(1e-12);
  // Both run their whole slices up to their own end times: compare at a shared slice boundary.
  const aligned = (paces: readonly number[], seconds: number) => {
    let state = createSpatialState(gravity);
    for (let frame = 0; state.time < seconds - 1e-9; frame++) {
      state = advanceSpatialState(
        gravity,
        state,
        Math.min(paces[frame % paces.length], seconds - state.time),
        defaultSliceRate,
      );
    }
    return state;
  };
  const left = aligned([1 / 60], 4),
    right = aligned([1 / 144, 1 / 30, 1 / 75, 0.05], 4);
  expect(Math.abs(left.poses.a.frame.x - right.poses.a.frame.x)).toBeLessThan(1e-9);
  expect(Math.abs(left.poses.b.frame.y - right.poses.b.frame.y)).toBeLessThan(1e-9);
});

test('a circular orbit inside a scaled group keeps its period in world units', () => {
  // World radius 0.2 inside a half-size group: local radius 0.4, local speed twice the world speed.
  const speed = Math.sqrt(gravityConstant / 0.2),
    period = (2 * Math.PI * 0.2) / speed;
  const group = node(
    'g',
    [
      leaf('sun', { motion: { mode: 'still' }, frame: { x: 0.5, y: 0.5, size: 0.1, rotation: 0 } }),
      leaf('planet', {
        gain: 0,
        frame: { x: 0.9, y: 0.5, size: 0.02, rotation: 0 },
        initialVelocity: { x: 0, y: speed / 0.5 },
      }),
    ],
    {
      frame: { x: 0.5, y: 0.5, size: 0.5, rotation: 0 },
      memberMotion: { mode: 'gravity', settings: settings() },
    },
  );
  const root = node('root', [group]) as MotionGroup;
  let state = createSpatialState(root);
  while (state.time < period / 4 - 1e-9) {
    state = advanceSpatialState(root, state, Math.min(1 / 60, period / 4 - state.time), defaultSliceRate);
  }
  const planet = state.poses.planet.frame;
  expect(Math.atan2(planet.y - 0.5, planet.x - 0.5)).toBeCloseTo(Math.PI / 2, 2);
  expect(Math.hypot(planet.x - 0.5, planet.y - 0.5)).toBeCloseTo(0.4, 3);
});

test('a merge is running state: the drawn strength follows it, a removed source is gone, Reset restores', () => {
  const root = node('root', [
    leaf('a', {
      gain: 2,
      frame: { x: 0.45, y: 0.5, size: 0.2, rotation: 0 },
      initialVelocity: { x: 0.2, y: 0 },
    }),
    leaf('b', { gain: -0.5, frame: { x: 0.55, y: 0.5, size: 0.2, rotation: 0 } }),
  ]);
  const merging = {
    ...root,
    memberMotion: { mode: 'gravity', settings: settings({ collision: 'merge' }) },
  } as MotionGroup;
  let state = createSpatialState(merging);
  for (let frame = 0; frame < 30 && !state.poses.b.removed; frame++) {
    state = advanceSpatialState(merging, state, 1 / 60, defaultSliceRate);
  }
  expect(state.poses.b.removed).toBe(true);
  expect(state.poses.a.absorbedStrength).toBe(-0.5);
  expect(spatialStrength(state, 'a', 2)).toBe(1.5);
  // An authored Strength edit still lands on top of the merge.
  expect(spatialStrength(state, 'a', 3)).toBe(2.5);
  expect(removedObjects(state)).toEqual(new Set(['b']));
  expect(enabledSourcePositions(merging, state, 'root')).toHaveLength(1);
  const next = advanceSpatialState(merging, state, 1, defaultSliceRate);
  expect(next.poses.b).toBe(state.poses.b);
  expect(createSpatialState(merging).poses.b.removed).toBeUndefined();
  expect(createSpatialState(merging).poses.a.absorbedStrength).toBeUndefined();
});

test('the mass well draws -G·m/d in world units outside its core, and its slope is the masses’ pull', () => {
  const well = leaf('well', { gain: 1.5, offset: 0.25, frame: { x: 0.5, y: 0.5, size: 0.2, rotation: 0 } });
  const scalar = node('$scalar', [well], {
    aggregate: { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
  });
  const paint = leaf('$painted', {
    motion: { mode: 'still' },
    producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
  });
  const document: FieldDocument = {
    format: 'nablab',
    version: 2,
    root: node('$document', [paint, node('$living', [scalar])]),
  };
  const refs = { painted: '$painted', living: '$living', scalarAggregate: '$scalar' };
  const program = createOrderedFieldProgram(document, validateFieldDocument(document, refs), refs, 'living', [
    { ref: { object: '$scalar', output: 'value' }, lattice: squareLattice(8) },
  ]);
  const descriptor = (state: SpatialRuntimeState) =>
    prepareFieldProgram(program, document, state, []).descriptors.find((item) => item.id === 'well') as {
      gain: number;
      offset: number;
    };
  const descriptorGain = (state: SpatialRuntimeState) => descriptor(state).gain;
  const initial = createSpatialState(document.root as MotionGroup),
    { gain, offset } = descriptor(initial),
    formula = sourceFormulas.find((item) => item.id === 'well')!.evaluate;
  // World value at distance d along +x, as the GPU draws it: gain·(raw + offset), raw in source-size units.
  // The authored offset still shifts by strength × offset.
  const value = (d: number) => gain * (formula(d / 0.2, 0, 0, 0.12) + offset) - 1.5 * 0.25;
  const core = 0.12 * 0.2;
  for (const d of [core * 1.5, 0.1, 0.4]) {
    expect(value(d)).toBeCloseTo((-gravityConstant * 1.5) / d, 10);
  }
  // Ribbons fall down the slope: -dφ/dd must equal the pull Gravity gives a test mass, inside the core too.
  for (const d of [core * 0.3, core * 0.7, core * 1.2, 0.2]) {
    const h = 1e-6,
      slope = (value(d + h) - value(d - h)) / (2 * h);
    expect(slope).toBeCloseTo(gravityConstant * 1.5 * splineForceKernel(d, core) * d, 5);
  }
  expect(Number.isFinite(value(0))).toBe(true);
  const merged: SpatialRuntimeState = {
    ...initial,
    poses: { ...initial.poses, well: { ...initial.poses.well, absorbedStrength: 0.5 } },
  };
  expect(descriptorGain(merged)).toBeCloseTo((gain * 2) / 1.5, 12);
});

/** Over 10 s from rest: from 3 s a clump that never flies apart and sits well inside the start ring, still jostling
 * at 8-10 s rather than stacked still, and nothing merged. */
function expectLivelyClump(root: MotionGroup, ids: readonly string[]): void {
  expect(ids).toHaveLength(3);
  const spread = (frames: ReturnType<typeof spatialWorldFrames>) =>
    Math.max(
      ...ids.flatMap((a) =>
        ids.map((b) => Math.hypot(frames.get(a)!.x - frames.get(b)!.x, frames.get(a)!.y - frames.get(b)!.y)),
      ),
    );
  let state = createSpatialState(root),
    frames = spatialWorldFrames(root, state),
    fastest = 0,
    widest = 0,
    total = 0;
  const start = spread(frames);
  for (let frame = 1; frame <= 60 * 10; frame++) {
    state = advanceSpatialState(root, state, 1 / 60, defaultSliceRate);
    const next = spatialWorldFrames(root, state);
    if (frame > 180) {
      widest = Math.max(widest, spread(next));
      total += spread(next);
    }
    if (frame > 480) {
      fastest = Math.max(
        fastest,
        ...ids.map(
          (id) => Math.hypot(next.get(id)!.x - frames.get(id)!.x, next.get(id)!.y - frames.get(id)!.y) * 60,
        ),
      );
    }
    frames = next;
  }
  expect(widest).toBeLessThan(start);
  expect(total / (600 - 180)).toBeLessThan(start / 2);
  expect(fastest).toBeGreaterThan(0.1);
  expect(removedObjects(state).size).toBe(0);
}

test('Holes cutouts swarm into a lively clump over a few seconds and stay three holes', () => {
  const scene = convertSceneDefinition(createScene('holes'));
  const group = scene.root.children.find((item) => item.id === 'cutouts') as FieldGroupDefinition;
  expectLivelyClump(
    scene.root,
    group.children.map((item) => item.id),
  );
});

test('a massless body (a group or non-scalar source) passes through a mass under Merge instead of merging away', () => {
  const mass = body(0.5, 0.5, 0, 0, 1, 0.03, 'gravity', { collision: 'merge' }),
    ghost = body(0.51, 0.5, 0, 0, 0, 0.03, 'gravity', { collision: 'merge' });
  advancePairBodies([ghost, mass], 1, slice, gravityConstant);
  expect(ghost.removed).toBeFalsy();
  expect(mass.removed).toBeFalsy();
  expect(mass.strength).toBe(1);
  // In a scene: a sub-group set to Inherit inside a Gravity+Merge group keeps its subtree.
  const inner = node('inner', [leaf('child', { frame: { x: 0.5, y: 0.5, size: 0.5, rotation: 0 } })], {
    frame: { x: 0.5, y: 0.5, size: 0.3, rotation: 0 },
    motion: { mode: 'inherit' },
  });
  const root = node('root', [inner, leaf('mass', { frame: { x: 0.55, y: 0.5, size: 0.2, rotation: 0 } })], {
    memberMotion: { mode: 'gravity', settings: settings({ collision: 'merge' }) },
  }) as MotionGroup;
  let state = createSpatialState(root);
  for (let frame = 0; frame < 10; frame++) {
    state = advanceSpatialState(root, state, 1 / 60, defaultSliceRate);
  }
  expect(removedObjects(state).size).toBe(0);
});

/** A living scalar group `$scalar` of `children` in a document, with its refs. */
function scalarDocument(children: readonly FieldObjectDefinition[], patch: object) {
  const document: FieldDocument = {
    format: 'nablab',
    version: 2,
    root: node('$document', [
      leaf('$painted', {
        motion: { mode: 'still' },
        producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
      }),
      node('$living', [node('$scalar', children, patch)]),
    ]),
  };
  return { document, refs: { painted: '$painted', living: '$living', scalarAggregate: '$scalar' } };
}
/** The operand object ids of `object`'s reducer, or its instruction kind when it has none. */
function reducerOperands(
  document: FieldDocument,
  refs: { painted: string; living: string; scalarAggregate: string },
  object: string,
  removed?: ReadonlySet<string>,
) {
  const program = createOrderedFieldProgram(
    document,
    validateFieldDocument(document, refs),
    refs,
    'living',
    [{ ref: { object, output: 'value' }, lattice: squareLattice(8) }],
    removed,
  );
  const reducer = program.instructions.find((instruction) => instruction.id === object)!;
  return 'operands' in reducer
    ? reducer.operands.map((operand) => program.instructions[operand.instruction].id)
    : reducer.kind;
}
function disable(document: FieldDocument, ids: ReadonlySet<string>): FieldDocument {
  const visit = (item: FieldObjectDefinition): FieldObjectDefinition => {
    const own = ids.has(item.id) ? { ...item, enabled: false } : item;
    return own.kind === 'group' ? { ...own, children: own.children.map(visit) } : own;
  };
  return { ...document, root: visit(document.root) as FieldDocument['root'] };
}
/** Steps until a merge removes something, at most 5 s. */
function runToMerge(root: MotionGroup): SpatialRuntimeState {
  let state = createSpatialState(root);
  for (let frame = 0; frame < 300 && !removedObjects(state).size; frame++) {
    state = advanceSpatialState(root, state, 1 / 60, defaultSliceRate);
  }
  expect(removedObjects(state).size).toBe(1);
  return state;
}

test('under Saturate, RSS, Strongest and Subtract a merged-away source stays in the program, under Max it drops', () => {
  for (const [method, sign, kept] of [
    ['saturate', 1, ['a', 'b', 'far']],
    ['rss', 1, ['a', 'b', 'far']],
    ['strongest', 1, ['a', 'b', 'far']],
    ['subtract', 1, ['a', 'b', 'far']],
    ['max', -1, ['a', 'far']],
  ] as const) {
    const { document, refs } = scalarDocument(
      [
        leaf('a', { gain: sign * 2, frame: { x: 0.48, y: 0.5, size: 0.1, rotation: 0 } }),
        leaf('b', { gain: sign, frame: { x: 0.5, y: 0.5, size: 0.1, rotation: 0 } }),
        leaf('far', {
          gain: sign,
          motion: { mode: 'still' },
          frame: { x: 0.9, y: 0.9, size: 0.1, rotation: 0 },
        }),
      ],
      {
        aggregate: {
          kind: 'scalar',
          method,
          units: 'dimensionless',
          gain: 1,
          offset: 0,
          ...(method === 'saturate' ? { level: 4 } : {}),
        },
        memberMotion: { mode: 'gravity', settings: settings({ collision: 'merge' }) },
      },
    );
    const removed = removedObjects(runToMerge(document.root as MotionGroup));
    expect(removed, method).toEqual(new Set(['b']));
    expect(reducerOperands(document, refs, '$scalar'), method).toEqual(['a', 'b', 'far']);
    expect(reducerOperands(document, refs, '$scalar', removed), method).toEqual(kept);
  }
});

test('a merged-away source drops out of a combine that a zero would change, like a disabled one, and keeps its place at zero under Sum', () => {
  for (const [method, sign] of [
    ['product', 1],
    ['min', 1],
    ['mean', 1],
    ['max', -1],
  ] as const) {
    const { document, refs } = scalarDocument(
      [
        leaf('a', { gain: sign * 2, frame: { x: 0.48, y: 0.5, size: 0.1, rotation: 0 } }),
        leaf('b', { gain: sign, frame: { x: 0.5, y: 0.5, size: 0.1, rotation: 0 } }),
        leaf('far', {
          gain: sign,
          motion: { mode: 'still' },
          frame: { x: 0.9, y: 0.9, size: 0.1, rotation: 0 },
        }),
      ],
      {
        aggregate: { kind: 'scalar', method, units: 'dimensionless', gain: 1, offset: 0 },
        memberMotion: { mode: 'gravity', settings: settings({ collision: 'merge' }) },
      },
    );
    const state = runToMerge(document.root as MotionGroup),
      removed = removedObjects(state);
    expect(removed, method).toEqual(new Set(['b']));
    expect(reducerOperands(document, refs, '$scalar', removed), method).toEqual(['a', 'far']);
    expect(reducerOperands(document, refs, '$scalar', removed)).toEqual(
      reducerOperands(disable(document, removed), refs, '$scalar'),
    );
    // Source-colour attribution follows the program: the removed member is no member.
    const admitted = validateFieldDocument(document, refs),
      program = createOrderedFieldProgram(
        document,
        admitted,
        refs,
        'living',
        [{ ref: { object: '$scalar', output: 'value' }, lattice: squareLattice(8) }],
        removed,
      ),
      membership = prepareFieldScalarDiagnostics(document, admitted, program, 0);
    expect(membership.eligible && membership.members.map((member) => member.object), method).toEqual([
      'a',
      'far',
    ]);
    expect(prepareFieldWavePhaseDiagnostics(document, admitted, program, 0).members).toEqual([]);
  }
  // Under Sum zero is the identity, so a merged-away source keeps its place at zero strength and the program never
  // changes: wave-phase attribution keeps it as a member whose phasor is zero.
  const wave = (id: string, gain: number, x: number) =>
    leaf(id, {
      gain,
      frame: { x, y: 0.5, size: 0.1, rotation: 0 },
      producer: { kind: 'influence', formula: 'radialWave', code: '', softness: 0.12 },
    });
  const { document, refs } = scalarDocument([wave('a', 2, 0.48), wave('b', 1, 0.5)], {
    aggregate: { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
    memberMotion: { mode: 'gravity', settings: settings({ collision: 'merge' }) },
  });
  const removed = removedObjects(runToMerge(document.root as MotionGroup)),
    admitted = validateFieldDocument(document, refs),
    program = createOrderedFieldProgram(
      document,
      admitted,
      refs,
      'living',
      [{ ref: { object: '$scalar', output: 'value' }, lattice: squareLattice(8) }],
      removed,
    );
  expect(removed).toEqual(new Set(['b']));
  expect(
    prepareFieldWavePhaseDiagnostics(document, admitted, program, 0).members.map((member) => member.object),
  ).toEqual(['a', 'b']);
  expect(reducerOperands(document, refs, '$scalar', removed)).toEqual(['a', 'b']);
  const gains = prepareFieldProgram(
    program,
    document,
    runToMerge(document.root as MotionGroup),
    [],
  ).descriptors;
  expect(gains.map((item) => [item.id, 'gain' in item ? item.gain : undefined])).toContainEqual(['b', 0]);
});

test('two added shapes merging in a Gravity+Merge shape group leave the survivor; a removed first child of Cut drops it out', () => {
  const scene = createShapeUnionScene(),
    refs = scene.workspace.experiments as { painted: string; living: string; scalarAggregate: string };
  const living = scene.document.root.children[1] as FieldGroupDefinition,
    shapes = living.children[0] as FieldGroupDefinition,
    [circle] = shapes.children;
  // Two shapes as Add source makes them (Inherit motion); the second is heavier, so the first is merged away.
  const added = (id: string, x: number, gain: number) =>
    ({
      ...circle,
      id,
      name: id,
      gain,
      motion: { mode: 'inherit' },
      frame: { x, y: 0.5, size: 0.08, rotation: 0 },
    }) as FieldObjectDefinition;
  const scene2 = (method: 'union' | 'intersection' | 'cut'): FieldDocument => ({
    ...scene.document,
    root: {
      ...scene.document.root,
      children: [
        scene.document.root.children[0],
        {
          ...living,
          children: [
            {
              ...shapes,
              aggregate: { ...shapes.aggregate!, method } as FieldGroupDefinition['aggregate'],
              memberMotion: { mode: 'gravity', settings: settings({ collision: 'merge' }) },
              children: [added('first', 0.49, 1), added('second', 0.51, 2)],
            } as FieldGroupDefinition,
          ],
        },
      ],
    },
  });
  for (const method of ['union', 'intersection', 'cut'] as const) {
    const document = scene2(method),
      state = runToMerge(document.root as MotionGroup),
      removed = removedObjects(state);
    expect(removed, method).toEqual(new Set(['first']));
    const merged = reducerOperands(document, refs, 'shapes', removed);
    expect(merged, method).toEqual(reducerOperands(disable(document, removed), refs, 'shapes'));
    // Union and Intersection keep the survivor rather than reading depth 0; Cut without its first child has
    // nothing to cut from and drops out, as with the first child disabled.
    expect(merged, method).toEqual(method === 'cut' ? [] : ['second']);
    expect(spatialStrength(state, 'second', 2)).toBe(3);
  }
});

test('the CPU sampler draws the mass well as the GPU does: -G·m/d in world units at any size (fx-895hb)', () => {
  const formula = sourceFormulas.find((item) => item.id === 'well')!;
  for (const size of [0.05, 0.3]) {
    const well = {
      id: 'well',
      name: 'Well',
      x: 0.5,
      y: 0.5,
      vx: 0,
      vy: 0,
      radius: size,
      strength: 1.5,
      offset: 0.25,
      softness: 0.12,
      shape: 'well',
      code: formula.expression,
      evaluate: formula.evaluate,
    };
    // n = 11 puts samples on tenths: column 9 of row 5 is 0.4 from the centre, column 7 is 0.2.
    const row = sampleLivingField([well], 11, 'sum')[5];
    for (const [column, d] of [
      [9, 0.4],
      [7, 0.2],
    ]) {
      // The authored offset shifts by strength × offset, as on the GPU.
      expect(row[column]).toBeCloseTo((-gravityConstant * 1.5) / d + 1.5 * 0.25, 10);
    }
  }
});

// Two unit masses in the softened well: the physics conserves their energy, so any change is the integrator's.
const wellDepth = (core: number) =>
  Math.abs(sourceFormulas.find((item) => item.id === 'well')!.evaluate(0, 0, 0, core));
const unitPair =
  (gravityOverrides: Partial<MotionSettings> = {}) =>
  (core: number, ra: number, speed: number) => [
    body(0.5 - ra / 2, 0.5, 0, -speed / 2, 1, core, 'gravity', gravityOverrides),
    body(0.5 + ra / 2, 0.5, 0, speed / 2, 1, core, 'gravity', gravityOverrides),
  ];

test('two masses falling through each other at default softness keep their energy to a share of the well depth', () => {
  for (const [core, impact] of [
    [0.012, 0],
    [0.012, 0.03],
    [0.006, 0.03],
  ]) {
    const pair = [
      body(0.3, 0.5 - impact / 2, 0, 0, 1, core, 'gravity'),
      body(0.7, 0.5 + impact / 2, 0, 0, 1, core, 'gravity'),
    ];
    const e0 = pairEnergy(pair),
      depth = wellDepth(core);
    let worst = 0;
    for (let step = 0; step < 8 * defaultSliceRate; step++) {
      advancePairBodies(pair, 1, slice, gravityConstant);
      worst = Math.max(worst, Math.abs(pairEnergy(pair) - e0));
    }
    // Fixed slices lose 1.2 of the depth here.
    expect(worst / depth).toBeLessThan(5e-3);
  }
});

test('a finer slice rate keeps the substep cap: a close pass at 1000 slices a second', () => {
  const core = 0.006,
    fine = 1000,
    pair = [body(0.3, 0.485, 0, 0, 1, core, 'gravity'), body(0.7, 0.515, 0, 0, 1, core, 'gravity')];
  const e0 = pairEnergy(pair);
  let worst = 0;
  for (let step = 0; step < 8 * fine; step++) {
    advancePairBodies(pair, 1, 1 / fine, gravityConstant);
    worst = Math.max(worst, Math.abs(pairEnergy(pair) - e0));
  }
  expect(worst / wellDepth(core)).toBeLessThan(5e-3);
});

test('an eccentric binary keeps its energy over 200 orbits', () => {
  const core = 0.012,
    ra = 0.3,
    rp = 0.02,
    a = (ra + rp) / 2,
    mu = 2 * gravityConstant;
  const pair = unitPair()(core, ra, Math.sqrt(mu * (2 / ra - 1 / a)));
  const e0 = pairEnergy(pair),
    steps = Math.round(200 * 2 * Math.PI * Math.sqrt((a * a * a) / mu) * defaultSliceRate);
  let carry: PairCarry | undefined;
  for (let step = 0; step < steps; step++) {
    carry = advancePairBodies(pair, 1, slice, gravityConstant, undefined, carry);
  }
  expect(Math.abs((pairEnergy(pair) - e0) / e0)).toBeLessThan(4e-4);
});

test('carried accelerations step like recomputed ones and are dropped when a body is edited', () => {
  const make = () => unitPair()(0.012, 0.3, 0.1);
  const carried = make(),
    fresh = make();
  let carry: PairCarry | undefined;
  for (let step = 0; step < 50; step++) {
    carry = advancePairBodies(carried, 1, slice, gravityConstant, undefined, carry);
    advancePairBodies(fresh, 1, slice, gravityConstant);
  }
  expect(carried).toEqual(fresh);
  // An edit between calls (here a strength) makes the carry stale: the step uses the new force.
  carried[1].strength = 3;
  fresh[1].strength = 3;
  advancePairBodies(carried, 1, slice, gravityConstant, undefined, carry);
  advancePairBodies(fresh, 1, slice, gravityConstant);
  expect(carried).toEqual(fresh);
});

test('Force strength 0 gives straight lines and 2 a tighter orbit, for Gravity and Coulomb', () => {
  for (const law of ['gravity', 'coulomb'] as const) {
    const flight = (forceStrength: number) => {
      const pair = [
        body(0.4, 0.5, 0.01, 0, 1, 0.01, law, { forceStrength }),
        body(0.6, 0.5, 0, 0.02, 1, 0.01, law, { forceStrength }),
      ];
      advancePairBodies(pair, defaultSliceRate, slice, gravityConstant);
      return pair;
    };
    const off = flight(0);
    expect([off[0].x, off[0].y, off[1].x, off[1].y]).toEqual(
      [0.41, 0.5, 0.6, 0.52].map((v) => expect.closeTo(v, 12)),
    );
    expect(Math.abs(flight(2)[0].vx - 0.01)).toBeGreaterThan(Math.abs(flight(1)[0].vx - 0.01));
  }
});

test('a saved motion setting under the old Coulomb strength key is refused', () => {
  const { forceStrength: _, ...old } = defaultMotionSettings;
  expect(() =>
    validateCompositionMotion({ mode: 'coulomb', settings: { ...old, coulombStrength: 1 } as never }),
  ).toThrow(/forceStrength/);
});

test('a Coulomb charge with default mass circles at v/(forceStrength·|Bz|) within 0.5% over 50 turns', () => {
  // With mass absent, q/m = sign(strength)·forceStrength, as in the built motion.
  for (const [strength, bz, forceStrength, v, law, rate] of [
    [0.01, 3, 1, 0.3, 'coulomb', defaultSliceRate],
    [-1, 2, 1, 0.1, 'coulomb', defaultSliceRate],
    [-0.5, -3, 3, 0.5, 'coulomb', 1],
    [0.5, 3, 3, 0.5, 'coulomb', 10_000],
  ] as const) {
    const dt = 1 / rate,
      charge = body(0.5, 0.5, v, 0, strength, 0.01, law, { bz, forceStrength }),
      omega = Math.sign(strength) * bz * forceStrength,
      radius = v / Math.abs(omega),
      slices = Math.round((50 * 2 * Math.PI * rate) / Math.abs(omega));
    // Clockwise for positive omega: the centre lies below a charge moving along +x.
    const centre = { x: 0.5, y: 0.5 - Math.sign(omega) * radius };
    let carry: PairCarry | undefined;
    let worst = 0;
    for (let done = 0; done < slices; done += 100) {
      carry = advancePairBodies(
        [charge],
        Math.min(100, slices - done),
        dt,
        gravityConstant,
        undefined,
        carry,
      );
      worst = Math.max(worst, Math.abs(Math.hypot(charge.x - centre.x, charge.y - centre.y) / radius - 1));
    }
    expect(worst).toBeLessThan(0.005);
    expect(Math.hypot(charge.vx, charge.vy)).toBeCloseTo(v, 8);
  }
});

test('a heavier Coulomb body has the mass-dependent cyclotron radius and turns stay within the cap', () => {
  const strength = 0.1,
    mass = 0.2,
    forceStrength = 0.5,
    bz = 3,
    speed = 0.15,
    charge = body(0.5, 0.5, speed, 0, strength, 0.01, 'coulomb', { mass, forceStrength, bz }),
    omega = (strength * forceStrength * bz) / mass,
    radius = speed / omega,
    centre = { x: 0.5, y: 0.5 - radius };
  let worst = 0;
  for (let step = 0; step < Math.round((50 * 2 * Math.PI * defaultSliceRate) / omega); step++) {
    advancePairBodies([charge], 1, slice, gravityConstant);
    worst = Math.max(worst, Math.abs(Math.hypot(charge.x - centre.x, charge.y - centre.y) / radius - 1));
  }
  expect(worst).toBeLessThan(0.005);
});

test('Coulomb merges add explicit masses and charge while preserving momentum', () => {
  const forceStrength = 0.5,
    a = body(0.45, 0.5, 0.2, 0, 0.1, 0.03, 'coulomb', { mass: 0.1, forceStrength, collision: 'merge' }),
    b = body(0.5, 0.5, 0, 0, 0.1, 0.03, 'coulomb', { mass: 0.3, forceStrength, collision: 'merge' });
  advancePairBodies([a, b], 1, slice, 0);
  expect(a.removed).toBe(true);
  expect(b.strength).toBeCloseTo(0.2, 12);
  expect(b.mass).toBeCloseTo(0.4, 12);
  expect(b.strength * forceStrength).toBeCloseTo(0.1, 12);
  expect(b.vx * b.mass!).toBeCloseTo(0.02, 12);
});

test('a merge keeps the sum of charges when inherited Force strengths differ', () => {
  const a = body(0.45, 0.5, 0.1, 0, 0.1, 0.03, 'coulomb', {
      mass: 0.3,
      forceStrength: 1,
      bz: 0.5,
      collision: 'merge',
    }),
    b = body(0.5, 0.5, 0, 0, 0.2, 0.03, 'coulomb', {
      mass: 0.1,
      forceStrength: 2,
      bz: 3,
      collision: 'merge',
    });
  advancePairBodies([a, b], 1, slice, 0);
  expect(b.removed).toBe(true);
  expect(a.strength).toBeCloseTo(0.3, 12);
  expect(a.charge).toBeCloseTo(0.5, 12);
  expect(a.mass).toBeCloseTo(0.4, 12);
  expect(a.vx * a.mass!).toBeCloseTo(0.03, 6);
});

test('Coulomb pair exchange uses each moving source charge symmetrically', () => {
  const a = body(0.4, 0.5, 0, 0, 0.1, 0.01, 'coulomb', { mass: 0.1, forceStrength: 2 }),
    b = body(0.6, 0.5, 0, 0, -0.2, 0.01, 'coulomb', { mass: 0.1, forceStrength: 1 });
  advancePairBodies([a, b], 1, slice, gravityConstant);
  expect(a.vx).toBeGreaterThan(0);
  expect(b.vx).toBeLessThan(0);
  expect(a.vx).toBeCloseTo(-b.vx, 11);
});

test('equal effective opposite charges merge to a neutral mechanical survivor', () => {
  const a = body(0.45, 0.5, 0.2, 0, 0.1, 0.03, 'coulomb', {
      mass: 0.1,
      forceStrength: 2,
      collision: 'merge',
    }),
    b = body(0.5, 0.5, 0, 0, -0.2, 0.03, 'coulomb', {
      mass: 0.3,
      forceStrength: 1,
      collision: 'merge',
    });
  advancePairBodies([a, b], 1, slice, 0);
  expect(a.removed).toBe(true);
  expect(b.removed).toBeFalsy();
  expect(b.charge).toBe(0);
  expect(b.mass).toBeCloseTo(0.4, 12);
  expect(b.vx * b.mass!).toBeCloseTo(0.02, 12);

  const third = body(0.8, 0.5, 0, 0, 1, 0.01, 'coulomb');
  advancePairBodies([b, third], 1, slice, gravityConstant);
  expect(third.vx).toBe(0);
  expect(b.vx).toBeCloseTo(0.05, 12);
});

test('mixed Gravity and Coulomb laws Bounce together but do not Merge', () => {
  const bouncing = [
    body(0.45, 0.5, 0.1, 0, 1, 0.03, 'gravity', { collision: 'bounce' }),
    body(0.5, 0.5, -0.1, 0, 1, 0.03, 'coulomb', { collision: 'bounce' }),
  ];
  advancePairBodies(bouncing, 1, slice, 0);
  expect(bouncing.every((item) => !item.removed)).toBe(true);
  expect(Math.hypot(bouncing[1].x - bouncing[0].x, bouncing[1].y - bouncing[0].y)).toBeCloseTo(0.06, 12);

  const merging = [
    body(0.45, 0.5, 0, 0, 1, 0.03, 'gravity', { collision: 'merge' }),
    body(0.5, 0.5, 0, 0, 1, 0.03, 'coulomb', { collision: 'merge' }),
  ];
  advancePairBodies(merging, 1, slice, 0);
  expect(merging.every((item) => !item.removed)).toBe(true);
  expect(merging.map((item) => item.strength)).toEqual([1, 1]);
});

test('spatial Coulomb merge preserves neutral mechanics through third-body steps and Reset', () => {
  const root = node(
    'root',
    [
      leaf('positive', {
        gain: 0.1,
        frame: { x: 0.45, y: 0.5, size: 0.3, rotation: 0 },
        initialVelocity: { x: 0.2, y: 0 },
        motion: { mode: 'coulomb', settings: settings({ mass: 0.1, forceStrength: 2, collision: 'merge' }) },
      }),
      leaf('negative', {
        gain: -0.2,
        frame: { x: 0.5, y: 0.5, size: 0.3, rotation: 0 },
        motion: { mode: 'coulomb', settings: settings({ mass: 0.3, forceStrength: 1, collision: 'merge' }) },
      }),
      leaf('third', {
        gain: 0.1,
        frame: { x: 0.85, y: 0.5, size: 0.1, rotation: 0 },
        motion: { mode: 'coulomb', settings: settings({ mass: 0.1, forceStrength: 2, collision: 'merge' }) },
      }),
    ],
    { memberMotion: { mode: 'coulomb', settings: settings({ collision: 'merge' }) } },
  ) as MotionGroup;
  const initial = createSpatialState(root);
  let state = advanceSpatialState(root, initial, slice, defaultSliceRate);
  expect(removedObjects(state)).toEqual(new Set(['positive']));
  expect(state.poses.negative.removed).toBeFalsy();
  expect(state.poses.negative.velocity.x).toBeCloseTo(0.05, 2);
  const thirdVelocity = state.poses.third.velocity;
  state = advanceSpatialState(root, state, slice, defaultSliceRate);
  expect(state.poses.third.velocity).toEqual(thirdVelocity);
  const reset = createSpatialState(root);
  expect(reset.poses.positive.removed).toBeFalsy();
  expect(reset.poses.negative).toEqual(initial.poses.negative);
});

test('successive Gravity contacts keep merged inertia for Merge and Bounce', () => {
  const mergingRoot = node(
    'root',
    [
      leaf('a', {
        gain: 1,
        frame: { x: 0.4, y: 0.5, size: 0.3, rotation: 0 },
        initialVelocity: { x: 0.3, y: 0 },
        motion: { mode: 'gravity', settings: settings({ forceStrength: 0, collision: 'merge' }) },
      }),
      leaf('b', {
        gain: 1,
        frame: { x: 0.45, y: 0.5, size: 0.3, rotation: 0 },
        initialVelocity: { x: 0.3, y: 0 },
        motion: { mode: 'gravity', settings: settings({ forceStrength: 0, collision: 'merge' }) },
      }),
      leaf('c', {
        gain: 1,
        frame: { x: 0.55, y: 0.5, size: 0.3, rotation: 0 },
        motion: { mode: 'gravity', settings: settings({ forceStrength: 0, collision: 'merge' }) },
      }),
      leaf('d', {
        gain: 1,
        frame: { x: 0.7, y: 0.5, size: 0.3, rotation: 0 },
        initialVelocity: { x: -0.2, y: 0 },
        motion: { mode: 'gravity', settings: settings({ forceStrength: 0, collision: 'merge' }) },
      }),
    ],
    { memberMotion: { mode: 'gravity', settings: settings({ forceStrength: 0, collision: 'merge' }) } },
  ) as MotionGroup;
  let state = advanceSpatialState(mergingRoot, createSpatialState(mergingRoot), slice, defaultSliceRate);
  expect(removedObjects(state)).toEqual(new Set(['b']));
  for (let frame = 0; frame < 100 && !state.poses.c.removed; frame++) {
    state = advanceSpatialState(mergingRoot, state, slice, defaultSliceRate);
  }
  expect(state.poses.c.removed).toBe(true);
  expect(state.poses.a.absorbedStrength).toBe(2);
  expect(state.poses.a.velocity.x).toBeCloseTo(0.2, 12);

  const bouncingRoot = {
    ...mergingRoot,
    children: mergingRoot.children.map((child) => ({
      ...child,
      motion: { mode: 'gravity' as const, settings: settings({ forceStrength: 0, collision: 'bounce' }) },
    })),
    memberMotion: { mode: 'gravity' as const, settings: settings({ forceStrength: 0, collision: 'bounce' }) },
  } as MotionGroup;
  for (let frame = 0; frame < 200 && state.poses.a.velocity.x > 0.15; frame++) {
    state = advanceSpatialState(bouncingRoot, state, slice, defaultSliceRate);
  }
  expect(state.poses.a.velocity.x).toBeCloseTo(0, 12);
  expect(state.poses.d.velocity.x).toBeCloseTo(0.4, 12);
  expect(removedObjects(state)).toEqual(new Set(['b', 'c']));
});

test('Gravity never turns under a saved Bz setting and rejects Bz at validation', () => {
  const gravity = body(0.5, 0.5, 0.2, 0, 1, 0.01, 'gravity', { bz: 3 });
  advancePairBodies([gravity], 240, slice, 0);
  expect(gravity.x).toBeCloseTo(0.5 + 0.2, 8);
  expect(gravity.y).toBe(0.5);
  expect(() => validateCompositionMotion({ mode: 'gravity', settings: settings({ bz: 0 }) })).toThrow(
    /Coulomb/,
  );
});

test('a Coulomb mass below the actual q·Bz turn limit fails closed', () => {
  const invalid = body(0.5, 0.5, 0.1, 0, 1000, 0.01, 'coulomb', { mass: 1, forceStrength: 3, bz: 3 });
  expect(() => advancePairBodies([invalid], 1, slice, gravityConstant)).toThrow(/turn-rate limit/);
});

test('a charge beside a fixed charge drifts at E/Bz whatever its mass or sign (fx-3k0hq)', () => {
  const S = 2,
    r = 1,
    bz = 3,
    forceStrength = 1,
    // E = G·F·S/r² per unit charge at the mean radius, drift E/Bz over the F·Bz turn rate's whole periods.
    expected = (gravityConstant * forceStrength * S) / (r * r * bz) / forceStrength;
  const periods = 5,
    seconds = (periods * 2 * Math.PI) / (forceStrength * bz);
  const drifts = [0.25, 0.5, -0.5].map((strength) => {
    const fixed = body(0, 0.5, 0, 0, S, 0.01),
      mobile = body(r, 0.5, 0, 0, strength, 0.01, 'coulomb', { bz, forceStrength });
    // Like charges push, so E points along +x and the drift is along -y; unlike charges draw in, E reverses with q.
    advancePairBodies([fixed, mobile], Math.round(seconds * defaultSliceRate), slice, gravityConstant);
    return -(mobile.y - 0.5) / seconds;
  });
  for (const drift of drifts) {
    expect(Math.abs(drift / expected - 1)).toBeLessThan(0.03);
  }
});

test('an absent Bz and Bz 0 move a pair identically (fx-3k0hq)', () => {
  const run = (overrides: Partial<MotionSettings>) => {
    const pair = [
      body(0.4, 0.5, 0, 0.3, 1, 0.02, 'coulomb', overrides),
      body(0.6, 0.5, 0, -0.3, -1, 0.02, 'coulomb', overrides),
    ];
    advancePairBodies(pair, 480, slice, gravityConstant);
    return pair.map(({ x, y, vx, vy }) => [x, y, vx, vy]);
  };
  expect(run({ bz: 0 })).toEqual(run({}));
});
