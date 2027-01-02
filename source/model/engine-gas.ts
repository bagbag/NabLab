/** What the gas does in any piston engine here: through valves and to the walls. */

/** A valve: opens and shuts in radians from the top where the engine fires, its head and how far it lifts in m, and the
 * share of its gap that flows. */
export type Valve = Readonly<{ opens: number; shuts: number; head: number; lift: number; flows: number }>;

const { PI } = Math,
  cycle = 4 * PI,
  rises = (from: number, to: number, angle: number) =>
    angle > from && angle < to ? Math.sin((PI * (angle - from)) / (to - from)) ** 2 : 0;

/** Metres that its cam opens a valve; what it does itself: `model/valve-train.ts`. */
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
/** m² that a valve lets through that is open so many m: the curtain under its head, no more than the port behind it. */
export function valveArea(valve: Valve, lift: number) {
  return Math.min(PI * valve.head * lift, 0.2 * PI * valve.head ** 2) * valve.flows;
}
/** Mass through a hole a unit of area and time, from gas at rest: an ideal nozzle, choked where the pressure falls enough. */
export function nozzle(density: number, pressure: number, beyond: number, gamma: number) {
  const share = Math.min(1, beyond / pressure),
    // No gas is choked while more than 0.607 is left beyond. (Powers are most of this function's work, and it is asked for
    // at every opening in every short step.)
    ratio = share > 0.607 ? share : Math.max((2 / (gamma + 1)) ** (gamma / (gamma - 1)), share),
    swells = ratio ** (1 / gamma);
  return swells * Math.sqrt(((2 * gamma) / (gamma - 1)) * pressure * density * (1 - ratio / swells));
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
/**
 * A gas whose heat capacity rises with its own heat: of a share of it burnt, cv = a + c T and its gas constant, J/(kg K),
 * and J a kg that burnt gas holds more than air at 298 K.
 */
export function gasLaw(
  a: (share: number) => number,
  c: (share: number) => number,
  gas: (share: number) => number,
  formation: number,
) {
  return {
    gas,
    formation,
    /** J a kg at this heat, from 0 K. */
    inner: (heat: number, share: number) => a(share) * heat + 0.5 * c(share) * heat * heat,
    /** K of gas that holds `own` J a kg. */
    heat(own: number, share: number) {
      const slope = c(share);
      return slope ? (Math.sqrt(a(share) ** 2 + 2 * slope * own) - a(share)) / slope : own / a(share);
    },
    ratio: (heat: number, share: number) => 1 + gas(share) / (a(share) + c(share) * heat),
  };
}
/** Air with gas oil burnt in it (set: fitted to air and to lean burnt gas, 300 to 2500 K). */
export const gasOil = gasLaw(
  (share) => 680 + 40 * share,
  (share) => 0.15 + 0.06 * share,
  (share) => 287 + 2 * share,
  40 * 298 + 0.03 * 298 * 298,
);
