import { pulls, type PullCurve, type PullName } from '../model/engine-pull';
import { number, path } from './desk-parts';

/** The next round number that is at least `value`. */
const above = (value: number) => {
  const step = 10 ** Math.floor(Math.log10(Math.max(1, value))) / 2;
  return step * Math.ceil(value / step);
};

/** Torque and power over the speed, of this pull and, paler, of the one before. */
export function PullPlot({
  now,
  before,
  pull: { name, top },
}: Readonly<{
  now: PullCurve | undefined;
  before: PullCurve | undefined;
  /** Which engine is pulled, and the rpm at which its pull ends. */
  pull: Readonly<{ name: PullName; top: number }>;
}>) {
  const slowest = pulls[name].from,
    // A pull before it, on another fuel, may have gone further.
    fastest = Math.max(top, now?.rpm.at(-1) ?? 0, before?.rpm.at(-1) ?? 0),
    [wide, high, left, right, bottom] = [300, 176, 28, 272, 156],
    curves = [now, before].filter((one) => one !== undefined),
    most = (of: 'torque' | 'power', least: number) =>
      above(1.05 * Math.max(least, ...curves.map((one) => one.most[of].value))),
    tops = { torque: most('torque', 10), power: most('power', 5) },
    x = (rpm: number) => left + ((rpm - slowest) / (fastest - slowest)) * (right - left),
    y = (of: 'torque' | 'power', value: number) =>
      bottom - Math.max(0, Math.min(1, value / tops[of])) * (bottom - 12),
    line = (curve: PullCurve, of: 'torque' | 'power') =>
      path(curve.rpm.map((rpm, k) => ({ x: x(rpm), y: y(of, curve[of][k]!) }))),
    step = [20, 50, 100, 200, 500, 1000, 2000].find((by) => (fastest - slowest) / by <= 6)!,
    marks = Array.from(
      { length: Math.floor(fastest / step) - Math.ceil(slowest / step) + 1 },
      (_, k) => (Math.ceil(slowest / step) + k) * step,
    );
  return (
    <>
      <svg
        class='petrol-pull'
        viewBox={`0 0 ${wide} ${high}`}
        role='img'
        aria-label='Torque and power over speed'
      >
        <path
          class='petrol-axes'
          d={`M${left} 12V${bottom}H${right}V12${marks.map((rpm) => `M${x(rpm)} ${bottom}v4`).join('')}`}
        />
        <text x={left - 3} y={18} text-anchor='end'>
          {tops.torque}
        </text>
        <text x={left - 3} y={bottom} text-anchor='end' data-of='torque'>
          N m
        </text>
        <text x={right + 3} y={18}>
          {tops.power}
        </text>
        <text x={right + 3} y={bottom} data-of='power'>
          kW
        </text>
        {marks.map((rpm) => (
          <text key={rpm} x={x(rpm)} y={high - 4} text-anchor='middle'>
            {rpm}
          </text>
        ))}
        {[before, now].map(
          (curve, k) =>
            curve &&
            (['torque', 'power'] as const).map((of) => (
              <path
                key={`${k} ${of}`}
                class='petrol-line'
                data-of={of}
                data-before={!k || undefined}
                d={line(curve, of)}
              />
            )),
        )}
      </svg>
      <table class='petrol-compare petrol-peaks'>
        <tbody>
          {(
            [
              ['torque', 'Torque', 'N m'],
              ['power', 'Power', 'kW'],
            ] as const
          ).map(([of, label, unit]) => (
            <tr key={of}>
              <th>
                <i class='petrol-key' data-of={of} /> {label}
              </th>
              {[before, now].map((curve, k) => (
                <td key={k} data-petrol={k ? `pulled-${of}` : undefined}>
                  {curve ? (
                    <>
                      {number(curve.most[of].value, 1)} <small>{unit} at</small>{' '}
                      {number(10 * Math.round(curve.most[of].rpm / 10))}
                    </>
                  ) : (
                    k > 0 && '–'
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
