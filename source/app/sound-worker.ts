import { blastSound } from '../model/blast-sound';
import { boomSound } from '../model/boom-sound';
import { quietNight } from '../model/outdoors';
import { streetSounds } from '../model/rubble-sound';
import { heardThunder, rolling, soundRate, thunder } from '../model/thunder';
import type { SoundAnswer, SoundJob } from './scene-sound';

const streetSound = streetSounds(soundRate);

function answer(ears: SoundAnswer['ears'], whole: boolean) {
  self.postMessage({ ears, whole } satisfies SoundAnswer, { transfer: ears.map(({ buffer }) => buffer) });
}

/** Works a sound out beside the page, which draws on meanwhile. */
self.onmessage = ({ data: { of, soon } }: MessageEvent<SoundJob>) => {
  if (of.kind === 'night') {
    answer(quietNight(soundRate), true);
  } else if (of.kind === 'blast') {
    // One close by is heard before its echoes are worked out.
    answer(blastSound(of.blast, soundRate, soon), !soon);
  } else if (of.kind === 'charge' || of.kind === 'rubble') {
    const { ears, whole } = streetSound(of.of, of.town, soon);
    answer(ears, whole);
  } else if (of.kind === 'boom') {
    answer(boomSound(of.boom, soundRate), true);
  } else {
    // A strike close by is heard within a third of a second, its echoes later.
    const heard = thunder(of.places, soundRate, soon);
    answer(heardThunder(soon ? heard : rolling(heard, of.places, soundRate), soundRate), !soon);
  }
};
