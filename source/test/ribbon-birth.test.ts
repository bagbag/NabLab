// Ribbon births (fx-pe7dq): the orbit birth's CPU twin of field-particles-step.wgsl's particle_launch, fed by the same
// six reads as fall's gradient and Hessian, and the Look setting's defaults and validation.
import { expect, test } from 'vite-plus/test';

import { influenceSizeGain, sourceFormulas } from '../field';
import { copyLook, createLook, layerOf, passLook, patchLook, ribbonLook, ribbonSettings } from '../looks';
import type { FieldRef } from '../model/field-output';
import { defaultMainWorkspace, validateMainWorkspace } from '../model/field-workspace';

const probe = 0.002,
  well = { x: 0.5, y: 0.5, size: 0.1, softness: 0.4 },
  formula = sourceFormulas.find(({ id }) => id === 'well')!.evaluate,
  gain = influenceSizeGain('well', well.size),
  potential = (x: number, y: number, up = 1) =>
    up * gain * formula((x - well.x) / well.size, (y - well.y) / well.size, 0, well.softness);

/** particle_launch for orbit: the seven reads of an orbit birth's first step, then sense·sqrt(S)·|g|/sqrt(Htt)·t. */
function orbitVelocity(at: readonly [number, number], strength: number, sense: 1 | -1, up = 1) {
  const [x, y] = at,
    [e, w, s, n, c, d, m] = [
      potential(x + probe, y, up),
      potential(x - probe, y, up),
      potential(x, y + probe, up),
      potential(x, y - probe, up),
      potential(x, y, up),
      potential(x + probe, y + probe, up),
      potential(x - probe, y - probe, up),
    ];
  const gx = (e - w) / (2 * probe),
    gy = (s - n) / (2 * probe),
    hxx = (e + w - 2 * c) / probe ** 2,
    hyy = (s + n - 2 * c) / probe ** 2,
    hxy = (d + m - e - w - s - n + 2 * c) / (2 * probe ** 2),
    size = Math.hypot(gx, gy),
    tx = gy / size,
    ty = -gx / size,
    along = tx * (hxx * tx + hxy * ty) + ty * (hxy * tx + hyy * ty);
  if (!(size > 0 && along > 0)) {
    return [0, 0];
  }
  const speed = (sense * Math.sqrt(strength) * size) / Math.sqrt(along);
  return [speed * tx, speed * ty];
}

test.each([0.1, 0.2, 0.4])('orbit births at r = %s move at the circular speed sqrt(G·m/r)', (r) => {
  for (const [angle, strength] of [
    [0, 1],
    [Math.PI / 4, 1],
    [0.7, 1],
    [2.4, 4],
    [-2.2, 1],
  ]) {
    const [vx, vy] = orbitVelocity([well.x + r * Math.cos(angle), well.y + r * Math.sin(angle)], strength, 1);
    // The well's pull is 0.02/r², scaled by the strength; the same speed, tangent to the circle.
    expect(Math.hypot(vx, vy) / Math.sqrt((strength * 0.02) / r)).toBeCloseTo(1, 2);
    expect(vx * Math.cos(angle) + vy * Math.sin(angle)).toBeCloseTo(0, 3);
    // Sense 1 turns counter-clockwise on screen, where y is down.
    expect(Math.cos(angle) * vy - Math.sin(angle) * vx).toBeLessThan(0);
  }
});

test('orbit births rest on a peak', () => {
  const [vx, vy] = orbitVelocity([well.x + 0.2, well.y], 1, 1);
  expect(Math.hypot(vx, vy)).toBeGreaterThan(0);
  expect(orbitVelocity([well.x + 0.2, well.y], 1, 1, -1)).toEqual([0, 0]);
});

