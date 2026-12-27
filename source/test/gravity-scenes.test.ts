import { expect, test } from 'vite-plus/test';

import { gravityConstant } from '../field';
import { layerOf } from '../looks';
import type { FieldGroupDefinition, ScalarFieldObject } from '../model/field-document';
import { sliceRateOf } from '../model/field-document';
import { applyFieldEdits, type FieldEditOperation } from '../model/field-edits';
import { createFieldScene, figureEightScale, type FieldSceneId } from '../model/field-scenes';
import { dropPlanet, gravityOrbitPlan, sandboxSystem } from '../model/gravity-orbit';
import { scalarObjectDefaults } from '../model/scalar-document';
import { advanceSpatialState, createSpatialState, type SpatialRuntimeState } from '../runtime/spatial-state';

/** One scene visit, in scene seconds: what every claim below must hold for. */
const visit = 120;

test('authored orbit speeds use the heaviest Still sibling and the scaled group chart', () => {
  const { document } = createFieldScene('gravity-sandbox');
  const living = document.root;
  const system = living.children[0] as FieldGroupDefinition;
  const star = system.children[0] as ScalarFieldObject;
  const body: ScalarFieldObject = {
    ...star,
    id: 'body',
    motion: { mode: 'inherit' },
    gain: 1,
    frame: { ...star.frame, x: 0.75 },
    initialVelocity: { x: 0.2, y: 0.1 },
  };
  const rootWith = (...children: FieldGroupDefinition['children']): FieldGroupDefinition => ({
    ...document.root,
    children: [
      {
        ...system,
        frame: { ...system.frame, size: 0.5, rotation: Math.PI / 2 },
        memberMotion: {
          ...system.memberMotion,
          settings: { ...system.memberMotion.settings!, forceStrength: 2 },
        },
        children,
      },
    ],
  });
  const plan = gravityOrbitPlan(rootWith(star, body), body.id);
  if ('reason' in plan) {
    throw Error(plan.reason);
  }
  const speed = Math.sqrt((gravityConstant * star.gain * 2) / 0.125) / 0.5;
  expect(plan.center).toBe(star.name);
  expect(plan.circular.x).toBeCloseTo(0);
  expect(plan.circular.y).toBeCloseTo(speed);
  expect(plan.escape.y).toBeCloseTo(speed * Math.SQRT2);
  expect(gravityOrbitPlan(rootWith(star, { ...star, id: 'other' }, body), body.id)).toMatchObject({
    reason: expect.stringContaining('equal mass'),
  });
  expect(
    gravityOrbitPlan(rootWith(star, { ...body, frame: { ...body.frame, x: 0.501 } }), body.id),
  ).toMatchObject({ reason: expect.stringContaining('softened core') });

  const before = { ...document, root: rootWith(star, body) };
  const orbit: FieldEditOperation = { kind: 'set-gravity-orbit-speed', target: body.id, speed: 'circular' };
  const accepted = applyFieldEdits(before, [
    { kind: 'patch-scalar-values', targets: [star.id], patch: { gain: star.gain * 4 } },
    orbit,
  ]);
  const updated = createSpatialState(accepted.document.root).poses[body.id];
  expect(updated.velocity.y).toBeCloseTo(2 * speed);
  expect(accepted.spatialTargets).toContain(body.id);
  expect(applyFieldEdits(accepted.document, accepted.inverse).document).toEqual(before);
  expect(() =>
    applyFieldEdits(before, [
      { kind: 'patch-spatial-transform', target: body.id, patch: { frame: { x: 0.501 } } },
      orbit,
    ]),
  ).toThrow('softened core');
});

type Pose = { x: number; y: number; vx: number; vy: number; mass: number };

/** The scene's gravity system and a stepper over its real path, at the scene's own slice rate unless given one. */
function open(id: FieldSceneId, rate?: number) {
  const { document } = createFieldScene(id),
    living = document.root.children[0] as FieldGroupDefinition,
    // Lagrange points show more than the bodies' own potential, so their group lies one deeper.
    system = id === 'gravity-lagrange' ? (living.children[0] as FieldGroupDefinition) : living,
    slices = rate ?? sliceRateOf(document);
  let state: SpatialRuntimeState = createSpatialState(document.root);
  const poses = (): Record<string, Pose> =>
    Object.fromEntries(
      system.children.map((child) => {
        const pose = state.poses[child.id];
        return [
          child.id,
          {
            x: pose.frame.x,
            y: pose.frame.y,
            vx: pose.velocity.x,
            vy: pose.velocity.y,
            mass: (child as ScalarFieldObject).gain,
          },
        ];
      }),
    );
  /** Runs to scene time `until`, calling `each` after every 1/60 s frame. */
  const run = (until: number, each?: (bodies: Record<string, Pose>, time: number) => void) => {
    while (state.time < until - 1e-9) {
      state = advanceSpatialState(document.root, state, 1 / 60, slices);
      each?.(poses(), state.time);
    }
    return poses();
  };
  return { poses, run };
}

