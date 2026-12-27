// The cloud in air that a front or a wing has thinned: the air cools as it expands, holds less water, and what is too much
// for it is fog until the pressure is back. Needs only the air's pressure and temperature, so any gas can be drawn with it.
const FOG_REST = 293.15; // the air at rest, in kelvin: 20 °C at 1013 hPa
const FOG_FULL = 0.01432; // the water that air can hold, over its mass

// Grams of fog in a cubic metre. `pressure` and `temperature` are over those of the air at rest, `humidity` its share of
// the water it could hold. This is the balance of water and vapour, which droplets of 1 µm take some 15 ms to reach
// either way; the heat that condensing frees keeps up to half of the water a vapour.
fn fog_grams(pressure: f32, temperature: f32, humidity: f32) -> f32 {
  let kelvin = FOG_REST * temperature;
  // Magnus' formula.
  let full = 0.003752 / pressure * exp(17.62 * (kelvin - 273.15) / (kelvin - 30.03));
  let over = humidity * FOG_FULL - full;
  if (over <= 0.0) { return 0.0; }
  return 1204.0 * pressure / temperature * over / (1.0 + 1.3476e7 * full / (kelvin * kelvin));
}
// How much of the light behind it fog of such droplets hides in a slice of air so many metres deep.
fn fog_cover(grams: f32, metres: f32) -> f32 { return 1.0 - exp(-1.5 * grams * metres); }
