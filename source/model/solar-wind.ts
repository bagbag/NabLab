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
export const usualWind = { density: 1, speed: 1, pressure: 1 / ((5 / 3) * 6 ** 2), field: 0 };
/** The unit of speed in km/s: that of a usual wind in space. */
export const speedUnit = 400;
/** Set so that the front stands near 1 in the usual wind. */
export const earthMoment = 0.727;
/** The ball the gas ends at: three Earth radii, as models of the real one do, since the field inside is too strong. */
export const ballRadius = 0.3;
/** Magnetic waves run at most this fast: gas too thin for its field is made as dense as that takes. */
export const waveLimit = 4;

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
