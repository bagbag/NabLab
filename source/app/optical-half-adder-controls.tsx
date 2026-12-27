import { useState } from 'preact/hooks';

import type { OpticalHalfAdderFixture } from '../model/optical-half-adder';
import type { OpticalHalfAdderReadout } from '../runtime/optical-half-adder-read';
import { formatSampleValue } from '../visuals';

export function OpticalHalfAdderControls({
  fixture,
  readout,
  playing,
  disabled,
  onInput,
}: {
  fixture: OpticalHalfAdderFixture;
  readout?: OpticalHalfAdderReadout;
  playing: boolean;
  disabled: boolean;
  onInput: (id: string, enabled: boolean) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const status =
    readout?.status === 'propagating'
      ? playing
        ? 'Light is propagating'
        : 'Propagation paused'
      : readout?.status === 'uncalibrated'
        ? 'Bits uncalibrated'
        : readout?.status === 'ready'
          ? 'Outputs ready'
          : readout?.status === 'unavailable'
            ? 'Detector reading unavailable'
            : 'Reading detectors';
  return (
    <section class='explorer-optical-half-adder' aria-label='Optical half-adder'>
      {fixture.inputs.map((input, index) => (
        <button
          key={input.id}
          type='button'
          aria-pressed={input.enabled}
          disabled={disabled || pending}
          onClick={() => {
            setPending(true);
            void onInput(input.id, !input.enabled)
              .catch(() => undefined)
              .finally(() => setPending(false));
          }}
        >
          {index === 0 ? 'Input A' : 'Input B'}
        </button>
      ))}
      {['SUM', 'CARRY'].map((label, index) => {
        const bits = readout?.bits;
        const strength = readout?.sample?.strengths[index];
        return (
          <div key={label} class='explorer-optical-port'>
            <span>{index === 0 ? 'Sum' : 'Carry'}</span>
            <output aria-label={`${label} bit`}>{bits ? Number(bits[index]) : '—'}</output>
            <span
              aria-label={`${label} mean-square strength`}
              title={readout?.sample && `Measured at t=${formatSampleValue(readout.sample.time)} s`}
            >
              {strength === undefined ? '—' : strength === 0 ? '0' : strength.toPrecision(3)}
            </span>
          </div>
        );
      })}
      {readout?.bits && (
        <output aria-label='Result'>
          {fixture.inputs.map(({ enabled }) => Number(enabled)).join(' + ')} ={' '}
          {Number(readout.bits[0]) + 2 * Number(readout.bits[1])}
        </output>
      )}
      <span class='explorer-optical-status' role='status'>
        {status}
      </span>
    </section>
  );
}
