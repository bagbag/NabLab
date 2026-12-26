import { signal } from '@preact/signals';

import { browserStorage } from '../display';
import { soundRate } from '../model/thunder';
import type { ThunderPlaces } from '../model/thunder-scene';
import type { SceneHearing } from '../runtime/field-session';

/** No sound leaves the page above this, whatever plays, with 1 the most a loudspeaker takes. */
export const soundLimit = 0.8;
/** Up to here a sound passes unchanged; louder ones are rounded, moment by moment, so nothing after them ducks. */
const straight = 0.3;
/** Seconds without a new picture after which its sound fades: a tab out of sight, a pause, a scene being prepared. */
const patience = 0.3;
/** Seconds that sound and picture may differ before the sound jumps to its place, rather than catching up. */
const slip = 0.15;
/** How many times as fast as real time a sound can still be followed. */
const fastest = 4;

type SoundSettings = Readonly<{ on: boolean; volume: number }>;
/** At the volume it starts with, a sound plays as its scene made it; above there is room for quiet loudspeakers. */
const soundDefaults: SoundSettings = { on: true, volume: 0.7 };
const gainAt = (volume: number) => (volume / soundDefaults.volume) ** 2;
const storageKey = 'nablab:sound';
function loadSettings(): SoundSettings {
  try {
    const { on, volume } = JSON.parse(browserStorage()?.getItem(storageKey) ?? '{}');
    return { on: on !== false, volume: volume >= 0 && volume <= 1 ? volume : soundDefaults.volume };
  } catch {
    return soundDefaults;
  }
}

/** What browsers let a page start its sound in; Safari only while it handles one. */
const presses = ['pointerdown', 'click', 'keydown'] as const;

/** What all sound goes through: the volume, then the limit. */
export function soundOutput(context: BaseAudioContext): GainNode {
  const volume = context.createGain(),
    limit = context.createWaveShaper(),
    room = soundLimit - straight;
  // Beyond its ends the curve goes on level.
  limit.curve = Float32Array.from({ length: 4097 }, (_, k) => {
    const x = k / 2048 - 1,
      over = Math.max(0, Math.abs(x) - straight);
    return over ? Math.sign(x) * (straight + room * Math.tanh(over / room)) : x;
  });
  volume.connect(limit).connect(context.destination);
  return volume;
}

/** A sound that runs beside its picture: where it is, in seconds from its start, at the context's time `at`. */
type Voice = {
  of: ThunderPlaces;
  source: AudioBufferSourceNode;
  gain: GainNode;
  at: number;
  position: number;
  /** When it fades unless the picture moves on. */
  until: number;
};

const placesKey = ({ bolt, mountains, listener }: ThunderPlaces) =>
  JSON.stringify([bolt.x, mountains, listener]);

/**
 * The one owner of the page's sound. A sound follows its picture as a tape does: slow motion plays it slower and deeper,
 * and a picture that falls behind takes its sound with it.
 */
export class SceneSound {
  readonly settings = signal(loadSettings());
  /** Whether the shown scene has a sound. */
  readonly offered = signal(false);
  /** Switched on, but the browser lets no page sound before a first click or key. */
  readonly waiting = signal(false);
  private context: AudioContext | undefined;
  private output: GainNode | undefined;
  /** Whether the browser has let the page sound; it then may again at any time. */
  private woken = false;
  /** The context's time from which on nothing plays. */
  private quiet = 0;
  private worker: Worker | undefined;
  private working: string | undefined;
  private readonly made = new Map<string, AudioBuffer>();
  private voice: Voice | undefined;
  private lastAge = 0;
  private speed = 1;
  /** Seconds of the picture a second, as it really runs. */
  private pace = 1;

  constructor() {
    presses.forEach((press) => addEventListener(press, this.wake, true));
  }

  private readonly wake = () => {
    if (!this.settings.peek().on) {
      return;
    }
    if (!this.context) {
      this.context = new AudioContext();
      this.output = soundOutput(this.context);
      this.output.gain.value = gainAt(this.settings.peek().volume);
    }
    if (!this.woken) {
      this.run(true);
    }
  };
  private run(on: boolean) {
    const context = this.context!;
    void (on ? context.resume() : context.suspend()).then(
      () => {
        this.woken ||= on;
      },
      () => {
        // Closed meanwhile.
      },
    );
  }

  set(change: Partial<SoundSettings>) {
    const settings = (this.settings.value = { ...this.settings.value, ...change });
    try {
      browserStorage()?.setItem(storageKey, JSON.stringify(settings));
    } catch {
      // The choice still holds for the current visit.
    }
    this.wake();
    this.output?.gain.setTargetAtTime(gainAt(settings.volume), this.context!.currentTime, 0.02);
  }

