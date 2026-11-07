import type { DisplayStorage } from './display';

/** How the fast-forward key behaves. An app setting kept in the browser, not in scenes or recipes (fx-2k31). */
export type FastForwardSettings = Readonly<{
  /** A press held at least this long is a boost that stops at release; a shorter one is a tap. */
  holdSeconds: number;
  /** How long a tap's burst runs. */
  burstSeconds: number;
}>;
export const fastForwardDefaults: FastForwardSettings = { holdSeconds: 0.4, burstSeconds: 5 };
export const fastForwardRanges = {
  holdSeconds: { min: 0.1, max: 2 },
  burstSeconds: { min: 1, max: 30 },
} as const;
const storageKey = 'field-explorer:fast-forward';

function clampOne(value: number | undefined, key: keyof FastForwardSettings): number {
  const { min, max } = fastForwardRanges[key];
  return value !== undefined && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fastForwardDefaults[key];
}

export function clampFastForward(settings: Partial<FastForwardSettings>): FastForwardSettings {
  return {
    holdSeconds: clampOne(settings.holdSeconds, 'holdSeconds'),
    burstSeconds: clampOne(settings.burstSeconds, 'burstSeconds'),
  };
}

/** The saved settings, or the defaults when nothing usable is saved. */
export function loadFastForward(storage: DisplayStorage | undefined): FastForwardSettings {
  try {
    const saved = JSON.parse(storage?.getItem(storageKey) ?? 'null') as Partial<FastForwardSettings> | null;
    return saved && typeof saved === 'object' ? clampFastForward(saved) : fastForwardDefaults;
  } catch {
    return fastForwardDefaults;
  }
}

export function saveFastForward(storage: DisplayStorage | undefined, settings: FastForwardSettings): void {
  try {
    storage?.setItem(storageKey, JSON.stringify(settings));
  } catch {
    // Storage full or blocked: the setting holds for this session only.
  }
}
