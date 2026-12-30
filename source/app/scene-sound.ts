import { signal } from '@preact/signals';

import { browserStorage } from '../display';
import type { SceneHearing, SceneSounding, SoundRecipe } from '../model/scene-hearing';
import type { Steady } from '../model/steady-sound';
import type { StringLoan } from '../model/string-play';
import { soundRate } from '../model/thunder';
import type { Tone } from '../model/tone-sound';
import { petrolVoice } from './petrol-voice';
import { sceneEar } from './scene-ear';
import { steadyVoice } from './steady-voice';
import { stringsVoice } from './strings-voice';
import { toneVoice } from './tone-voice';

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
/** Seconds in which a tone begins and ends: softly, as a tone that is cut off clicks. */
const toneFades = { in: 0.3, out: 0.08 } as const;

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

/** Seconds in which all of a sound is worked out, the slowest beside others. */
const wholeSeconds = 4;
/** Milliseconds after which a dragged microphone stands still. */
const standsStill = 120;

/** Workers that sounds are worked out in, each one at a time. One is kept for the beginnings of new ones. */
const mostWorkers = 3;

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

/** A sound as far as it is worked out, first its beginning and then all of it. */
type Made = Readonly<{
  buffer: AudioBuffer;
  whole: boolean;
  /** Seconds of its beginning, if that came first. */ begins?: number;
}>;
/** A sound that runs beside its picture: where it is, in seconds from its start, at the context's time `at`. */
type Voice = {
  /** What is played. */
  of?: unknown;
  /** When it began, in the picture's time. */
  began?: number;
  /** A tone has none. */
  buffer?: AudioBuffer;
  source: AudioBufferSourceNode | OscillatorNode;
  gain: GainNode;
  at: number;
  position: number;
  /** When it fades unless the picture moves on. */
  until: number;
  steer?: (one: Steady | Tone, speed: number) => void;
  /** The seconds in which it ends, where that must be soft. */
  fades?: number;
};
/** The night around a scene is no sound of the picture's, but is worked out and kept as one. */
const night = { kind: 'night' } as const;
type Source = SoundRecipe | typeof night;
/** What plays: a sound of the scene, the night, or a steady sound by its place in their list. */
type Played = object | number;
const played = (sounding: SceneSounding): Played => sounding.same ?? sounding;
/** One of the many moments of a fall or a rush. */
const ofMany = (of: SoundRecipe) =>
  of.kind === 'rubble' || of.kind === 'water' || (of.kind === 'glass' && 'torn' in of.of);
/** What a worker gets: `soon` asks for the beginning only, if that is quicker. */
export type SoundJob = Readonly<{ of: Source; soon: boolean }>;
export type SoundAnswer = Readonly<{ ears: readonly Float32Array<ArrayBuffer>[]; whole: boolean }>;

/**
 * The one owner of the page's sound. A sound follows its picture as a tape does: slow motion plays it slower and deeper,
 * and a picture that falls behind takes its sound with it. Any number of sounds run at once, each on its own tape.
 */
