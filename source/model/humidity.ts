/** Magnus' formula for the pressure of water vapour over water, in hPa. */
export const magnus = { scale: 6.112, rise: 17.62, offset: 243.12 } as const;
/** The air's own pressure in hPa, and grams of vapour in a kg of air per part of their pressures. */
export const airPressure = 1013.25;
export const vapourShare = 622;

/** The most vapour that air at `celsius` holds, in g per kg of air. */
export function saturation(celsius: number) {
  const pressure = magnus.scale * Math.exp((magnus.rise * celsius) / (magnus.offset + celsius));
  return (vapourShare * pressure) / (airPressure - pressure);
}
/** Relative humidity, 0 to 1, of air that carries `moisture` g of vapour per kg. */
export const relativeHumidity = (moisture: number, celsius: number) =>
  Math.min(1, moisture / saturation(celsius));
