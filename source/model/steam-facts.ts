/** What the books say of steam and of the iron round it. */

/** Of saturated steam, p in bar: °C by Clausius and Clapeyron through steam table points, kg/m³ by Rankine's p v^(16/15), J/kg. */
export const boilingAt = (p: number) => {
  const rise = Math.log(p / 1.01325);
  return 1 / (1 / 373.15 - rise / 4977.3 - 2.402e-6 * rise * rise) - 273.15;
};
export const steamDensity = (p: number) => p ** 0.9375 / 1.694;
export const steamHeat = (p: number) => 2.676e6 + 4.55e4 * Math.log(p / 1.013);
/** Heat a kilogram of water holds above 0 °C. */
export const waterHeat = (celsius: number) => 4200 * celsius;

/** Iron: heat conducted, W/(m K), and held, J/(m³ K). */
export const iron = { conducts: 50, holds: 3.9e6 },
  /**
   * W/(m² K) that steam gives to colder metal as it turns to water, and takes back as the water boils off: 0.74 BTU a second,
   * square foot and °F (H. L. Callendar and J. T. Nicolson, On the Law of Condensation of Steam, Min. Proc. ICE 131, 1897).
   */
  wets = 15000,
  /** Set: W/(m² K) through the lagging into air of 20 °C. */
  lagging = 3,
  /**
   * kg/s for each bar: what slips past a slide valve at work from the chest into the exhaust, for a rim as long as its lap is
   * wide. 0.02 pounds an hour for each pound per square inch, measured by the same two (Peabody, Thermodynamics of the
   * Steam-Engine, p. 235). At rest it is tight.
   */
  slips = 3.66e-5;

/** Of steam: W/(m K) that it conducts, and Pa s of its toughness. */
export const steamFlow = { conducts: 0.027, tough: 1.3e-5 };
