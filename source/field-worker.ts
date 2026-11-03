import {
  compositionDiagnosticGain,
  compositionPhaseField,
  isSourceColorMixMode,
  mixCompositionColors,
  mixSourceColors,
  sourcePhaseField,
} from './colors.ts';
import type { SourceColorMixMode } from './colors.ts';
import { compositionLeaves, sampleComposition, validateComposition } from './composition.ts';
import type {
  CompositionNode,
  GroupNode,
  SerializedCompositionNode,
  SerializedGroupNode,
} from './composition.ts';
import {
  compileJavaScript,
  isSourceEnabled,
  leafLocalCoordinates,
  sampleLivingField,
  scaleSourceValue,
  sourceFormulas,
} from './field.ts';
import type { CombineMethod, FieldSource, Formula } from './field.ts';
import { estimateCompositionBounds, estimateFieldBounds, estimateTypicalFieldBounds } from './ranges.ts';
import type { FieldEstimateOptions } from './ranges.ts';
import type { CompositionEstimateOptions } from './sampler.ts';
type FieldWorkerPointOperation =
  | { kind: 'pick'; x: number; y: number }
  | { kind: 'mix'; n: number; mode: SourceColorMixMode }
  | { kind: 'phase'; n: number };
type FieldWorkerRequest = { id: number; preview?: string; t?: number } & (
  | ({ root: SerializedGroupNode; sources?: never } & (
      | FieldWorkerPointOperation
      | { kind?: 'sample'; n: number; method?: CombineMethod }
      | { kind: 'estimate'; method?: CombineMethod; seed: number; options?: CompositionEstimateOptions }
    ))
  | ({ root?: undefined; sources?: Omit<FieldSource, 'evaluate'>[] } & (
      | FieldWorkerPointOperation
      | { kind?: 'sample'; n: number; method: CombineMethod }
      | { kind: 'estimate'; method: CombineMethod; seed: number; options?: FieldEstimateOptions }
    ))
);

const fieldWorkerFormulas = new Map<string, Formula>();
const disabledFieldWorkerFormula: Formula = () => {
  throw new Error('Disabled source must not be evaluated');
};

