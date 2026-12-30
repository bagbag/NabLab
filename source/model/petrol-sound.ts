/**
 * What the engine sounds like, sample by sample, from what it has computed: the gas pushed out of the exhaust and drawn in
 * through the intake, over the crank's angle, at the speed it turns now, and the ringing of a knock at its own pitch. A
 * sound source radiates by how fast its flow changes. Set: how loud each is, the pipes' echo and the starter's whine.
 */

/** Points of a cycle in the tables. */
export const petrolTable = 720;
export type PetrolNoise = Readonly<{
  /** Turns a minute now; 0 is silence. */
  rpm: number;
  cranking: boolean;
  /** kg/s over one cycle, from 0 at the top where it fires. */
  exhaust: Float32Array;
  intake: Float32Array;
  /** Where on the circle of 4 pi it rings and how far the pressure swings, Pa; 0 for none. */
  knock: Readonly<{ angle: number; swing: number }>;
}>;

const { PI } = Math,
  cycle = 4 * PI;

export function createPetrolVoice(rate: number) {
  /** s there and back in an exhaust pipe of 1.2 m open at its end. */
  const echo = new Float32Array(Math.round(0.006 * rate)),
    exhaust = new Float32Array(petrolTable),
    intake = new Float32Array(petrolTable);
  let next: PetrolNoise | undefined,
    angle = 0,
    speed = 0,
    at = 0,
    was = [0, 0],
    out = [0, 0],
    swing = 0,
    rang = 0,
    whine = 0,
    seed = 1,
    /** The entry of the tables that is taken over next; a call fills only a few samples. */
    taken = 0;
  const read = (table: Float32Array) => {
    const place = (angle / cycle) * petrolTable,
      low = Math.floor(place),
      a = table[low % petrolTable]!,
      b = table[(low + 1) % petrolTable]!;
    return a + (place - low) * (b - a);
  };
  return {
    set(noise: PetrolNoise) {
      next = noise;
    },
    /** Fills `target`. `pace`: seconds of the engine in a second of sound. */
    render(target: Float32Array, pace = 1) {
      if (!next) {
        target.fill(0);
        return;
      }
      const ease = 1 / (0.04 * rate),
        low = 1 - Math.exp((-2 * PI * 1800) / rate),
        lower = 1 - Math.exp((-2 * PI * 500) / rate);
      for (let i = 0; i < target.length; i++) {
        speed += (next.rpm * pace - speed) * ease;
        // A new table is taken over bit by bit, so that no step is heard.
        taken = (taken + 1) % petrolTable;
        exhaust[taken] += 0.5 * (next.exhaust[taken]! - exhaust[taken]!);
        intake[taken] += 0.5 * (next.intake[taken]! - intake[taken]!);
        const step = (speed * PI) / 30 / rate,
          before = angle,
          beyond = angle + step,
          knocks = next.knock.angle;
        angle = beyond % cycle;
        if (next.knock.swing > 0 && before < knocks && beyond >= knocks) {
          swing = Math.min(1, next.knock.swing / 30e5);
          rang = 0;
        }
        seed = (seed * 48271) % 2147483647;
        const noise = seed / 1073741824 - 1,
          gas = read(exhaust),
          air = read(intake),
          // How fast the flows change, kg/s a second, by a measure of a strong pulse.
          push = ((gas - was[0]!) * rate) / 60,
          draw = ((air - was[1]!) * rate) / 60;
        was = [gas, air];
        out[0]! += low * (push + 2.5 * Math.abs(gas) * noise - out[0]!);
        out[1]! += lower * (draw + 1.2 * Math.abs(air) * noise - out[1]!);
        const pipe = out[0]! - 0.55 * echo[at]!;
        echo[at] = pipe;
        at = (at + 1) % echo.length;
        rang += 1 / rate;
        const knock = swing * Math.exp(-rang / 2.5e-3) * Math.sin(2 * PI * 6400 * rang);
        whine = (whine + (next.cranking ? speed / 60 : 0) * (23 / rate)) % 1;
        const starter = next.cranking
          ? 0.05 * (Math.sin(2 * PI * whine) + 0.4 * Math.sin(6 * PI * whine))
          : 0;
        target[i] = speed < 20 ? 0 : 0.6 * Math.tanh(0.8 * pipe + 0.35 * out[1]!) + 0.35 * knock + starter;
      }
    },
  };
}
