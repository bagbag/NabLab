export type AutoThresholdRule = 'otsu' | 'relative' | 'zero';

/**
 * Auto's three times, all in scene time (the update's simulated seconds, so Speed stretches them and a pause
 * freezes them). Attack: how long the picture takes to ease to a new range or level. Hold: how long a new
 * extreme of the range is kept. Memory: how long the range then takes to let go, and how far back the level's
 * histogram reaches; 0 follows each moment. fields/field-auto-policy.wgsl runs them.
 */
export const defaultAutoTimes = Object.freeze({ attackSeconds: 0.5, holdSeconds: 3, memorySeconds: 10 });
export const maxAttackSeconds = 3;
export const maxHoldSeconds = 30;
export const maxMemorySeconds = 60;
