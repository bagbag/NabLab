/** What the gas does in any piston engine here: through valves and to the walls. */

/** A valve: opens and shuts in radians from the top where the engine fires, its head and how far it lifts in m, and the
 * share of its gap that flows. */
export type Valve = Readonly<{ opens: number; shuts: number; head: number; lift: number; flows: number }>;

const { PI } = Math,
  cycle = 4 * PI,
  rises = (from: number, to: number, angle: number) =>
    angle > from && angle < to ? Math.sin((PI * (angle - from)) / (to - from)) ** 2 : 0;

/** Metres that a valve is open. */
export function valveLift({ opens, shuts, lift }: Valve, angle: number) {
  return (
    lift *
    Math.max(
      rises(opens, shuts, angle),
      rises(opens, shuts, angle + cycle),
      rises(opens, shuts, angle - cycle),
    )
  );
}
/** m² that a valve lets through: the curtain under its head, no more than the port behind it. */
export function valveArea(valve: Valve, angle: number) {
  return Math.min(PI * valve.head * valveLift(valve, angle), 0.2 * PI * valve.head ** 2) * valve.flows;
}
/** Mass through a hole a unit of area and time, from gas at rest: an ideal nozzle, choked where the pressure falls enough. */
export function nozzle(density: number, pressure: number, beyond: number, gamma: number) {
  const least = (2 / (gamma + 1)) ** (gamma / (gamma - 1)),
    ratio = Math.max(least, Math.min(1, beyond / pressure));
  return (
    ratio ** (1 / gamma) *
    Math.sqrt(((2 * gamma) / (gamma - 1)) * pressure * density * (1 - ratio ** ((gamma - 1) / gamma)))
  );
}
/** Heat into the walls, W/(m² K): Woschni, SAE 670931. Bore in m, pressure in Pa, gas in K, `stirred` its speed in m/s. */
export function woschni(bore: number, pressure: number, heat: number, stirred: number) {
  return 129.8 * bore ** -0.2 * (pressure / 1e5) ** 0.8 * heat ** -0.55 * stirred ** 0.8;
}
/** m that a jet of liquid from a hole `across` m wide has flown after `age` s, `drop` Pa across the hole, into gas of
 * `density` kg/m³: it holds its speed until it breaks up, then slows by the root of the time (Hiroyasu and Arai, SAE
 * 900475). `breaks`: the age at which it does. */
export function jetOf(across: number, drop: number, density: number, liquid: number) {
  const breaks = (28.65 * liquid * across) / Math.sqrt(density * drop),
    mouth = 0.39 * Math.sqrt((2 * drop) / liquid);
  return {
    breaks,
    reach: (age: number) =>
      age < breaks ? mouth * age : 2.95 * (drop / density) ** 0.25 * Math.sqrt(across * age),
  };
}