export class SceneSound {
  readonly settings = signal(loadSettings());
  /** Whether the shown scene has a sound. */
  readonly offered = signal(false);
  /** Switched on, but the browser lets no page sound before a first click or key. */
  readonly waiting = signal(false);
  private context: AudioContext | undefined;
  private output: GainNode | undefined;
  private ear: ReturnType<typeof sceneEar> | undefined;
  private room: SceneHearing['room'];
  /** Whether the browser has let the page sound; it then may again at any time. */
  private woken = false;
  /** The context's time from which on nothing plays. */
  private quiet = 0;
  private readonly all: Worker[] = [];
  private readonly idle: Worker[] = [];
  private readonly working = new Set<Source>();
  private readonly made = new WeakMap<Source, Made>();
  private readonly voices = new Map<Played, Voice>();
  /** By what stays the same of it, a sound as it was last asked for; what is wanted now, and since when. */
  private readonly held = new WeakMap<
    object,
    { sounding: SceneSounding; wanted: SoundRecipe; since: number }
  >();
  private strings: ReturnType<typeof stringsVoice> | undefined;
  private engine: ReturnType<typeof petrolVoice> | undefined;
  private lastNow = 0;
  /** The context's time when `lastNow` was shown. */
  private lastAt = 0;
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
      this.ear = sceneEar(this.context, this.output);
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
    this.playStrings(heard?.strings, wanted && this.woken ? speed : 0);
    this.playEngine(heard?.engine, wanted && this.woken ? speed : 0);
    if (!wanted) {
      this.stop();
      if (this.context?.state === 'running' && this.context.currentTime > this.quiet) {
        this.run(false);
      }
      return;
    }
    const { now, steady = [], around, room } = heard,
      sounds = heard.sounds.map((sounding) => this.latest(sounding, now));
    // Starting one takes as long as a first bang has.
    while (this.all.length < mostWorkers) {
      this.idle.push(this.hire());
    }
    this.prepare([
      ...(around ? [night] : []),
      ...new Set(steady.flatMap((one) => ('of' in one ? [one.of] : []))),
      // Of the many moments of a fall, one that would come late is left out: a busy machine makes it thinner, not halting.
      ...sounds.filter(({ at, of }) => ofMany(of) && now < at).map(({ of }) => of),
      ...sounds.filter(({ of }) => !ofMany(of)).map(({ of }) => of),
    ]);
    if (this.waiting.peek()) {
      return;
    }
    if (this.context!.state !== 'running') {
      this.run(true);
      return;
    }
    if (!speed || speed > fastest) {
      this.stop();
      return;
    }
    if (room !== this.room) {
      this.room = room;
      this.ear!.set(room);
    }
    // Older Safaris do not know what comes after the page.
    const { currentTime, baseLatency, outputLatency = baseLatency } = this.context!,
      passed = now - this.lastNow,
      seconds = currentTime - this.lastAt;
    // The context's clock moves in steps; the next one brings this picture's time too.
    if (!passed || !seconds) {
      return;
    }
    this.lastNow = now;
    this.lastAt = currentTime;
    if (speed !== this.speed || passed < 0 || seconds > patience) {
      this.speed = this.pace = speed;
    } else {
      this.pace += (passed / seconds - this.pace) * (1 - Math.exp(-seconds / 0.3));
    }
    const running = new Set(sounds.map(played));
    for (const sounding of this.voices.keys()) {
      if (
        sounding === night
          ? !around
          : typeof sounding === 'number'
            ? // Another scene's tone, or one before a Restart, is no tone that glides to this one.
              sounding >= steady.length || (passed < 0 && 'hertz' in steady[sounding])
            : !running.has(sounding)
      ) {
        this.stop(sounding);
      }
    }
    for (const sounding of sounds) {
      // What is given to the context now is heard later by its latency.
      this.play(played(sounding), sounding.of, now + outputLatency * this.pace, sounding.at, sounding.gain);
    }
    steady.forEach((one, slot) => this.keep(slot, one));
    if (around) {
      this.play(night, night, 0);
    }
  }

  /** Hands the strings to the sound while they can be heard, and back to the picture else. */
  private playStrings(loan: StringLoan | undefined, speed: number) {
    if (!loan) {
      this.strings?.end();
      this.strings = undefined;
    } else if (speed && speed <= fastest && this.context!.state === 'running') {
      this.strings ??= stringsVoice(this.context!, this.ear!.input);
      this.strings.follow(loan, speed);
      this.quiet = this.context!.currentTime + patience;
    } else {
      this.strings?.rest();
    }
  }

  /** The engine sounds at the pace of the scene, and not at all in a pause. */
  private playEngine(noise: SceneHearing['engine'], speed: number) {
    if (!noise) {
      this.engine?.end();
      this.engine = undefined;
    } else if (speed && speed <= fastest && this.context!.state === 'running') {
      this.engine ??= petrolVoice(this.context!, this.ear!.input);
      this.engine.follow(noise, speed);
      this.quiet = this.context!.currentTime + patience;
    }
  }

  /** Whether at that time the beginning of a sound, which has no echoes, would end before the rest is worked out. */
  private late({ at, of }: SceneSounding, now: number) {
    return now - at > Math.max(0, (this.made.get(of)?.begins ?? Infinity) - wholeSeconds);
  }
  /** Whether a sound can take over at that time from what was played of it. */
  private ready(sounding: SceneSounding, now: number) {
    const made = this.made.get(sounding.of);
    return !!made && (made.whole || !this.late(sounding, now));
  }
  /**
   * A sound as the microphone hears it now. While that is dragged, one place after the other is worked out to its end, or
   * none would ever be heard; where that takes long, only once it stands still.
   */
  private latest(sounding: SceneSounding, now: number): SceneSounding {
    const { same, of } = sounding,
      time = performance.now();
    if (!same) {
      return sounding;
    }
    const held = this.held.get(same);
    if (held && held.sounding.of !== of) {
      if (held.wanted !== of) {
        held.wanted = of;
        held.since = time;
      }
      if (
        this.late(held.sounding, now)
          ? this.working.has(held.sounding.of) || time - held.since < standsStill
          : !this.ready(held.sounding, now)
      ) {
        return held.sounding;
      }
    }
    this.held.set(same, { sounding, wanted: of, since: time });
    return sounding;
  }

  /** Keeps a sound that began at `began` where it is at `now`; one without runs at its own pace, over and over. */
  private play(sounding: Played, of: Source, now: number, began?: number, loud = 1) {
    const before = this.voices.get(sounding),
      { currentTime } = this.context!;
    let buffer = this.made.get(of)?.buffer;
    if (
      began !== undefined &&
      before?.buffer &&
      before.of !== of &&
      currentTime < before.until &&
      !this.ready({ at: began, of: of as SoundRecipe }, now)
    ) {
      // Heard from where the microphone was, until it is worked out from where it is.
      ({ buffer, began } = before);
      of = before.of as Source;
    }
    const due = began === undefined ? undefined : now - began;
    if (!buffer || (due !== undefined && (due < 0 || due > buffer.duration))) {
      this.stop(sounding);
      return;
    }
    const voice = this.voices.get(sounding),
      rate = voice && 'playbackRate' in voice.source ? voice.source.playbackRate : undefined;
    let behind = 0;
    if (voice && currentTime < voice.until) {
      voice.position += (currentTime - voice.at) * rate!.value;
      voice.at = currentTime;
      behind = due === undefined ? 0 : due - voice.position;
      if (voice.buffer === buffer && Math.abs(behind) < slip * Math.max(1, this.speed)) {
        if (due !== undefined) {
          rate!.value = Math.max(0.01, this.pace + 2 * behind);
        }
        voice.gain.gain.cancelScheduledValues(voice.until);
        voice.until = currentTime + patience;
        voice.gain.gain.setTargetAtTime(0, voice.until, 0.02);
        return;
      }
    }
    this.stop(sounding);
    const loop = due === undefined,
      from = Math.max(0, due ?? 0),
      source = new AudioBufferSourceNode(this.context!, { buffer, loop, playbackRate: loop ? 1 : this.pace }),
      gain = new GainNode(this.context!, { gain: 0 }),
      until = currentTime + patience;
    source.connect(gain).connect(this.ear!.input);
    // One that joins a running strike swells up, so that it never starts at its full level; the whole of one takes over
    // from its beginning at once.
    gain.gain.setTargetAtTime(loud, currentTime, loop ? 0.5 : voice ? 0.015 : from > 0.1 ? 0.1 : 0.005);
    gain.gain.setTargetAtTime(0, until, 0.02);
    source.start(0, from);
    this.voices.set(sounding, { of, began, buffer, source, gain, at: currentTime, position: from, until });
  }

  /** Keeps a steady sound running, as loud as it is now. */
  private keep(slot: number, one: Steady | Tone) {
    const of = 'of' in one ? one.of : one.from,
      buffer = 'of' in one ? this.made.get(one.of)?.buffer : undefined,
      { currentTime } = this.context!,
      until = currentTime + patience;
    let voice = this.voices.get(slot);
    if (!voice || voice.of !== of || voice.buffer !== buffer || currentTime >= voice.until) {
      this.stop(slot);
      if (!buffer && 'of' in one) {
        return;
      }
      const gain = new GainNode(this.context!, { gain: buffer ? 1 : 0 }),
        made = buffer ? steadyVoice(this.context!, buffer, gain, slot) : toneVoice(this.context!, gain);
      gain.connect(this.ear!.input);
      if (!buffer) {
        gain.gain.setTargetAtTime(1, currentTime, toneFades.in);
      }
      voice = {
        ...made,
        of,
        steer: made.steer as Voice['steer'],
        ...(buffer ? { buffer } : { fades: toneFades.out }),
        gain,
        at: currentTime,
        position: 0,
        until,
      };
      this.voices.set(slot, voice);
    } else {
      voice.gain.gain.cancelScheduledValues(voice.until);
      voice.until = until;
    }
    voice.gain.gain.setTargetAtTime(0, until, voice.fades ?? 0.02);
    voice.steer!(one, this.speed);
  }

  dispose = () => {
    presses.forEach((press) => removeEventListener(press, this.wake, true));
    this.strings?.end();
    this.engine?.end();
    this.stop();
    this.all.forEach((worker) => worker.terminate());
    void this.context?.close();
  };

  /** Works out what is missing: first the beginnings, of the latest first as it is due soonest, then the rest. */
  private prepare(all: readonly Source[]) {
    const missing = all.toReversed().filter((of) => !this.working.has(of) && !this.made.get(of)?.whole);
    for (const soon of [true, false]) {
      for (const of of missing.filter((source) => soon !== this.made.has(source))) {
        if (this.working.size < (soon ? mostWorkers : mostWorkers - 1)) {
          this.work({ of, soon });
        }
      }
    }
  }
  private hire() {
    const worker = new Worker(new URL('./sound-worker.ts', import.meta.url), { type: 'module' });
    this.all.push(worker);
    return worker;
  }
  private work(job: SoundJob) {
    const { of } = job;
    // No more are at work than there are.
    const worker = this.idle.pop()!;
    this.working.add(of);
    worker.onmessage = ({ data: { ears, whole } }: MessageEvent<SoundAnswer>) => {
      const buffer = new AudioBuffer({ numberOfChannels: 2, length: ears[0].length, sampleRate: soundRate });
      ears.forEach((ear, k) => buffer.copyToChannel(ear, k));
      this.made.set(of, { buffer, whole, begins: whole ? this.made.get(of)?.begins : buffer.duration });
      this.working.delete(of);
      this.idle.push(worker);
    };
    worker.postMessage(job);
  }

  /** Ends one sound, or all of them. */
  private stop(...ended: Played[]) {
    for (const sounding of ended.length ? ended : [...this.voices.keys()]) {
      const voice = this.voices.get(sounding);
      if (!voice) {
        continue;
      }
      const { source, gain, until, fades = 0.015 } = voice,
        { currentTime } = this.context!;
      this.voices.delete(sounding);
      if (currentTime < until) {
        gain.gain.cancelScheduledValues(until);
        gain.gain.setTargetAtTime(0, currentTime, fades);
      }
      const end = currentTime + Math.max(0.2, 8 * fades);
      this.quiet = Math.max(this.quiet, end);
      source.stop(end);
    }
  }
}
