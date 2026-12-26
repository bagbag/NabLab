import type { ChainReadout } from '../runtime/chain-reaction';

import './chain-instrument.css';

/** What k means for the reaction, with a little room around 1. */
const course = (k: number) =>
  k > 1.05
    ? { word: 'grows', colour: '#ff9d4d' }
    : k < 0.95
      ? { word: 'dies out', colour: '#6fb4e8' }
      : { word: 'keeps level', colour: '#a8dba0' };

/** The multiplication factor of a sheet of nuclei as it is counted (while few neutrons fly, as it is expected), and its neutrons by generation. */
export function ChainInstrument({ reading }: { reading: ChainReadout }) {
  const { k: counted, fresh, generations, split, heavy } = reading,
    k = counted ?? fresh,
    now = k === undefined ? undefined : course(k),
    shown = generations.slice(-24),
    first = generations.length - shown.length + 1,
    most = Math.max(8, ...shown),
    width = 200 / Math.max(12, shown.length);
  return (
    <div class='chain-counter' data-chain-counter>
      <div>
        <div class='chain-counter__k'>
          <output data-chain-k>{k === undefined ? 'k …' : `k ${k.toFixed(2)}`}</output>
          {now && <strong style={{ color: now.colour }}>{now.word}</strong>}
        </div>
        <p>
          {counted === undefined
            ? 'expected new neutrons for each one lost'
            : `new neutrons for each one lost · ${fresh?.toFixed(2)} when unused`}
        </p>
      </div>
      <div class='chain-counter__bars'>
        <svg viewBox='0 0 200 70' preserveAspectRatio='none' aria-hidden='true'>
          {shown.map((count, n) => {
            const height = (68 * count) / most;
            return (
              <rect
                key={first + n}
                x={n * width}
                y={70 - height}
                width={width - 1.5}
                height={height}
                rx='1'
                fill='#ef8f45'
              />
            );
          })}
        </svg>
        <p>
          {generations.length
            ? `Generation ${generations.length} · ${split} of ${heavy} split`
            : 'Neutrons in each generation'}
        </p>
      </div>
    </div>
  );
}