  /** Called on every display frame with what the shown picture sounds like, and how fast it is meant to run, 0 for a pause. */
  follow(heard: SceneHearing | undefined, speed: number) {
    this.offered.value = heard !== undefined;
    const wanted = heard !== undefined && this.settings.peek().on;
    this.waiting.value = wanted && !this.woken;
    if (!wanted) {
      this.stop();
      if (this.context?.state === 'running' && this.context.currentTime > this.quiet) {
        this.run(false);
      }
      return;
    }
    const { now, next } = heard;
    this.prepare(now ? [now.places, next] : [next]);
    if (this.waiting.peek()) {
      return;
    }
    if (this.context!.state !== 'running') {
      this.run(true);
      return;
    }
    const buffer = now && this.made.get(placesKey(now.places));
    if (!buffer || !speed || speed > fastest || now.age > buffer.duration) {
      this.stop();
      return;
    }
    // Older Safaris do not know what comes after the page.
    const { currentTime, baseLatency, outputLatency = baseLatency } = this.context!,
      voice = this.voice;
    if (voice?.of !== now.places || speed !== this.speed) {
      this.speed = this.pace = speed;
    }
    if (voice?.of === now.places && now.age === this.lastAge) {
      return;
    }
    const passed = now.age - this.lastAge;
    this.lastAge = now.age;
    // What is given to the context now is heard later by its latency.
    const due = now.age + outputLatency * this.pace;
    if (voice?.of === now.places && currentTime < voice.until) {
      const seconds = currentTime - voice.at;
      if (!seconds) {
        // The context's clock moves in steps; the next one brings this picture's time too.
        this.lastAge -= passed;
        return;
      }
      voice.position += seconds * voice.source.playbackRate.value;
      voice.at = currentTime;
      this.pace += (passed / seconds - this.pace) * (1 - Math.exp(-seconds / 0.3));
      const behind = due - voice.position;
      if (Math.abs(behind) < slip * Math.max(1, speed)) {
        voice.source.playbackRate.value = Math.max(0.01, this.pace + 2 * behind);
        voice.gain.gain.cancelScheduledValues(voice.until);
        voice.until = currentTime + patience;
        voice.gain.gain.setTargetAtTime(0, voice.until, 0.02);
        return;
      }
    }
    this.stop();
    const source = new AudioBufferSourceNode(this.context!, { buffer, playbackRate: this.pace }),
      gain = new GainNode(this.context!, { gain: 0 }),
      until = currentTime + patience;
    source.connect(gain).connect(this.output!);
    // One that joins a running strike swells up, so that it never starts at its full level.
    gain.gain.setTargetAtTime(1, currentTime, due > 0.1 ? 0.1 : 0.005);
    gain.gain.setTargetAtTime(0, until, 0.02);
    source.start(0, Math.max(0, due));
    this.voice = { of: now.places, source, gain, at: currentTime, position: Math.max(0, due), until };
  }

  dispose = () => {
    presses.forEach((press) => removeEventListener(press, this.wake, true));
    this.stop();
    this.worker?.terminate();
    void this.context?.close();
  };

  /** Works out what is missing, the first of them first, one at a time, and forgets the rest. */
  private prepare(places: readonly ThunderPlaces[]) {
    const keys = places.map(placesKey);
    for (const key of this.made.keys()) {
      if (!keys.includes(key)) {
        this.made.delete(key);
      }
    }
    const missing = keys.findIndex((key) => !this.made.has(key));
    if (this.working !== undefined || missing < 0) {
      return;
    }
    if (!this.worker) {
      this.worker = new Worker(new URL('./sound-worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }: MessageEvent<readonly Float32Array<ArrayBuffer>[]>) => {
        const buffer = new AudioBuffer({
          numberOfChannels: 2,
          length: data[0].length,
          sampleRate: soundRate,
        });
        data.forEach((ear, k) => buffer.copyToChannel(ear, k));
        this.made.set(this.working!, buffer);
        this.working = undefined;
      };
    }
    this.working = keys[missing];
    this.worker.postMessage(places[missing]);
  }

  private stop() {
    if (!this.voice) {
      return;
    }
    const { source, gain, until } = this.voice,
      { currentTime } = this.context!;
    this.voice = undefined;
    if (currentTime < until) {
      gain.gain.cancelScheduledValues(until);
      gain.gain.setTargetAtTime(0, currentTime, 0.015);
    }
    this.quiet = currentTime + 0.2;
    source.stop(this.quiet);
  }
}
