import { headroomRange, morphRange, type DisplaySettings } from '../display';
import { group, Numeric, option, select } from './control-fields';

/**
 * App display settings: kept in this browser, the same for every scene and Look. The analysis budget and supersampling
 * are display settings too, shown in the Field tab's Quality section.
 */
export function DisplayControls({
  display,
  onChange,
  disabled = false,
}: {
  display: DisplaySettings;
  onChange: (display: DisplaySettings) => void;
  disabled?: boolean;
}) {
  return (
    <section class='main-controls mc-panel' aria-label='Display settings'>
      {group(
        'Display',
        'display',
        select(
          'Output',
          display.hdr ? 'hdr' : 'sdr',
          (output) => onChange({ ...display, hdr: output === 'hdr' }),
          [option('sdr', 'SDR'), option('hdr', 'HDR')],
          disabled,
        ),
        display.hdr && (
          <Numeric
            label='HDR headroom'
            value={display.headroom}
            min={headroomRange.min}
            max={headroomRange.max}
            slider
            powersOfTwo
            disabled={disabled}
            change={(headroom) => onChange({ ...display, headroom })}
          />
        ),
        <Numeric
          label='Morph time (s)'
          value={display.morphSeconds}
          min={morphRange.min}
          max={morphRange.max}
          step={0.1}
          commit='change'
          disabled={disabled}
          change={(morphSeconds) => onChange({ ...display, morphSeconds })}
        />,
      )}
    </section>
  );
}
