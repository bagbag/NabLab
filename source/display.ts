/** How this browser shows the picture. An app setting kept in the browser, not in Looks, scenes or recipes. */
export type DisplaySettings = Readonly<{
  /** Asks for the float16 HDR canvas where the browser allows it. */
  hdr: boolean;
  /** In HDR, how far over SDR white a color may go, as a multiple of white. */
  headroom: number;
}>;
export const displayDefaults: DisplaySettings = { hdr: false, headroom: 2 };
/** Powers of two: the control steps through 1, 2, 4, 8, 16. */
export const headroomRange = { min: 1, max: 16 } as const;
export type DisplayStorage = Pick<Storage, 'getItem' | 'setItem'>;
const storageKey = 'field-explorer:display';

export function clampDisplay(display: DisplaySettings): DisplaySettings {
  const headroom = Number.isFinite(display.headroom)
    ? Math.min(headroomRange.max, Math.max(headroomRange.min, display.headroom))
    : displayDefaults.headroom;
  return { hdr: display.hdr === true, headroom };
}

/** The browser's storage, absent where there is none or it is blocked. */
export function browserStorage(): DisplayStorage | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

/** The saved settings, or the defaults when nothing usable is saved. */
export function loadDisplay(storage: DisplayStorage | undefined): DisplaySettings {
  try {
    const saved = JSON.parse(storage?.getItem(storageKey) ?? 'null') as Partial<DisplaySettings> | null;
    return saved && typeof saved === 'object'
      ? clampDisplay({ ...displayDefaults, ...saved })
      : displayDefaults;
  } catch {
    return displayDefaults;
  }
}

export function saveDisplay(storage: DisplayStorage | undefined, display: DisplaySettings): void {
  try {
    storage?.setItem(storageKey, JSON.stringify(display));
  } catch {
    // Storage full or blocked: the setting holds for this session only.
  }
}
