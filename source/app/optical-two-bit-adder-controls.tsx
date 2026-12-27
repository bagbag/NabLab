import { useState } from 'preact/hooks';

import { opticalTwoBitStages, type OpticalTwoBitAdderFixture } from '../model/optical-two-bit-adder';
import type { OpticalTwoBitReadout } from '../runtime/optical-two-bit-adder';

/** What each picture adds, from the top one down. */
const stageNames = { Low: 'Top: ones', High: 'Middle: twos', Restored: 'Bottom: twos and carry' } as const;

const statuses = {
  upstream: 'Light runs through the top and middle',
  restored: 'Light runs through the bottom',
  measuring: 'Reading detectors',
  uncalibrated: 'Circuit uncalibrated',
  unavailable: 'Detector reading unavailable',
  ready: 'Result ready',
};

export function OpticalTwoBitAdderControls({
  fixture,
  readout,
  playing,
  disabled,
  onInput,
}: {
  fixture: OpticalTwoBitAdderFixture;
  readout?: OpticalTwoBitReadout;
  playing: boolean;
  disabled: boolean;
  onInput: (id: string, enabled: boolean) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [low, high] = fixture.stages;
  const numbers = ([0, 1] as const).map(
    (operand) => 2 * Number(high.inputs[operand].enabled) + Number(low.inputs[operand].enabled),
  );
  const status = readout?.status;
  const paused = !playing && (status === 'upstream' || status === 'restored');
  return (
    <section class='explorer-optical-two-bit' aria-label='Two-bit optoelectronic adder'>
      {(['A', 'B'] as const).map((operand, index) => (
        <div
          class='explorer-optical-two-bit-group'
          role='group'
          aria-label={`Operand ${operand}`}
          key={operand}
        >
          <strong>{operand}</strong>
          {[high.inputs[index], low.inputs[index]].map((input, digit) => (
            <button
              key={input.id}
              type='button'
              aria-label={`Input ${operand}${1 - digit}`}
              aria-pressed={input.enabled}
              disabled={disabled || pending}
              onClick={() => {
                setPending(true);
                void onInput(input.id, !input.enabled)
                  .catch(() => undefined)
                  .finally(() => setPending(false));
              }}
            >
              {1 - digit}
            </button>
          ))}
        </div>
      ))}
      {opticalTwoBitStages.map((name, index) => (
        <div class='explorer-optical-two-bit-stage' key={name}>
          <strong>{stageNames[name]}</strong>
          {(['SUM', 'CARRY'] as const).map((label, port) => (
            <output aria-label={`${name} ${label} strength`} key={label}>
              {port === 0 ? 'Sum' : 'Carry'}{' '}
              {readout?.sample?.strengths[index]?.[port]?.toPrecision(2) ?? '—'}
            </output>
          ))}
        </div>
      ))}
      <div class='explorer-optical-two-bit-group'>
        <span>Passed on to the bottom</span>
        <output aria-label='Electronic link P'>{`Sum ${readout && status !== 'uncalibrated' && status !== 'unavailable' ? Number(readout.drives[0]) : '—'}`}</output>
        <output aria-label='Electronic link C0'>{`Carry ${readout && status !== 'uncalibrated' && status !== 'unavailable' ? Number(readout.drives[1]) : '—'}`}</output>
      </div>
      <div class='explorer-optical-two-bit-group'>
        <output aria-label='Result'>
          {numbers.join(' + ')} = {readout?.result?.reduce((total, bit) => 2 * total + Number(bit), 0) ?? '…'}
        </output>
        <output aria-label='Result bits'>{readout?.result?.map(Number).join('') ?? '———'}</output>
      </div>
      <span class='explorer-optical-status' role='status'>
        {paused ? 'Propagation paused' : status ? statuses[status] : 'Reading detectors'}
      </span>
    </section>
  );
}
