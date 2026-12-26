import { useRef } from 'preact/hooks';

import { Icon } from './icon';
import type { SceneSound } from './scene-sound';

/** The page's sound, beside the speed that it follows, in every scene that has one. */
export function SoundSwitch({ sound }: { sound: SceneSound }) {
  const { on, volume } = sound.settings.value,
    waiting = sound.waiting.value;
  // While it sounds, the volume beside the loudspeaker says enough; the bar has room for little more.
  const name = waiting ? 'Click for sound' : on ? undefined : 'Turn on sound';
  // The press that wakes the sound is over before its click comes, which must not switch the sound off again.
  const woke = useRef(false);
  const press = () => (woke.current = waiting);
  return (
    sound.offered.value && (
      <div class='explorer-sound' role='group' aria-label='Sound'>
        <button
          type='button'
          aria-label={name ?? 'Sound'}
          aria-pressed={on}
          title='The sound follows the picture: slower also sounds deeper'
          onPointerDown={press}
          onKeyDown={press}
          onClick={() => {
            if (!woke.current) {
              sound.set({ on: !on });
            }
            woke.current = false;
          }}
        >
          <Icon name={on ? 'sound' : 'silence'} />
          {name}
        </button>
        {on && !waiting && (
          <input
            type='range'
            aria-label='Volume'
            min='0'
            max='1'
            step='0.01'
            value={volume}
            onInput={(event) => sound.set({ volume: event.currentTarget.valueAsNumber })}
          />
        )}
      </div>
    )
  );
}
