import { blastSound } from '../model/blast-sound';
import { boomSound } from '../model/boom-sound';
import { bridgeSounds } from '../model/bridge-sound';
import { crackSound } from '../model/fire-sound';
import { glassSounds } from '../model/glass-sound';
import { knockSound } from '../model/knock-sound';
import { chuffSound } from '../model/loco-sound';
import { quietNight } from '../model/outdoors';
import { streetSounds } from '../model/rubble-sound';
import { steadySound } from '../model/steady-sound';
import { heardThunder, rolling, soundRate, thunder } from '../model/thunder';
import { waterSound } from '../model/water-sound';
import { wineSounds } from '../model/wine-sound';
import type { SoundAnswer, SoundJob } from './scene-sound';

const streetSound = streetSounds(soundRate),
  bridgeSound = bridgeSounds(soundRate),
  glassSound = glassSounds(soundRate),
  wineSound = wineSounds(soundRate);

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
    const { ears, whole } = streetSound(of.of, of.town, soon, of.from);
    answer(ears, whole);
  } else if (of.kind === 'bridge') {
    const { ears, whole } = bridgeSound(of.of, soon);
    answer(ears, whole);
  } else if (of.kind === 'glass') {
    answer(glassSound(of.of), true);
  } else if (of.kind === 'wine') {
    answer(wineSound(of.of), true);
  } else if (of.kind === 'water') {
    answer(waterSound(of.of, soundRate), true);
  } else if (of.kind === 'steady') {
    answer(steadySound(of, soundRate), true);
  } else if (of.kind === 'knock') {
    answer(knockSound(of.of, soundRate), true);
  } else if (of.kind === 'chuff') {
    answer(chuffSound(of.of, soundRate), true);
  } else if (of.kind === 'crack') {
    answer(crackSound(of.of, soundRate), true);
  } else if (of.kind === 'tube') {
    answer(blastSound(of.blast, soundRate, true), true);
  } else if (of.kind === 'boom') {
    answer(boomSound(of.boom, soundRate), true);
  } else {
    // A strike close by is heard within a third of a second, its echoes later.
    const heard = thunder(of.places, soundRate, soon);
    answer(heardThunder(soon ? heard : rolling(heard, of.places, soundRate), soundRate), !soon);
  }
};