test('source-frame ring births carry a moving core through one near-circular orbit', () => {
  const radius = 0.1,
    coreVelocity = 0.14,
    mu = 0.02,
    circular = orbitVelocity([well.x + radius, well.y], 1, 1),
    eccentricity = (x: number, y: number, vx: number, vy: number) => {
      const r = Math.hypot(x, y),
        angular = x * vy - y * vx;
      return Math.hypot((vy * angular) / mu - x / r, (-vx * angular) / mu - y / r);
    };
  let x = radius,
    y = 0,
    vx = circular[0],
    vy = circular[1];
  // The core-frame orbit is unaffected by uniform translation when birth velocity includes the core's velocity.
  const inheritedWorldVelocity = [vx + coreVelocity, vy];
  vx = inheritedWorldVelocity[0] - coreVelocity;
  vy = inheritedWorldVelocity[1];
  let maximum = eccentricity(x, y, vx, vy);
  const dt = 1 / 120;
  for (let step = 0; step < (2 * Math.PI * Math.sqrt(radius ** 3 / mu)) / dt; step++) {
    const r0 = Math.hypot(x, y),
      ax = (-mu * x) / r0 ** 3,
      ay = (-mu * y) / r0 ** 3,
      nextX = x + vx * dt + 0.5 * ax * dt ** 2,
      nextY = y + vy * dt + 0.5 * ay * dt ** 2,
      r1 = Math.hypot(nextX, nextY),
      nextAx = (-mu * nextX) / r1 ** 3,
      nextAy = (-mu * nextY) / r1 ** 3;
    vx += 0.5 * (ax + nextAx) * dt;
    vy += 0.5 * (ay + nextAy) * dt;
    x = nextX;
    y = nextY;
    maximum = Math.max(maximum, eccentricity(x, y, vx, vy));
  }
  expect(maximum).toBeLessThan(0.1);
  expect(eccentricity(radius, 0, circular[0], circular[1] - coreVelocity)).toBeGreaterThan(0.1);
});

test('ribbons are born at rest unless a Look sets a birth, and only fall uses one', () => {
  const flow = { object: 'f', output: 'velocity' } as FieldRef,
    slope = { object: 's', output: 'value' } as FieldRef,
    look = createLook('color-field'),
    beam = { kind: 'beam', direction: 1, speed: 0.5 } as const,
    ribbons = (ref: FieldRef, change: object) =>
      ribbonLook(
        passLook(patchLook(look, { layers: { ribbons: { hidden: undefined, ...change } } }), ref).look,
        ref,
      );
  expect(ribbons(slope, {}).birth).toEqual({ kind: 'none' });
  expect(ribbons(slope, { follow: 'fall', birth: beam }).birth).toEqual(beam);
  expect(ribbons(slope, { birth: beam }).birth).toEqual({ kind: 'none' });
  expect(ribbons(flow, { follow: 'fall', birth: beam }).birth).toEqual({ kind: 'none' });
  expect(ribbons(slope, { start: 'sources' }).sourceRing).toBeUndefined();
  expect(
    ribbons(slope, {
      follow: 'fall',
      start: 'sources',
      sourceRing: { inner: 0.08, outer: 0.15 },
    }).sourceRing,
  ).toEqual({ inner: 0.08, outer: 0.15 });
  expect(ribbonSettings.lifetime.max).toBe(30);
  // A copy owns its birth.
  const copy = copyLook(patchLook(look, { layers: { ribbons: { birth: beam } } }));
  expect(layerOf(copy, 'ribbons')!.birth).toEqual(beam);
  expect(layerOf(copy, 'ribbons')!.birth).not.toBe(beam);
});

test('workspace validation accepts source-frame ring and birth settings and refuses bad ones', () => {
  const roles = { painted: 'p', living: 'l', scalarAggregate: 's' },
    make = (ribbon: object) => {
      const chosen = patchLook(createLook('color-field'), { layers: { ribbons: ribbon as never } });
      return defaultMainWorkspace(roles, { painted: chosen, living: chosen });
    };
  for (const settings of [
    { kind: 'none' },
    { kind: 'beam', direction: -2, speed: 0.5 },
    { kind: 'orbit', sense: -1 },
  ]) {
    expect(() => validateMainWorkspace(make({ birth: settings })), JSON.stringify(settings)).not.toThrow();
  }
  expect(() =>
    validateMainWorkspace(make({ start: 'sources', sourceRing: { inner: 0.08, outer: 0.15 }, lifetime: 25 })),
  ).not.toThrow();
  for (const settings of [
    { kind: 'spiral' },
    { kind: 'beam', direction: Infinity, speed: 0.5 },
    { kind: 'beam', direction: 0, speed: 0 },
    { kind: 'orbit', sense: 2 },
  ]) {
    expect(() => validateMainWorkspace(make({ birth: settings })), JSON.stringify(settings)).toThrow();
  }
  expect(() => validateMainWorkspace(make({ sourceRing: { inner: 0, outer: 0.15 } }))).toThrow();
  expect(() => validateMainWorkspace(make({ sourceRing: { inner: 0.08, outer: 0.5 } }))).toThrow();
});
