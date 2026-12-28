import { expect, test } from 'vite-plus/test';

import { roomCelsius } from '../model/scene-presentation';
import { seatCelsius, roomSupply } from '../runtime/room-gauge';

/** An outlet of 6 cells of 1 cm, blowing down to the right into air of 22 °C. */
const turn = Math.PI / 3,
  blow = { x: Math.cos(turn), y: Math.sin(turn) },
  outlet = { x: 60, y: 50, along: 8, across: 3, blow },
  /** Air at 0.5 world units a second along the blow, `celsius` warm from the outlet's middle on. */
  jet =
    (celsius: number, speed = 0.5) =>
    (i: number, j: number) => {
      const past = (i - outlet.x) * blow.x + (j - outlet.y) * blow.y;
      return {
        x: speed * blow.x,
        y: speed * blow.y,
        dye: past > -5 ? (celsius - roomCelsius.zero) / roomCelsius.perUnit : 0,
      };
    };

test('the unit reads the flow through its outlet and the heat it takes, as a real unit would', () => {
  const { celsius, flow, heat } = roomSupply(outlet, 0.01, jet(12));
  expect(celsius).toBeCloseTo(12);
  // 1.64 m/s through 6 cm by 4 m, a third of it.
  expect(flow).toBeCloseTo((3600 * 0.5 * 3.28125 * 0.06 * 4) / 3);
  expect(heat).toBeCloseTo(1.206 * (flow / 3600) * 10);
});

test('warm supply air puts heat in, and still air carries none', () => {
  expect(roomSupply(outlet, 0.01, jet(32)).heat).toBeLessThan(0);
  expect(roomSupply(outlet, 0.01, jet(12, 0))).toMatchObject({ flow: 0, heat: 0 });
});

test('the sensors at the armchair read the column they stand in and stay within the room', () => {
  const levels = [0, 100, 200].map((base) => Float32Array.from({ length: 50 }, (_, i) => base + i)),
    reading = { levels, first: -0.5, cells: 10 };
  expect(seatCelsius(reading, 0.5)).toEqual([10, 110, 210]);
  expect(seatCelsius(reading, 99)).toEqual([49, 149, 249]);
});
