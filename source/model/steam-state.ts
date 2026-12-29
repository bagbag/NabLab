import { boilingAt, steamDensity } from './steam-facts';

/**
 * Water and steam in balance, wet or superheated, in Pa, kg/m³ and J/kg above water at 0 °C. Superheated steam keeps
 * u = `floor` + p v / 0.3 (as Callendar's and Zeuner's equations do; cp is then 2 kJ/(kg K)); below the density of saturated
 * steam all is dry, above it the rest is mist that has the steam's temperature and takes no room. So steam that
 * expands gets wet, and dry again as it is throttled, by itself. The gas itself runs on the chip, with these numbers as
 * polynomials (fields/steam-state.wgsl). Against the steam tables from 0.5 to
 * 15 bar: heat within 0.6 %, density within 1.5 %; at 1 bar and 800 °C 6 % too thin.
 */
/** J/(kg K) of steam under steady pressure: between 2000 far from boiling and 2600 close to it at 15 bar. */
export const cpSteam = 2200;
/** The power of dry steam, and J/kg that it holds besides what its pressure shows. */
export const drySteam = { stiff: 1.3, floor: 1.934e6 } as const;
const { stiff: dry, floor } = drySteam,
  /** J/kg of steam with the push behind it, by its Pa for each kg/m³, as long as it is dry. */
  dryHolds = (perDensity: number) => floor + (dry / (dry - 1)) * perDensity;

/** At this pressure: °C at which water boils, J/kg that this water holds, that saturated steam holds with the push behind it, and its kg/m³. */
export function saturated(pressure: number) {
  const bar = pressure / 1e5,
    celsius = boilingAt(bar),
    density = steamDensity(bar);
  return { celsius, water: 4200 * celsius, steam: dryHolds(pressure / density), density };
}
/** J/kg of steam of this density and pressure, without the push behind it. */
export function innerOf(density: number, pressure: number) {
  const at = saturated(pressure),
    mist = Math.max(0, density - at.density);
  return (pressure / (dry - 1) - mist * (floor - at.water)) / density + floor;
}
/** The power of the density with which its pressure rises as it is squeezed: wet steam by Zeuner, 1.035 and a tenth of its dry part. */
export const stiffOf = (density: number, pressure: number) => {
  const full = saturated(pressure).density;
  return density <= full ? dry : 1.035 + (0.1 * full) / density;
};
/** °C of steam, and the part of it that is no mist. */
export function looks(density: number, pressure: number) {
  const at = saturated(pressure);
  return density > at.density
    ? { celsius: at.celsius, dry: at.density / density }
    : {
        celsius: at.celsius + ((dry / (dry - 1)) * (pressure / density - pressure / at.density)) / cpSteam,
        dry: 1,
      };
}
/** kg/m³ of steam at this pressure and °C, at least as hot as it boils. */
export function steamAt(pressure: number, celsius: number) {
  const at = saturated(pressure);
  return pressure / (pressure / at.density + ((dry - 1) / dry) * cpSteam * Math.max(0, celsius - at.celsius));
}
