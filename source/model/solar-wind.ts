import { createMagnetGas, type MagnetGasSetup, type Wind } from './magnet-gas';

/**
 * The solar wind against the Earth's magnet, in the plane through the sun and the poles, y north and the sun at the left.
 * Units: lengths in ten Earth radii (about where the front stands in space), density and speed in those of a usual wind;
 * a time unit is then the 160 s that a wind of 400 km/s takes for ten Earth radii.
 *
 * The magnet is one of the plane, without end into the picture. Its field falls as 1/r² and not 1/r³, so the front stands
 * at the fourth root of the wind's pressure and not the sixth, field lines r = L·cos(latitude) meet the Earth nearer the
 * poles than r = L·cos²(latitude), and what the wind carries cannot slip past at the sides: a wind with its field north
 * piles field up before the front for as long as it blows.
 */
export const usualWind: Wind = { density: 1, speed: 1, pressure: 1 / ((5 / 3) * 6 ** 2), field: 0 };
/** The unit of speed in km/s: that of a usual wind in space. */
export const speedUnit = 400;
/** Set so that the front stands near 1 in the usual wind. */
export const earthMoment = 0.727;
/** The ball the gas ends at: three Earth radii, as models of the real one do, since the field inside is too strong. */
export const ballRadius = 0.3;
/** Magnetic waves run at most this fast: gas too thin for its field is made as dense as that takes. */
export const waveLimit = 4;

// The field is only used outside the ball; this keeps it finite in its middle.
const square = (x: number, y: number) => Math.max(x * x + y * y, 0.01);

/** A magnet of the plane, its axis `tilt` from north towards the sun's far side: its field, and A0 with B0 = curl(A0). */
export function planeMagnet(moment: number, tilt: number) {
  const mx = moment * Math.sin(tilt),
    my = moment * Math.cos(tilt);
  return {
    potential: (x: number, y: number) => (my * x - mx * y) / square(x, y),
    field: (x: number, y: number) => {
      const q = square(x, y),
        s = my * x - mx * y;
      return [(-mx * q - 2 * y * s) / (q * q), (2 * x * s - my * q) / (q * q)] as const;
    },
  };
}

/**
 * Where the nose of the front stands before a plane magnet, for the gas pressure at the nose: the exact solution of J.
 * Hurley, Interaction between the solar wind and the geomagnetic field (New York University, 1961; NASA NTRS 19630007463).
 */
export const planeFront = (moment: number, pressure: number) =>
  1.351 * (moment ** 2 / (2 * pressure)) ** 0.25;

/** Gas, density and pressure, that fills space before the wind arrives. */
export const stillGas = { density: 0.1, pressure: 0.005 } as const;
export const leastPressure = 1e-3;

/** The pressure of a wind that is `mach` times as fast as its sound. */
export const windPressure = (density: number, speed: number, mach: number) =>
  (density * speed ** 2) / ((5 / 3) * mach ** 2);

/** The ball for a magnet: its gas is as dense as `waveLimit` takes at its edge. */
export const earthBall = (moment: number) => ({
  radius: ballRadius,
  density: (moment / ballRadius ** 2 / waveLimit) ** 2,
  pressure: 0.05,
  slip: 0.02,
});

/** The plane from 4 units before the Earth to `right` behind it, 4.5 to both sides, on `cells` cells a unit. */
export function windSetup(cells: number, wind: Wind, tilt: number, right: number): MagnetGasSetup {
  const [left, side] = [-4, 4.5];
  return {
    columns: (right - left) * cells,
    rows: 2 * side * cells,
    cell: 1 / cells,
    gamma: 5 / 3,
    resistivity: 0,
    origin: [left, -side],
    wind,
    background: planeMagnet(earthMoment, tilt).field,
    waveLimit,
    leastPressure,
    body: earthBall(earthMoment),
  };
}

/**
 * Wind and magnet just before the wind arrives: it comes up to `distance` before the Earth, and its edge mirrors the
 * magnet's field, as a conductor does.
 */
export function createSolarWind(cells: number, wind = usualWind, tilt = 0.2, distance = 2) {
  const magnet = planeMagnet(earthMoment, tilt);
  return createMagnetGas(
    windSetup(cells, wind, tilt, 12),
    (x) =>
      x < -distance
        ? [wind.density, wind.speed, 0, wind.pressure]
        : [stillGas.density, 0, 0, stillGas.pressure],
    (x, y) =>
      x < -distance
        ? -wind.field * (x + distance) - magnet.potential(x, y)
        : -magnet.potential(-2 * distance - x, y),
  );
}
