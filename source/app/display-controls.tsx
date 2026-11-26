import { displayDefaults, headroomRange, morphRange, type DisplaySettings } from '../display';
import { group, Numeric, option, select } from './control-fields';
import { DrawerMore } from './drawer-block';

/**
 * App display settings: kept in this browser, the same for every scene and Look. The analysis budget and supersampling
 * are display settings too, shown in Engine's Quality section.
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
            baseline={displayDefaults.headroom}
            min={headroomRange.min}
            max={headroomRange.max}
            slider
            powersOfTwo
            disabled={disabled}
            change={(headroom) => onChange({ ...display, headroom })}
          />
        ),
        <DrawerMore name='display' count={1}>
          <Numeric
            label='Morph time (s)'
            value={display.morphSeconds}
            baseline={displayDefaults.morphSeconds}
            min={morphRange.min}
            max={morphRange.max}
            step={0.1}
            disabled={disabled}
            change={(morphSeconds) => onChange({ ...display, morphSeconds })}
          />
        </DrawerMore>,
      )}
    </section>
  );
}