function hydrateFieldWorkerSource(source: Omit<FieldSource, 'evaluate'>): FieldSource {
  // Keep the original array slot: subtraction owns the original first source as its base.
  if (!isSourceEnabled(source)) {
    return { ...source, evaluate: disabledFieldWorkerFormula };
  }
  try {
    let evaluate: Formula;
    if (source.shape === 'custom') {
      const cached = fieldWorkerFormulas.get(source.code);
      if (cached) {
        evaluate = cached;
      } else {
        evaluate = compileJavaScript(source.code);
        // Bound retained code and closures during repeated live edits.
        if (fieldWorkerFormulas.size >= 12) {
          fieldWorkerFormulas.delete(fieldWorkerFormulas.keys().next().value!);
        }
        fieldWorkerFormulas.set(source.code, evaluate);
      }
    } else {
      const preset = sourceFormulas.find((formula) => formula.id === source.shape);
      if (!preset) {
        throw new Error(`Unknown preset '${source.shape}'`);
      }
      evaluate = preset.evaluate;
    }
    return { ...source, evaluate };
  } catch (error) {
    throw new Error(
      `Source '${source.id}' (${source.name}): ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

self.onmessage = (event: MessageEvent<FieldWorkerRequest>): void => {
  const started = performance.now();
  const request = event.data;
  const { id, sources = [], t = 0 } = request;
  const post = (result: object, arrays: ArrayBufferView[] = []): void => {
    const transfer = arrays.map((array) => array.buffer as ArrayBuffer);
    self.postMessage({ id, ...result, workMs: performance.now() - started }, { transfer });
  };
  try {
    if (request.kind === 'mix' && !isSourceColorMixMode(request.mode)) {
      throw new Error(`Unknown color mix mode '${request.mode}'`);
    }
    if (request.root !== undefined) {
      const seen = new Set<SerializedCompositionNode>();
      const hydrateTree = (node: SerializedCompositionNode, parentEnabled = true): CompositionNode => {
        if (!node || seen.has(node)) {
          throw new Error('Composition must be a tree without shared nodes or cycles');
        }
        seen.add(node);
        const enabled = parentEnabled && isSourceEnabled(node);
        if (node.kind === 'group') {
          return { ...node, children: node.children.map((child) => hydrateTree(child, enabled)) };
        }
        if (node.kind !== 'source') {
          throw new Error('Unknown composition node kind');
        }
        if (!enabled) {
          return { ...node, evaluate: disabledFieldWorkerFormula };
        }
        if (request.kind === 'phase') {
          const preset = sourceFormulas.find((preset) => preset.id === node.shape && preset.supportsPhase);
          return { ...node, evaluate: preset?.evaluate ?? disabledFieldWorkerFormula };
        }
        return {
          ...hydrateFieldWorkerSource(node),
          kind: 'source',
          motion: node.motion,
          domain: node.domain,
        };
      };
      const root = hydrateTree(request.root) as GroupNode;
      validateComposition(root);
      if (request.kind === 'estimate') {
        post({
          estimate: estimateCompositionBounds(
            root,
            t,
            request.seed,
            request.options as CompositionEstimateOptions | undefined,
            request.preview,
          ),
        });
      } else if (request.kind === 'pick') {
        if (![request.x, request.y].every(Number.isFinite)) {
          throw new Error('Pick coordinates must be finite');
        }
        if (!Number.isFinite(t) || t < 0) {
          throw new Error('Simulation time t must be finite and nonnegative');
        }
        let sourceId: string | null = null,
          largest = Math.log(1e-6);
        for (const { source, gain } of compositionLeaves(root, request.preview)) {
          try {
            const local = leafLocalCoordinates(source, request.x, request.y);
            const scaling = { strength: source.strength, offset: source.offset };
            const value = scaleSourceValue(
              scaling,
              source.evaluate(local.x, local.y, t, source.softness ?? 0.12),
            );
            const diagnostic = compositionDiagnosticGain(gain);
            const weight = value === 0 ? -Infinity : Math.log(Math.abs(value)) + diagnostic.log;
            if (weight > largest) {
              largest = weight;
              sourceId = source.id;
            }
          } catch (error) {
            throw new Error(
              `Source '${source.id}' (${source.name}) at point [${request.x}, ${request.y}]: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
        post({ sourceId });
      } else if (request.kind === 'mix') {
        const pixels = mixCompositionColors(root, request.n, t, request.mode, request.preview);
        post({ pixels }, [pixels]);
      } else if (request.kind === 'phase') {
        const phase = compositionPhaseField(root, request.n, t, request.preview);
        post({ phase }, [phase.angles, phase.weights]);
      } else {
        const matrix = sampleComposition(root, request.n, t, request.preview),
          field = new Float64Array(request.n * request.n);
        for (let row = 0; row < request.n; row++) {
          field.set(matrix[row], row * request.n);
        }
        post({ field }, [field]);
      }
      return;
    }
    if (request.kind === 'phase') {
      const phaseSources = sources.flatMap((source) => {
        if (!isSourceEnabled(source)) {
          return [];
        }
        const preset = sourceFormulas.find((preset) => preset.id === source.shape && preset.supportsPhase);
        return preset ? [{ ...source, evaluate: preset.evaluate }] : [];
      });
      const phase = sourcePhaseField(phaseSources, request.n, t);
      post({ phase }, [phase.angles, phase.weights]);
      return;
    }
    const hydrated = sources.map(hydrateFieldWorkerSource);
    if (request.kind === 'estimate') {
      if (
        request.options !== undefined &&
        (!request.options || (request.options.mode !== 'typical' && request.options.mode !== 'stress'))
      ) {
        throw new Error('Unknown estimate mode');
      }
      if (!Number.isInteger(request.seed) || request.seed < 0 || request.seed > 0xffffffff) {
        throw new Error('Estimate seed must be an unsigned 32-bit integer');
      }
      post({
        estimate:
          request.options?.mode === 'typical'
            ? estimateTypicalFieldBounds(hydrated, request.method, t, request.options)
            : estimateFieldBounds(hydrated, request.method, t, request.seed),
      });
    } else if (request.kind === 'pick') {
      const { x, y } = request;
      if (![x, y].every(Number.isFinite)) {
        throw new Error('Pick coordinates must be finite');
      }
      if (!Number.isFinite(t) || t < 0) {
        throw new Error('Simulation time t must be finite and nonnegative');
      }
      let sourceId: string | null = null,
        largest = 1e-6;
      for (const source of hydrated) {
        if (!isSourceEnabled(source)) {
          continue;
        }
        try {
          if (
            ![source.x, source.y, source.radius, source.strength].every(Number.isFinite) ||
            source.radius <= 0
          ) {
            throw new Error('Requires finite coordinates, strength and a positive radius');
          }
          if (source.softness !== undefined && (!Number.isFinite(source.softness) || source.softness <= 0)) {
            throw new Error('Softness must be finite and positive');
          }
          const local = leafLocalCoordinates(source, x, y);
          const scaling = { strength: source.strength, offset: source.offset };
          const value = scaleSourceValue(
            scaling,
            source.evaluate(local.x, local.y, t, source.softness ?? 0.12),
          );
          // Strict comparison retains source order for equal contributions.
          if (Math.abs(value) > largest) {
            largest = Math.abs(value);
            sourceId = source.id;
          }
        } catch (error) {
          throw new Error(
            `Source '${source.id}' (${source.name}) at point [${x}, ${y}]: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      post({ sourceId });
    } else if (request.kind === 'mix') {
      const pixels = mixSourceColors(hydrated, request.n, t, request.mode);
      post({ pixels }, [pixels]);
    } else {
      const matrix = sampleLivingField(hydrated, request.n, request.method, t);
      const field = new Float64Array(request.n * request.n);
      for (let row = 0; row < request.n; row++) {
        field.set(matrix[row], row * request.n);
      }
      post({ field }, [field]);
    }
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
