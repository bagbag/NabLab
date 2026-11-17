import { DEFAULT_ANALYSIS_CELL_BUDGET, MIN_ANALYSIS_CELL_BUDGET } from './model/analysis-lattice';

/** How this browser shows the picture. An app setting kept in the browser, not in Looks, scenes or recipes. */
export type DisplaySettings = Readonly<{
  /** Asks for the float16 HDR canvas where the browser allows it. */
  hdr: boolean;
  /** In HDR, how far over SDR white a color may go, as a multiple of white. */
  headroom: number;
  /** Most nodes an analysis grid may hold before its step doubles; the device caps it. */
  analysisCells: number;
  /** Art samples per pixel along each axis: 1 is off, 2 and 4 cost 4 and 16 times the art. */
  supersampling: Supersampling;
  /** Seconds a slot recall dissolves the old picture into the new scene; 0 switches at once. */
  morphSeconds: number;
}>;
export const supersamplings = [1, 2, 4] as const;
export type Supersampling = (typeof supersamplings)[number];
export const displayDefaults: DisplaySettings = {
  hdr: false,
  headroom: 2,
  analysisCells: DEFAULT_ANALYSIS_CELL_BUDGET,
  supersampling: 1,
  morphSeconds: 0.75,
};
export const morphRange = { min: 0, max: 10 } as const;
/** Powers of two: the control steps through 1, 2, 4, 8, 16. */
export const headroomRange = { min: 1, max: 16 } as const;
export type DisplayStorage = Pick<Storage, 'getItem' | 'setItem'>;
const storageKey = 'nablab:display';

/** `maxCells` is the device's cap on the analysis grid; absent until the session reports it. */
export function clampDisplay(display: DisplaySettings, maxCells = Infinity): DisplaySettings {
  const headroom = Number.isFinite(display.headroom)
    ? Math.min(headroomRange.max, Math.max(headroomRange.min, display.headroom))
    : displayDefaults.headroom;
  const analysisCells = Number.isFinite(display.analysisCells)
    ? Math.round(Math.min(maxCells, Math.max(MIN_ANALYSIS_CELL_BUDGET, display.analysisCells)))
    : Math.min(maxCells, displayDefaults.analysisCells);
  const supersampling = supersamplings.includes(display.supersampling)
    ? display.supersampling
    : displayDefaults.supersampling;
  const morphSeconds = Number.isFinite(display.morphSeconds)
    ? Math.min(morphRange.max, Math.max(morphRange.min, display.morphSeconds))
    : displayDefaults.morphSeconds;
  return { hdr: display.hdr === true, headroom, analysisCells, supersampling, morphSeconds };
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
