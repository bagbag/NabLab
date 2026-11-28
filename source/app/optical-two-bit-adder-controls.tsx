import { useState } from 'preact/hooks';

import { opticalTwoBitStages, type OpticalTwoBitAdderFixture } from '../model/optical-two-bit-adder';
import type { OpticalTwoBitReadout } from '../runtime/optical-two-bit-adder';

const statuses = {
  upstream: 'Waiting for upstream detectors',
  restored: 'Waiting for the restored stage',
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
          <strong>{name}</strong>
          {(['SUM', 'CARRY'] as const).map((label, port) => (
            <output aria-label={`${name} ${label} strength`} key={label}>
              {label} {readout?.sample?.strengths[index]?.[port]?.toPrecision(2) ?? '—'}
            </output>
          ))}
        </div>
      ))}
      <div class='explorer-optical-two-bit-group'>
        <span>Electronic links</span>
        <output aria-label='Electronic link P'>{`P ${readout && status !== 'uncalibrated' && status !== 'unavailable' ? Number(readout.drives[0]) : '—'}`}</output>
        <output aria-label='Electronic link C0'>{`C₀ ${readout && status !== 'uncalibrated' && status !== 'unavailable' ? Number(readout.drives[1]) : '—'}`}</output>
      </div>
      <div class='explorer-optical-two-bit-group'>
        <span>Result</span>
        <output aria-label='Result bits'>{readout?.result?.map(Number).join('') ?? '———'}</output>
        <span>C₂ uses electronic OR</span>
      </div>
      <span class='explorer-optical-status' role='status'>
        {paused ? 'Propagation paused' : status ? statuses[status] : 'Reading detectors'}
      </span>
    </section>
  );
}
