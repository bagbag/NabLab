type FieldWorkerRequest = {
  id: number; sources: Omit<FieldSource, 'evaluate'>[];
  t?: number;
} & ({ kind?: 'sample'; n: number; method: CombineMethod } | { kind: 'pick'; x: number; y: number } | { kind: 'mix'; n: number; mode: SourceColorMixMode } | { kind: 'phase'; n: number } | { kind: 'estimate'; method: CombineMethod; seed: number });

const fieldWorkerFormulas = new Map<string, Formula>();

self.onmessage = (event: MessageEvent<FieldWorkerRequest>): void => {
  const started = performance.now();
  const request = event.data;
  const { id, sources, t = 0 } = request;
  const post = (result: object, arrays: ArrayBufferView[] = []): void => {
    const transfer = arrays.map(array => array.buffer as ArrayBuffer);
    self.postMessage({ id, ...result, workMs: performance.now() - started }, { transfer });
  };
  try {
    if (request.kind === 'phase') {
      const phaseSources = sources.flatMap(source => {
        const preset = sourceFormulas.find(preset => preset.id === source.shape && preset.supportsPhase);
        return preset ? [{ ...source, evaluate: preset.evaluate }] : [];
      });
      const phase = sourcePhaseField(phaseSources, request.n, t);
      post({ phase }, [phase.angles, phase.weights]);
      return;
    }
    const hydrated: FieldSource[] = sources.map(source => {
      try {
        let evaluate: Formula;
        if (source.shape === 'custom') {
          const cached = fieldWorkerFormulas.get(source.code);
          if (cached) evaluate = cached;
          else {
            evaluate = compileJavaScript(source.code);
            // Bound retained code and closures during repeated live edits.
            if (fieldWorkerFormulas.size >= 12) {
              fieldWorkerFormulas.delete(fieldWorkerFormulas.keys().next().value!);
            }
            fieldWorkerFormulas.set(source.code, evaluate);
          }
        } else {
          const preset = sourceFormulas.find(formula => formula.id === source.shape);
          if (!preset) throw new Error(`Unknown preset '${source.shape}'`);
          evaluate = preset.evaluate;
        }
        return { ...source, evaluate };
      } catch (error) {
        throw new Error(`Source '${source.id}' (${source.name}): ${error instanceof Error ? error.message : String(error)}`);
      }
    });
    if (request.kind === 'estimate') {
      post({ estimate: estimateFieldBounds(hydrated, request.method, t, request.seed) });
    } else if (request.kind === 'pick') {
      const { x, y } = request;
      if (![x, y].every(Number.isFinite)) throw new Error('Pick coordinates must be finite');
      if (!Number.isFinite(t) || t < 0) throw new Error('Simulation time t must be finite and nonnegative');
      let sourceId: string | null = null, largest = 1e-6;
      for (const source of hydrated) {
        try {
          if (![source.x, source.y, source.radius, source.strength].every(Number.isFinite) || source.radius <= 0) {
            throw new Error('Requires finite coordinates, strength and a positive radius');
          }
          if (source.softness !== undefined && (!Number.isFinite(source.softness) || source.softness <= 0)) {
            throw new Error('Softness must be finite and positive');
          }
          const value = source.strength * source.evaluate((x - source.x) / source.radius, (y - source.y) / source.radius, t, source.softness ?? .12);
          if (!Number.isFinite(value) || Math.abs(value) > 1e6) throw new Error('Contribution must be finite with magnitude at most 1e6');
          // Strict comparison retains source order for equal contributions.
          if (Math.abs(value) > largest) { largest = Math.abs(value); sourceId = source.id; }
        } catch (error) {
          throw new Error(`Source '${source.id}' (${source.name}) at point [${x}, ${y}]: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      post({ sourceId });
    } else if (request.kind === 'mix') {
      const pixels = mixSourceColors(hydrated, request.n, t, request.mode);
      post({ pixels }, [pixels]);
    } else {
      const matrix = sampleLivingField(hydrated, request.n, request.method, t);
      const field = new Float64Array(request.n * request.n);
      for (let row = 0; row < request.n; row++) field.set(matrix[row], row * request.n);
      post({ field }, [field]);
    }
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
