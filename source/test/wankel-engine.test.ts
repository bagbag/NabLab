import { describe, expect, test as it } from 'vite-plus/test';

import { wankel } from '../model/engine-machine';
import { createPetrolEngine } from '../model/petrol-engine';
import { createPetrolRun, petrolSettings } from '../model/petrol-run';
import { createWankelEngine, type WankelHands, type WankelIdeal } from '../model/wankel-engine';
import { housing, least, portShare, swept, wankelVolume } from '../model/wankel-geometry';

const { PI } = Math;
/** An engine that has settled at these hands. */
function settled(hands: Partial<WankelHands>, ideal: WankelIdeal = {}, cycles = 6) {
  const engine = createWankelEngine({ mixture: 1.1, ...hands }, ideal);
  let result = engine.run();
  for (let k = 1; k < cycles; k++) {
    result = engine.run();
  }
  return { engine, result };
}
const full = settled({ speed: 6000, spark: 25 });
const slow = settled({ speed: 1500, spark: 12 });
/** Heat of the fuel: J/kg. */
const heat = 4.4e7;

describe('the Wankel', () => {
  it('has the room of its trochoid: half a litre a chamber, squeezed 8.5 times', () => {
    /** The area between the housing's arc and the straight line of the two apexes. */
    const segment = (angle: number) => {
      const middle = PI / 2 + angle / 3,
        points = Array.from({ length: 2001 }, (_, i) => housing(middle - PI / 3 + (2 * PI * i) / 6000));
      return (
        Math.abs(
          points.reduce((sum, [x, y], i) => {
            const [u, v] = points[(i + 1) % points.length]!;
            return sum + x * v - u * y;
          }, 0),
        ) / 2
      );
    };
    for (const angle of [PI / 2, PI, 1.5 * PI]) {
      expect((segment(angle) - segment(0)) * wankel.width).toBeCloseTo(wankelVolume(angle) - least, 6);
    }
    expect(swept * 1e6).toBeCloseTo(497, 0);
    expect((swept + least) / least).toBeCloseTo(wankel.compression, 9);
  });

  it('opens a port for more than a turn, so that two chambers meet at it', () => {
    for (const port of [wankel.ports.intake, wankel.ports.exhaust]) {
      let open = 0;
      for (let degrees = 0; degrees < 1080; degrees++) {
        open += +(portShare((degrees * PI) / 180, port) > 0);
      }
      expect(Math.abs(open - (360 + 6 * port.half))).toBeLessThan(2);
    }
  });

  it('keeps all its gas and energy over three chambers, their passages and seals', () => {
    const engine = createWankelEngine({ speed: 3000, spark: 20, mixture: 1.1 });
    for (let k = 0; k < 6; k++) {
      engine.run();
    }
    const before = engine.holds(),
      result = engine.run(),
      after = engine.holds();
    expect(after.mass - before.mass).toBeCloseTo(result.in - result.out, 9);
    const kept = result.gained + result.came - result.went - result.work - result.lost;
    expect(Math.abs(after.energy - before.energy - kept)).toBeLessThan(0.01 * result.gained);
  });

  it('gives its rated power, burns more fuel than a piston engine and leaves it hot', () => {
    const { result } = full;
    // 37 kW at 6000 as published for the first such engine in a car.
    expect(result.power).toBeGreaterThan(33);
    expect(result.power).toBeLessThan(42);
    // Published for it: 326 to about 360 g/kWh; the model's crevices and friction are set, so the bounds are wide.
    const grams = ((result.paid / heat) * 3.6e9) / result.brake;
    expect(grams).toBeGreaterThan(300);
    expect(grams).toBeLessThan(470);
    // Enthalpy a kg of what left, by the burnt gas's J/(kg K). The long flat chamber burns late: hotter than a piston
    // engine's 600 to 900 degrees.
    const exhaust = result.went / result.out / (289 * (1 + 1 / 0.24)) - 273.15;
    expect(exhaust).toBeGreaterThan(750);
    expect(exhaust).toBeLessThan(1150);
    // The pressure's peak stands after the firing top, and not so late that the charge burns out into the pipe.
    expect(result.peak.angle).toBeGreaterThan(10);
    expect(result.peak.angle).toBeLessThan(70);
  });

  it('leaks past its seals most at low speed', () => {
    const lost = ({ result }: typeof full) => result.leaked / result.in;
    expect(lost(slow)).toBeGreaterThan(2 * lost(full));
    expect(lost(full)).toBeLessThan(0.03);
    expect(settled({ speed: 1500, spark: 12 }, { sealed: true }).result.torque).toBeGreaterThan(
      slow.result.torque,
    );
  });

  it('lets burnt gas past the seals of a chamber that has burnt', () => {
    const engine = createWankelEngine({ speed: 1500, spark: 12, mixture: 1.1 });
    engine.run();
    engine.run();
    const [first, second] = engine.chambers;
    let gained: number | undefined;
    engine.run(() => {
      if (gained === undefined && first!.lit && first!.share > 0.99 && second!.burnt > 0) {
        const before = second!.burnt / second!.mass,
          mass = second!.mass;
        engine.step(PI / 360);
        if (second!.mass > mass) {
          gained = (second!.burnt - before * mass) / (second!.mass - mass);
        }
      }
    });
    expect(gained).toBeGreaterThan(0.8);
  });

  it('turns far evener than a single of its size', () => {
    const swing = (engine: { torque: () => number; run: (each: () => void) => unknown }) => {
      let low = Infinity,
        high = -Infinity;
      engine.run(() => {
        low = Math.min(low, engine.torque());
        high = Math.max(high, engine.torque());
      });
      return high - low;
    };
    // At 2500: at 6000 the rotor's swing is 0.77 of the single's, here 0.55.
    const single = createPetrolEngine({ speed: 2500, spark: 18 }),
      rotor = settled({ speed: 2500, spark: 15 }).engine;
    single.run();
    expect(swing(rotor)).toBeLessThan(0.6 * swing(single));
  });

  it('starts on the bench, idles and pulls a load', () => {
    let settings = { ...petrolSettings, rotary: true as const, flywheel: wankel.flywheel, load: 0 };
    const run = createPetrolRun(settings),
      on = (seconds: number) => {
        for (let i = 0; i < 30 * seconds; i++) {
          run.advance(1 / 30);
          run.take();
          run.heard();
        }
        return run.moment;
      };
    run.order('crank');
    const idle = on(4);
    expect(idle.state).toBe('running');
    expect(idle.rpm).toBeGreaterThan(700);
    expect(idle.rpm).toBeLessThan(1400);
    // Not the small engine's 118 N m: that is more than this one gives, and holds it at 1900 rpm.
    settings = { ...settings, throttle: 1, load: 100 };
    run.set(settings);
    const pulls = on(5);
    expect(pulls.rpm).toBeGreaterThan(2000);
    expect(pulls.reading.torque).toBeGreaterThan(35);
  });
});
