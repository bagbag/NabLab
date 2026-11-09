/**
 * Pipelines by the shader code they were built from, newest last. `start` begins a build without waiting for it, so
 * a program that is not drawing yet compiles while the drawn one keeps going; `get` joins a build in flight. A build
 * that fails leaves nothing behind, so the next ask retries and the failure reaches whoever waited.
 */
export type PipelineCache<T> = Readonly<{
  get(key: string): Promise<T>;
  /** True once `key`'s pipeline exists, so `get` costs nothing. */
  ready(key: string): boolean;
  clear(): void;
  readonly size: number;
}>;

export function createPipelineCache<T>(build: (key: string) => Promise<T>, limit: number): PipelineCache<T> {
  const entries = new Map<string, { promise: Promise<T>; done: boolean }>();
  return {
    get(key) {
      let entry = entries.get(key);
      if (entry) {
        // Most recently used last, so the newest few survive.
        entries.delete(key);
        entries.set(key, entry);
        return entry.promise;
      }
      const created = { promise: build(key), done: false };
      entry = created;
      entries.set(key, created);
      created.promise.then(
        () => {
          created.done = true;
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
    ready: (key) => entries.get(key)?.done === true,
    clear: () => entries.clear(),
    get size() {
      return entries.size;
    },
  };
}
