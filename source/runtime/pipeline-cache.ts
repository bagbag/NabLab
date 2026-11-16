/**
 * Pipelines by the shader code they were built from, newest last. `start` begins a build without waiting for it, so
 * a program that is not drawing yet compiles while the drawn one keeps going; `get` joins a build in flight. A build
 * that fails leaves nothing behind, so the next ask retries and the failure reaches whoever waited.
 */
export type PipelineCache<T> = Readonly<{
  get(key: string): Promise<T>;
  /** True once `key`'s pipeline exists, so `get` costs nothing. */
  ready(key: string): boolean;
  /** `key`'s pipeline if it exists, counted as used so a drawing program is never the one dropped. */
  peek(key: string): T | undefined;
  clear(): void;
  readonly size: number;
}>;

/**
 * How many programs' pipelines each program-keyed cache keeps (evaluator, display, particle step, probe read). A
 * held Undo replays older programs one after another; this many keeps a realistic edit history compiled. Property
 * edits never change a program, so only structural edits and formula changes count against it.
 */
export const programCacheLimit = 16;

export function createPipelineCache<T>(build: (key: string) => Promise<T>, limit: number): PipelineCache<T> {
  const entries = new Map<string, { promise: Promise<T>; value?: T }>();
  return {
    get(key) {
      let entry = entries.get(key);
      if (entry) {
        // Most recently used last, so the newest few survive.
        entries.delete(key);
        entries.set(key, entry);
        return entry.promise;
      }
      const created: { promise: Promise<T>; value?: T } = { promise: build(key) };
      entry = created;
      entries.set(key, created);
      created.promise.then(
        (value) => {
          created.value = value;
        },
        () => {
          if (entries.get(key) === created) {
            entries.delete(key);
          }
        },
      );
      while (entries.size > limit) {
        entries.delete(entries.keys().next().value!);
      }
      return created.promise;
    },
    ready: (key) => entries.get(key)?.value !== undefined,
    peek(key) {
      const entry = entries.get(key);
      if (entry?.value !== undefined) {
        entries.delete(key);
        entries.set(key, entry);
      }
      return entry?.value;
    },
    clear: () => entries.clear(),
    get size() {
      return entries.size;
    },
  };
}