const energy = (bodies: readonly Pose[]) => {
  let total = 0;
  for (const [i, a] of bodies.entries()) {
    total += (a.mass * (a.vx * a.vx + a.vy * a.vy)) / 2;
    for (const b of bodies.slice(i + 1)) {
      total -= (gravityConstant * a.mass * b.mass) / Math.hypot(a.x - b.x, a.y - b.y);
    }
  }
  return total;
};

/** Angle of `body` ahead of (negative) or behind the planet as seen from the Sun, in degrees. */
const fromPlanet = (bodies: Record<string, Pose>, body: string) => {
  const { sun, planet } = bodies,
    turn =
      Math.atan2(bodies[body].y - sun.y, bodies[body].x - sun.x) -
      Math.atan2(planet.y - sun.y, planet.x - sun.x);
  return (Math.atan2(Math.sin(turn), Math.cos(turn)) * 180) / Math.PI;
};

test('the figure-eight closes on itself after every lap of a visit, at the default and a coarse slice rate', () => {
  const { length, mass } = figureEightScale,
    lap = (6.32591398 * length) / Math.sqrt((gravityConstant * mass) / length);
  for (const rate of [undefined, 60]) {
    const scene = open('gravity-figure-eight', rate),
      start = scene.poses();
    let next = lap,
      worst = 0;
    scene.run(visit, (bodies, time) => {
      if (time >= next) {
        next += lap;
        for (const id of Object.keys(start)) {
          worst = Math.max(worst, Math.hypot(bodies[id].x - start[id].x, bodies[id].y - start[id].y));
        }
      }
    });
    // Measured 0.0074 world after 23 laps of a 0.65-wide figure; a figure coming apart drifts by its width.
    expect(worst, `rate ${rate}`).toBeLessThan(0.02);
  }
});

test('Binary stars stay bound on their ellipse for a visit', () => {
  const scene = open('gravity-binary-stars'),
    start = energy(Object.values(scene.poses()));
  let near = Infinity,
    far = 0;
  const end = scene.run(visit, ({ primary, companion }) => {
    const apart = Math.hypot(primary.x - companion.x, primary.y - companion.y);
    near = Math.min(near, apart);
    far = Math.max(far, apart);
  });
  expect(start).toBeLessThan(0);
  expect(Math.abs(energy(Object.values(end)) / start - 1)).toBeLessThan(1e-4);
  // Semi-major axis 0.26, eccentricity 0.4: periapsis 0.156, apoapsis 0.364.
  expect(near).toBeGreaterThan(0.15);
  expect(far).toBeLessThan(0.37);
});

test('Two galaxies loads moving cores, source-frame rings, and a real pass', () => {
  const scene = open('gravity-two-galaxies'),
    definition = createFieldScene('gravity-two-galaxies'),
    ribbons = layerOf(definition.workspace.viewState.views[0].look, 'ribbons')!;
  expect(ribbons).toMatchObject({
    follow: 'fall',
    start: 'sources',
    sourceRing: { inner: 0.08, outer: 0.15 },
    lifetime: 25,
  });
  const start = scene.poses();
  expect(Object.keys(start)).toEqual(['galaxy-a', 'galaxy-b']);
  expect(start['galaxy-a'].vx).toBeCloseTo(-start['galaxy-b'].vx, 12);
  expect(start['galaxy-a'].mass).toBe(1);
  expect(start['galaxy-b'].mass).toBe(1);
  // A bounce off a wall would change how they turn about the middle.
  const turn = (bodies: Record<string, Pose>) =>
    Object.values(bodies).reduce((sum, { x, y, vx, vy }) => sum + (x - 0.5) * vy - (y - 0.5) * vx, 0);
  let closest = Infinity;
  const end = scene.run(5, (bodies) => {
    closest = Math.min(
      closest,
      Math.hypot(bodies['galaxy-a'].x - bodies['galaxy-b'].x, bodies['galaxy-a'].y - bodies['galaxy-b'].y),
    );
  });
  const finalDistance = Math.hypot(
    end['galaxy-a'].x - end['galaxy-b'].x,
    end['galaxy-a'].y - end['galaxy-b'].y,
  );
  expect(closest).toBeLessThan(0.1);
  expect(finalDistance).toBeGreaterThan(closest * 2);
  const later = scene.run(40, (bodies) => {
    expect(Math.max(...Object.values(bodies).map(({ x }) => Math.abs(x - 0.5)))).toBeLessThan(0.65);
  });
  expect(turn(later)).toBeCloseTo(turn(start), 6);
});

