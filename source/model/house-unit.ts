/** A cubic metre of air holds this much heat, in J per K. */
const airHeat = 1.2 * 1005;
/** What the exchanger's plates let through, in W per K: 87 % of the heat comes back at 120 m³ an hour. */
const plates = 270;
/** The unit's air is moved this many times as fast as the fan says, or nothing would be seen to move. */
export const unitPace = 20;

/**
 * A ventilation unit whose two equal streams, `fan` m³ an hour each, pass each other between thin plates without
 * mixing. `outside` and `extract`, the air drawn from the rooms, are in °C; heat is in W.
 */
export function unitStreams(fan: number, recovery: boolean, outside: number, extract: number) {
  const carried = (fan / 3600) * airHeat,
    transfer = plates / carried,
    // Counterflow at equal flows: the more air an hour, the less time it has beside the plates.
    share = recovery ? transfer / (1 + transfer) : 0,
    back = share * (extract - outside);
  return {
    share,
    supply: outside + back,
    exhaust: extract - back,
    /** What the exhaust carries off, and what the same air would through a window. */
    lost: carried * (extract - outside - back),
    window: carried * (extract - outside),
  };
}
