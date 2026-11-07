import { fastForwardRanges, type FastForwardSettings } from '../fast-forward';
import { group, Numeric } from './control-fields';
import { boostKey } from './explorer-hotkeys';

/** App fast-forward settings: kept in this browser, the same for every scene. */
export function FastForwardControls({
  settings,
  onChange,
}: {
  settings: FastForwardSettings;
  onChange: (settings: FastForwardSettings) => void;
}) {
  return (
    <section class='main-controls mc-panel' aria-label='Fast-forward settings'>
      {group(
        `Fast-forward (${boostKey.toUpperCase()})`,
        'fast-forward',
        <Numeric
          label='Hold after (s)'
          value={settings.holdSeconds}
          {...fastForwardRanges.holdSeconds}
          change={(holdSeconds) => onChange({ ...settings, holdSeconds })}
        />,
        <Numeric
          label='Burst length (s)'
          value={settings.burstSeconds}
          {...fastForwardRanges.burstSeconds}
          change={(burstSeconds) => onChange({ ...settings, burstSeconds })}
        />,
      )}
    </section>
  );
}