test('Trojans keep to their Lagrange points 60° from the planet, and the swinging ones circle them, for a visit', () => {
  const scene = open('gravity-lagrange'),
    range: Record<string, [number, number]> = {};
  scene.run(visit, (bodies) => {
    for (const id of ['leading', 'trailing', 'leading-swing', 'trailing-swing']) {
      const angle = fromPlanet(bodies, id);
      range[id] = [Math.min(range[id]?.[0] ?? angle, angle), Math.max(range[id]?.[1] ?? angle, angle)];
    }
  });
  for (const [id, sign] of [
    ['leading', -1],
    ['trailing', 1],
  ] as const) {
    expect(range[id][0] * sign).toBeGreaterThan(50);
    expect(range[id][1] * sign).toBeLessThan(70);
    expect(Math.min(...range[`${id}-swing`].map((angle) => angle * sign))).toBeGreaterThan(20);
    expect(Math.max(...range[`${id}-swing`].map((angle) => angle * sign))).toBeLessThan(120);
  }
});

test('Solar system planets keep their ellipses round the Sun for a visit', () => {
  const scene = open('gravity-solar-system'),
    start = scene.poses(),
    range: Record<string, [number, number]> = {};
  const end = scene.run(visit, (bodies) => {
    for (const id of Object.keys(bodies).filter((key) => key !== 'sun')) {
      const r = Math.hypot(bodies[id].x - bodies.sun.x, bodies[id].y - bodies.sun.y);
      range[id] = [Math.min(range[id]?.[0] ?? r, r), Math.max(range[id]?.[1] ?? r, r)];
    }
  });
  for (const [id, [near, far]] of Object.entries(range)) {
    const r = Math.hypot(start[id].x - start.sun.x, start[id].y - start.sun.y);
    // Each starts at periapsis; Mercury's apoapsis is 1.5 times it, the rest stay near round. Planets 4 times heavier
    // pulled Neptune into the Sun within a visit.
    expect(near / r, id).toBeGreaterThan(0.98);
    expect(far / r, id).toBeLessThan(1.55);
  }
  expect(Math.hypot(end.sun.x - 0.5, end.sun.y - 0.5)).toBeLessThan(0.02);
});

test('a mass added beside the Sandbox star and thrown sideways orbits it for a visit', () => {
  for (const speed of [0.4, 0.7]) {
    const scene = createFieldScene('gravity-sandbox'),
      living = scene.document.root as FieldGroupDefinition,
      system = living.children[0] as FieldGroupDefinition,
      [star] = system.children;
    // What Add gives (a well of strength 1), 0.2 right of the star, thrown up the screen.
    const thrown: ScalarFieldObject = {
      ...scalarObjectDefaults('thrown'),
      kind: 'field',
      name: 'Mass well',
      frame: { x: 0.7, y: 0.5, size: 0.18, rotation: 0 },
      initialVelocity: { x: 0, y: -speed },
      gain: 1,
      offset: 0,
      producer: { kind: 'influence', formula: 'well', softness: 0.12 },
    };
    const root = {
      ...scene.document.root,
      children: [{ ...system, children: [star, thrown] }],
    };
    let state = createSpatialState(root),
      widest = 0,
      previousAngle = 0,
      turn = 0;
    while (state.time < visit - 1e-9) {
      state = advanceSpatialState(root, state, 1 / 60, sliceRateOf(scene.document));
      const [a, b] = [state.poses[star.id].frame, state.poses.thrown.frame];
      widest = Math.max(widest, Math.hypot(a.x - b.x, a.y - b.y));
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const delta = angle - previousAngle;
      turn += Math.atan2(Math.sin(delta), Math.cos(delta));
      previousAngle = angle;
      for (const frame of [a, b]) {
        // Never reaching the walls at 0.02 and 0.98: the orbit is the star's, not the box's.
        expect(Math.min(frame.x, frame.y, 1 - frame.x, 1 - frame.y), `speed ${speed}`).toBeGreaterThan(0.03);
      }
    }
    expect(widest, `speed ${speed}`).toBeLessThan(0.45);
    expect(Math.abs(turn), `speed ${speed}`).toBeGreaterThan(2 * Math.PI);
  }
});

test('a click beside the Sandbox star drops a planet on a round orbit, and none inside the star', () => {
  let { document } = createFieldScene('gravity-sandbox');
  const drop = (at: { x: number; y: number }, id: string) => {
    const system = sandboxSystem(document.root)!,
      operations = dropPlanet(document.root, system, at, id);
    if (operations.length) {
      ({ document } = applyFieldEdits(document, operations));
    }
    return operations.length > 0;
  };
  expect(drop({ x: 0.51, y: 0.5 }, 'inside')).toBe(false);
  expect(drop({ x: 0.8, y: 0.5 }, 'planet')).toBe(true);
  let state = createSpatialState(document.root);
  while (state.time < 20) {
    state = advanceSpatialState(document.root, state, 1 / 60, sliceRateOf(document));
    const { x, y } = state.poses.planet.frame;
    expect(Math.abs(Math.hypot(x - 0.5, y - 0.5) - 0.3)).toBeLessThan(0.01);
  }
  for (let k = 0; k < 14; k++) {
    drop({ x: 0.5, y: 0.2 + 0.01 * k }, `more-${k}`);
  }
  // The star and the newest twelve.
  expect(sandboxSystem(document.root)!.children).toHaveLength(13);
  expect(sandboxSystem(document.root)!.children.some(({ id }) => id === 'planet')).toBe(false);
});
