import { useMemo, useState } from 'preact/hooks';

import {
  directionalCouplerLength,
  directionalCouplerLengths,
  directionalCouplerPatches,
  type DirectionalCouplerFixture,
} from '../model/directional-coupler';
import type { PaintValuePatch } from '../model/field-edits';
import type { DirectionalCouplerReading } from '../runtime/directional-coupler-read';
import { formatSampleValue } from '../visuals';

export function DirectionalCouplerControls({
  fixture,
  readout,
  disabled,
  onChange,
}: {
  fixture: DirectionalCouplerFixture;
  readout?: DirectionalCouplerReading;
  disabled: boolean;
  onChange: (patches: readonly PaintValuePatch[]) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();
  const producer = fixture.guide.producer;
  const length = useMemo(() => directionalCouplerLength(producer), [producer]);
  const sample = pending || readout?.status !== 'available' ? undefined : readout.sample;
  const total = sample && sample.strengths[0] + sample.strengths[1];

  return (
    <section
      class='explorer-optical-half-adder explorer-directional-coupler'
      aria-label='Directional coupler'
      data-basis={readout?.basis}
      data-sample-time={sample?.time}
    >
      {directionalCouplerLengths.map((option) => (
        <button
          type='button'
          key={option.end}
          aria-pressed={option === length}
          disabled={disabled || pending || !length}
          onClick={() => {
            if (!length || option === length) {
              return;
            }
            setFailure(undefined);
            setPending(true);
            void onChange(directionalCouplerPatches(length, option))
              .catch((error: unknown) => setFailure(error instanceof Error ? error.message : String(error)))
              .finally(() => setPending(false));
          }}
        >
          {option.label}
        </button>
      ))}
      {(['Through', 'Cross'] as const).map((label, index) => (
        <div key={label} class='explorer-optical-port'>
          <span>{index === 0 ? 'Upper exit' : 'Lower exit'}</span>
          <output aria-label={label + ' live signal share'}>
            {sample && total && total > 0 ? ((100 * sample.strengths[index]) / total).toFixed(1) + '%' : '—'}
          </output>
        </div>
      ))}
      {failure && <span role='alert'>{failure}</span>}
      <span class='explorer-optical-status' role='status'>
        {!length
          ? 'Guide has been edited'
          : sample
            ? 'Live detector signal · t=' + formatSampleValue(sample.time)
            : readout?.status === 'unavailable'
              ? 'Detector unavailable'
              : 'Reading detectors'}
      </span>
    </section>
  );
}
