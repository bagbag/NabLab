import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';

import { test } from 'vite-plus/test';

import { readLegacySource } from './legacy-source.mjs';

function explorer(dpr = 1, autoDraw = true, initial = {}) {
  const frames = [];
  const timers = new Map();
  let nextTimer = 0;
  const calls = [];
  const elements = {};
  const makeCanvas = (id) => {
    const context = new Proxy(
      {},
      {
        get: (target, key) =>
          target[key] ??
          ((...args) => {
            calls.push({ id, method: key, args, lineWidth: target.lineWidth, font: target.font });
            if (key === 'measureText') {
              return { width: String(args[0]).length * (parseFloat(target.font) || 12) * 0.6 };
            }
            if (key === 'createImageData') {
              return { data: new Uint8ClampedArray(args[0] * args[1] * 4) };
            }
          }),
      },
    );
    return { getContext: () => context };
  };
  for (const id of [
    ...readFileSync(new URL('../legacy-explorer.html', import.meta.url), 'utf8').matchAll(/id="([^"]+)"/g),
  ].map((match) => match[1])) {
    const events = {};
    elements[id] = {
      ...makeCanvas(id),
      value: '',
      checked: true,
      hidden: false,
      style: {},
      classList: { toggle() {} },
      _attributes: {},
      getAttribute(name) {
        return this._attributes[name] ?? null;
      },
      setAttribute(name, value) {
        this._attributes[name] = value;
      },
      setPointerCapture() {},
      querySelectorAll(selector = '') {
        return (this._children ?? []).filter(
          (child) =>
            !selector.includes('data-source-') ||
            (selector.includes('data-source-enabled')
              ? !!child.dataset.sourceEnabled
              : !!child.dataset.sourceId),
        );
      },
      get innerHTML() {
        return this._html ?? '';
      },
      set innerHTML(value) {
        this._html = value;
        this._children = [...value.matchAll(/data-source-(id|enabled)="([^"]+)"/g)].map((match) => ({
          dataset: { [match[1] === 'id' ? 'sourceId' : 'sourceEnabled']: match[2] },
          checked: false,
        }));
      },
      getBoundingClientRect: () => ({
        width: id === 'cellCanvas' ? 270 : 700,
        height: id === 'cellCanvas' ? 270 : 700,
        left: 0,
        top: 0,
      }),
      addEventListener: (name, fn) => (events[name] = fn),
      fire: (name, props = {}) =>
        events[name]?.({ pointerId: 1, button: 0, preventDefault() {}, target: elements[id], ...props }),
    };
  }
  elements.motionScope.value = 'field';
  elements.compare.checked = false;
  elements.comparisonView.value = 'heatmap';
  elements.threshold.value = '0.5';
  elements.brush.value = '1';
  elements.preset.value = 'empty';
  elements.ambiguity.value = 'center';
  elements.cyclicIntensity.value = 'magnitude';
  elements.colorRangeMode.value = 'threshold';
  elements.keepLook.checked = false;
  elements.autoAverage.value = '1';
  elements.autoThreshold.checked = false;
  elements.values.checked = false;
  elements.solid.checked = false;
  elements.shadingNone.checked = false;
  elements.experiment.value = 'painted';
  elements.resolution.value = '15';
  elements.combine.value = 'sum';
  elements.motion.value = 'drift';
  elements.speed.value = '1';
  elements.levels.checked = false;
  elements.gradient.checked = false;
  elements.sourcePreview.value = 'combined';
  elements.mix.checked = false;
  elements.phase.checked = false;
  elements.direction.checked = false;
  elements.orbitPaths.checked = false;
  elements.mixMode.value = 'weighted';
  elements.heatPalette.value = 'viridis';
  elements.heatBoost.value = '0';
  elements.arrowDensity.value = '3';
  elements.rangeMode.value = 'manual';
  elements.coloredLevels.checked = true;
  elements.scenePreset.value = 'droplets';
  elements.sceneSeed.value = '1';
  elements.levelCount.value = '8';
  for (const [id, props] of Object.entries(initial)) {
    Object.assign(elements[id], props);
  }
  const sandbox = {
    document: {
      addEventListener() {},
      getElementById: (id) => elements[id],
      createElement: () => makeCanvas('texture'),
    },
    window: { devicePixelRatio: dpr, addEventListener() {} },
    Uint8ClampedArray,
    Event,
    performance,
    setTimeout(fn) {
      const id = ++nextTimer;
      timers.set(id, fn);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    requestAnimationFrame(fn) {
      if (autoDraw && fn.name === 'flushRender') {
        fn(0);
      } else {
        frames.push(fn);
      }
    },
    ResizeObserver: class {
      observe() {}
    },
  };
  runInNewContext(
    stripTypeScriptTypes(
      readLegacySource(new URL('../field.ts', import.meta.url), 'utf8') +
        '\n' +
        readLegacySource(new URL('../composition.ts', import.meta.url), 'utf8') +
        '\n' +
        readLegacySource(new URL('../palettes.ts', import.meta.url), 'utf8') +
        '\n' +
        readLegacySource(new URL('../visuals.ts', import.meta.url), 'utf8') +
        '\n' +
        readLegacySource(new URL('../ranges.ts', import.meta.url), 'utf8') +
        '\n' +
        readLegacySource(new URL('../auto-threshold.ts', import.meta.url), 'utf8') +
        '\n' +
        readLegacySource(new URL('../colors.ts', import.meta.url), 'utf8') +
        '\n' +
        readLegacySource(new URL('../scenes.ts', import.meta.url), 'utf8') +
        '\n' +
        readLegacySource(new URL('../looks.ts', import.meta.url), 'utf8') +
        "\nconst fieldWorkerCode=\"\";\nfunction fixtureHydrate(node,active=true){active=active&&node.enabled!==false;return node.kind==='group'?{...node,children:node.children.map(child=>fixtureHydrate(child,active))}:{...node,evaluate:active?(node.shape==='custom'?compileJavaScript(node.code):sourceFormulas.find(shape=>shape.id===node.shape).evaluate):()=>0};}\nfunction createFieldSampler(){return {\n sampleTree:async(root,n,t=0,preview)=>sampleComposition(fixtureHydrate(root),n,t,preview),\n mixTree:async(root,n,t=0,mode='weighted',preview)=>mixCompositionColors(fixtureHydrate(root),n,t,mode,preview),\n phaseTree:async(root,n,t=0,preview)=>compositionPhaseField(fixtureHydrate(root),n,t,preview),\n estimateTree:async(root,t=0,seed=7123,options,preview)=>estimateCompositionBounds(fixtureHydrate(root),t,seed,options,preview),\n pickTree:async(root,x,y,t=0,preview)=>{let best=null,largest=Math.log(1e-6);for(const {source,gain} of compositionLeaves(fixtureHydrate(root),preview)){const local=leafLocalCoordinates(source,x,y),value=scaleSourceValue(source,source.evaluate(local.x,local.y,t,source.softness??.12)),weight=value===0?-Infinity:Math.log(Math.abs(value))+compositionDiagnosticGain(gain).log;if(weight>largest){largest=weight;best=source.id;}}return best;}\n};}\n" +
        readLegacySource(new URL('../main.ts', import.meta.url), 'utf8'),
      { mode: 'strip' },
    ),
    sandbox,
  );
  return {
    calls,
    elements,
    frames,
    async flushTimers() {
      for (const [id, fn] of [...timers]) {
        timers.delete(id);
        await fn();
      }
    },
    evaluate: (source) => runInNewContext(source, sandbox),
  };
}

test('Retina keeps contour, points and labels the same CSS size', () => {
  for (const dpr of [1, 2, 3]) {
    const app = explorer(dpr, true, { values: { checked: true } });
    const stroke = app.calls.find(
      (call) =>
        call.id === 'canvas' && call.method === 'stroke' && Math.abs(call.lineWidth * 700 - 2.5) < 0.001,
    );
    assert.ok(stroke, `contour width at ${dpr}x`);
    const point = app.calls.find((call) => call.id === 'canvas' && call.method === 'arc');
    assert.ok(Math.abs(point.args[2] * 700 - 3.1) < 0.001);
    const label = app.calls.find((call) => call.id === 'canvas' && call.method === 'fillText');
    assert.ok(Math.abs(parseFloat(label.font) - 12) < 0.001);
  }
});

test('undo restores a whole stroke; no-op strokes create no history; reset clears history', () => {
  const { elements: e, evaluate } = explorer();
  const at = (x) => ({ clientX: 8 + x * (684 / 14), clientY: 8 });
  e.draw.fire('click');
  e.canvas.fire('pointerdown', at(0));
  e.canvas.fire('pointermove', at(4));
  e.canvas.fire('pointerup', at(4));
  assert.equal(evaluate('field[0].slice(0,5).every(v => v === 1)'), true);
  e.undo.fire('click');
  assert.equal(evaluate('field[0].every(v => v === 0)'), true);
  assert.equal(e.undo.disabled, true);
  e.brush.value = '0';
  e.canvas.fire('pointerdown', at(0));
  e.canvas.fire('pointerup', at(0));
  assert.equal(e.undo.disabled, true);
  e.brush.value = '1';
  e.canvas.fire('pointerdown', at(0));
  e.canvas.fire('pointercancel');
  assert.equal(e.undo.disabled, false);
  e.reset.fire('click');
  assert.equal(e.undo.disabled, true);
});

test('heatmap toggles independently and inspector follows the selected saddle', () => {
  const app = explorer();
  const e = app.elements;
  assert.ok(app.calls.some((c) => c.method === 'drawImage'));
  e.preset.value = 'saddle';
  e.preset.fire('change');
  e.inspect.fire('click');
  assert.match(e.inspection.innerHTML, /case 5/);
  assert.ok(app.calls.some((c) => c.id === 'cellCanvas' && c.method === 'lineTo'));
  e.ambiguity.value = 'low';
  e.ambiguity.fire('input');
  assert.match(e.inspection.innerHTML, /Low corners connected/);
  const before = app.calls.length;
  e.grid.checked = false;
  e.heatmap.checked = false;
  e.heatmap.fire('input');
  assert.ok(!app.calls.slice(before).some((c) => c.method === 'drawImage'));
});

test('living mode preserves the painted experiment and its undo history', async () => {
  const { elements: e, evaluate } = explorer();
  e.draw.fire('click');
  e.canvas.fire('pointerdown', { clientX: 8, clientY: 8 });
  e.canvas.fire('pointerup', { clientX: 8, clientY: 8 });
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  assert.equal(evaluate('experiment'), 'living');
  assert.equal(evaluate('n'), 64);
  e.resolution.value = '128';
  await e.resolution.fire('change');
  assert.equal(evaluate('field.length'), 128);
  e.experiment.value = 'painted';
  await e.experiment.fire('change');
  assert.equal(evaluate('n'), 15);
  assert.equal(evaluate('field[0][0]'), 1);
  e.undo.fire('click');
  assert.equal(evaluate('field[0][0]'), 0);
});

test('living resampling preserves positions and all six combinations can be applied', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  const before = evaluate('JSON.stringify(sources.map(({x,y})=>({x,y})))');
  for (const count of [16, 17, 32, 64, 128, 256]) {
    e.resolution.value = String(count);
    await e.resolution.fire('change');
    assert.equal(evaluate('field.length'), count);
    assert.equal(evaluate('JSON.stringify(sources.map(({x,y})=>({x,y})))'), before);
  }
  e.resolution.value = '32';
  await e.resolution.fire('change');
  for (const method of ['sum', 'mean', 'max', 'min', 'product', 'rss']) {
    e.combine.value = method;
    await e.combine.fire('change');
    assert.equal(e.sceneError.hidden, true);
    assert.equal(evaluate('field.every(row=>row.every(Number.isFinite))'), true);
  }
});

test('source edits, custom simulation time, errors and restart are transactional', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  assert.equal(evaluate('running'), false);
  for (let i = 0; i < 2; i++) {
    await e.removeSource.fire('click');
  }
  assert.equal(evaluate('sources.length'), 1);
  e.formulaPreset.value = 'custom';
  e.formula.value = '(x, y, t) => 0.2 + t';
  e.strength.value = '1';
  e.radius.value = '.2';
  await e.formulaPreset.fire('change');
  assert.equal(evaluate('field[0][0]'), 0.2);
  await e.step.fire('click');
  assert.ok(Math.abs(evaluate('field[0][0]') - (0.2 + 1 / 60)) < 1e-12);
  const previous = evaluate('JSON.stringify(field)');
  e.formula.value = '(x,y,t) => NaN';
  await e.formulaPreset.fire('change');
  assert.equal(e.formulaError.hidden, false);
  assert.equal(evaluate('JSON.stringify(field)'), previous);
  assert.equal(evaluate('sources[0].code'), '(x, y, t) => 0.2 + t');
  await e.restart.fire('click');
  assert.equal(evaluate('simulationTime'), 0);
  assert.equal(evaluate('sources.length'), 3);
});

test('zoom and pan preserve world hit testing for cell inspection', () => {
  const { elements: e, evaluate } = explorer();
  e.zoom.value = '4';
  e.zoom.fire('input');
  e.inspect.fire('click');
  e.canvas.fire('pointerdown', { clientX: 350, clientY: 350 });
  assert.equal(evaluate('selected.x'), 7);
  assert.equal(evaluate('selected.y'), 7);
  e.pan.fire('click');
  e.canvas.fire('pointerdown', { clientX: 350, clientY: 350 });
  e.canvas.fire('pointermove', { clientX: 450, clientY: 350 });
  e.canvas.fire('pointerup', { clientX: 450, clientY: 350 });
  assert.ok(evaluate('camera.x') < 0.5);
  e.fit.fire('click');
  assert.equal(evaluate('camera.zoom'), 1);
  assert.equal(evaluate('camera.x'), 0.5);
});

test('a delayed living-mode response cannot overwrite a return to paint', async () => {
  const { elements: e, evaluate } = explorer();
  const previous = evaluate('JSON.stringify(field)');
  evaluate('sampler.sampleTree = () => new Promise(resolve => { globalThis.resolveSample = resolve; })');
  e.experiment.value = 'living';
  const pending = e.experiment.fire('change');
  e.experiment.value = 'painted';
  await e.experiment.fire('change');
  evaluate('resolveSample(Array.from({length:64},()=>Array(64).fill(.9)))');
  await pending;
  assert.equal(evaluate('experiment'), 'painted');
  assert.equal(evaluate('JSON.stringify(field)'), previous);
});

function deferSamples(evaluate) {
  evaluate(`globalThis.jobs=[];sampler.sampleTree=(root,n,t,preview)=>new Promise((resolve,reject)=>jobs.push({resolve,reject,root,s:worldSources(root),n,m:root.method,t,preview}));
    globalThis.finishJob=(index)=>{const job=jobs[index];job.resolve(sampleComposition(fixtureHydrate(job.root),job.n,job.t,job.preview));};`);
}

test('rapid combination and resolution requests cannot restore stale control values', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  deferSamples(evaluate);
  e.combine.value = 'mean';
  const mean = e.combine.fire('change');
  e.combine.value = 'max';
  const max = e.combine.fire('change');
  evaluate('finishJob(0)');
  await mean;
  evaluate('finishJob(1)');
  await max;
  assert.equal(e.combine.value, 'max');
  assert.equal(evaluate('appliedCombination'), 'max');
  assert.equal(evaluate("field[0][0] === sampleLivingField(sources,n,'max',simulationTime)[0][0]"), true);
  e.resolution.value = '128';
  const medium = e.resolution.fire('change');
  e.resolution.value = '256';
  const fine = e.resolution.fire('change');
  evaluate('finishJob(2)');
  await medium;
  evaluate('finishJob(3)');
  await fine;
  assert.equal(evaluate('n'), 256);
  assert.equal(e.resolution.value, '256');
  assert.equal(evaluate('field.length'), 256);
});

test('pause preserves a pending explicit edit but cancels pending motion advancement', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  deferSamples(evaluate);
  e.strength.value = '2';
  const edit = e.strength.fire('input');
  e.play.fire('click');
  evaluate('finishJob(0)');
  await edit;
  assert.equal(evaluate('sources[0].strength'), 2);
  assert.equal(evaluate('running'), false);
  e.play.fire('click');
  const time = evaluate('simulationTime'),
    before = evaluate('JSON.stringify(sources.map(({x,y})=>({x,y})))');
  const tick = evaluate('advance(1)');
  e.play.fire('click');
  evaluate('finishJob(1)');
  await tick;
  assert.equal(evaluate('simulationTime'), time);
  assert.equal(evaluate('JSON.stringify(sources.map(({x,y})=>({x,y})))'), before);
});

test('source edit, add, restart, and resolution commands compose while sampling is pending', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  deferSamples(evaluate);
  e.formulaPreset.value = 'cone';
  const apply = e.formulaPreset.fire('change');
  e.resolution.value = '128';
  const resize = e.resolution.fire('change');
  evaluate('finishJob(0)');
  await apply;
  evaluate('finishJob(1)');
  await resize;
  assert.equal(evaluate('sources[0].shape'), 'cone');
  assert.equal(evaluate('n'), 128);
  const add = e.addSource.fire('click');
  e.resolution.value = '32';
  const coarse = e.resolution.fire('change');
  evaluate('finishJob(2)');
  await add;
  evaluate('finishJob(3)');
  await coarse;
  assert.equal(evaluate('sources.length'), 4);
  assert.equal(evaluate('selectedSource'), 'source-10');
  assert.match(e.sourceList.innerHTML, /source-10/);
  e.resolution.value = '128';
  const finer = e.resolution.fire('change');
  const restart = e.restart.fire('click');
  evaluate('finishJob(4)');
  await finer;
  evaluate('finishJob(5)');
  await restart;
  assert.equal(evaluate('sources.length'), 3);
  assert.equal(evaluate('n'), 128);
  assert.equal(evaluate('simulationTime'), 0);
});

test('painted edits during pending living entry are saved at the successful boundary', async () => {
  const { elements: e, evaluate } = explorer();
  deferSamples(evaluate);
  e.experiment.value = 'living';
  const entering = e.experiment.fire('change');
  e.preset.value = 'saddle';
  e.preset.fire('change');
  const paint = evaluate('JSON.stringify(field)');
  evaluate('finishJob(0)');
  await entering;
  e.experiment.value = 'painted';
  await e.experiment.fire('change');
  assert.equal(evaluate('JSON.stringify(field)'), paint);
  assert.equal(evaluate('cellAt(7,7).code'), 5);
});

test('a paused tentative tick never leaks into the next edit; stale failures never roll back success', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  deferSamples(evaluate);
  const positions = evaluate('JSON.stringify(sources.map(({x,y})=>({x,y})))');
  const tick = evaluate('advance(1)');
  e.play.fire('click');
  e.strength.value = '2';
  const edit = e.strength.fire('input');
  evaluate('finishJob(0)');
  await tick;
  evaluate('finishJob(1)');
  await edit;
  assert.equal(evaluate('JSON.stringify(sources.map(({x,y})=>({x,y})))'), positions);
  assert.equal(evaluate('simulationTime'), 0);
  assert.equal(evaluate('sources[0].strength'), 2);
  e.combine.value = 'mean';
  const old = e.combine.fire('change');
  e.combine.value = 'max';
  const latest = e.combine.fire('change');
  evaluate('finishJob(3)');
  await latest;
  evaluate('jobs[2].reject(new Error("obsolete failure"))');
  await old;
  assert.equal(e.combine.value, 'max');
  assert.equal(e.sceneError.hidden, true);
});

test('live shape editing changes only shape across all selected sources', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  const before = evaluate('JSON.stringify(sources.map(({radius,strength})=>({radius,strength})))');
  e.allSources.checked = true;
  e.allSources.fire('change');
  e.formulaPreset.value = 'heart';
  e.radius.value = '.4';
  e.strength.value = '3';
  await e.formulaPreset.fire('change');
  assert.equal(evaluate('sources.every(source=>source.shape==="heart")'), true);
  assert.equal(evaluate('JSON.stringify(sources.map(({radius,strength})=>({radius,strength})))'), before);
});

test('classification batches hundreds of markers into two fills and dense labels wait for zoom', () => {
  const { elements: e, calls, evaluate } = explorer(1, true, { values: { checked: true } });
  assert.equal(calls.filter((c) => c.id === 'canvas' && c.method === 'fill').length, 2);
  assert.equal(calls.filter((c) => c.id === 'canvas' && c.method === 'arc').length, 225);
  e.resolution.value = '256';
  e.resolution.fire('change');
  assert.equal(e.densityHint.hidden, false);
  const before = calls.length;
  e.zoom.value = '16';
  e.zoom.fire('input');
  assert.ok(calls.slice(before).some((c) => c.id === 'canvas' && c.method === 'fillText'));
  assert.equal(evaluate('n'), 256);
});

test('zoom reuses contour geometry and multiple events schedule only one redraw', () => {
  const app = explorer(),
    e = app.elements;
  e.preset.value = 'islands';
  e.preset.fire('change');
  app.evaluate(
    'const originalCell=cellAt;globalThis.cellComputations=0;cellAt=(...args)=>{cellComputations++;return originalCell(...args);};',
  );
  e.zoom.value = '3';
  e.zoom.fire('input');
  assert.equal(app.evaluate('cellComputations'), 0);
  e.threshold.value = '.7';
  e.threshold.fire('input');
  assert.ok(app.evaluate('cellComputations') > 0);
  const queued = explorer(1, false);
  for (let i = 0; i < 20; i++) {
    queued.elements.zoom.value = String(1 + i / 4);
    queued.elements.zoom.fire('input');
  }
  assert.equal(queued.frames.filter((fn) => fn.name === 'flushRender').length, 1);
  assert.equal(queued.calls.filter((c) => c.method === 'clearRect').length, 0);
  queued.frames.find((fn) => fn.name === 'flushRender')(16);
  assert.ok(queued.calls.some((c) => c.method === 'clearRect'));
});

test('threshold fill is a cached image mask and follows the threshold', () => {
  const { elements: e, calls } = explorer();
  e.preset.value = 'gradient';
  e.preset.fire('change');
  e.heatmap.checked = false;
  e.solid.checked = true;
  e.points.checked = false;
  e.values.checked = false;
  e.contour.checked = false;
  e.solid.fire('input');
  const masks = calls.filter((c) => c.method === 'putImageData');
  const mask = masks.at(-1).args[0].data;
  assert.equal(mask[3], 0);
  assert.equal(mask[168 * 4 + 3], 155);
  const before = calls.length;
  e.zoom.value = '2';
  e.zoom.fire('input');
  assert.equal(calls.slice(before).filter((c) => c.method === 'putImageData').length, 0);
  e.threshold.value = '.75';
  e.threshold.fire('input');
  const changed = calls.filter((c) => c.method === 'putImageData').at(-1).args[0].data;
  assert.equal(changed[84 * 4 + 3], 0);
  assert.equal(changed[168 * 4 + 3], 155);
});

test('clicking an influence selects its source even with markers hidden', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  e.markers.checked = false;
  const id = evaluate('sources[1].id'),
    x = evaluate('sources[1].x'),
    y = evaluate('sources[1].y');
  const point = { clientX: 8 + 684 * x, clientY: 8 + 684 * y };
  e.draw.fire('click');
  e.canvas.fire('pointerdown', point);
  e.canvas.fire('pointerup', point);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(evaluate('selectedSource'), id);
  assert.equal(e.sourceList.querySelectorAll().find((input) => input.dataset.sourceId === id).checked, true);
});

test('late influence picks cannot override a newer selection or editor draft', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  e.markers.checked = false;
  evaluate('picker.pickTree=()=>new Promise(resolve=>{globalThis.resolvePick=resolve;})');
  e.draw.fire('click');
  const point = { clientX: 8 + 684 * 0.76, clientY: 8 + 684 * 0.4 };
  e.canvas.fire('pointerdown', point);
  e.canvas.fire('pointerup', point);
  const third = evaluate('sources[2].id');
  e.sourceList.fire('change', { target: { dataset: { sourceId: third }, checked: true } });
  evaluate('resolvePick(sources[1].id)');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(evaluate('selectedSource'), third);
  e.canvas.fire('pointerdown', point);
  e.canvas.fire('pointerup', point);
  e.formula.value = '(x,y,t) => t';
  e.formula.fire('input');
  evaluate('resolvePick(sources[0].id)');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(evaluate('selectedSource'), third);
  assert.equal(e.formula.value, '(x,y,t) => t');
});

test('faint source tails outside the displayed threshold region are not selectable', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  e.markers.checked = false;
  e.sourceList.fire('change', {
    target: { dataset: { sourceId: evaluate('sources[1].id') }, checked: true },
  });
  const selected = evaluate('selectedSource');
  evaluate('globalThis.pickCalls=0;picker.pickTree=async()=>{pickCalls++;return sources[0].id;}');
  e.draw.fire('click');
  const point = { clientX: 8, clientY: 8 };
  e.canvas.fire('pointerdown', point);
  e.canvas.fire('pointerup', point);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(evaluate('selectedNodes.size'), 0);
  assert.equal(evaluate('pickCalls'), 0);
});

test('source checklist supports All, partial selection and per-property live sliders', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  assert.equal(e.allSources.indeterminate, true);
  e.sourceList.fire('change', {
    target: { dataset: { sourceId: evaluate('sources[1].id') }, checked: true },
  });
  assert.equal(evaluate('selectedNodes.size'), 2);
  e.strength.value = '2';
  await e.strength.fire('input');
  assert.equal(evaluate('sources[0].strength'), 2);
  assert.equal(evaluate('sources[1].strength'), 2);
  assert.equal(evaluate('sources[2].strength'), 1);
  e.allSources.checked = true;
  e.allSources.fire('change');
  assert.equal(e.allSources.indeterminate, false);
  assert.equal(e.strengthValue.textContent, 'Mixed');
  const before = evaluate('JSON.stringify(sources.map(source=>source.strength))');
  e.radius.value = '.25';
  await e.radius.fire('input');
  assert.equal(evaluate('sources.every(source=>source.radius===.25)'), true);
  assert.equal(evaluate('JSON.stringify(sources.map(source=>source.strength))'), before);
  e.allSources.checked = false;
  e.allSources.fire('change');
  assert.equal(evaluate('selectedNodes.size'), 0);
  assert.equal(e.sourceEditor.hidden, true);
  assert.equal(e.applySource, undefined);
  assert.equal(e.editScope, undefined);
});

test('Ctrl/Cmd canvas selection toggles sources and a drag moves the selected group together', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  const point = (i) => ({
    clientX: 8 + 684 * evaluate(`sources[${i}].x`),
    clientY: 8 + 684 * evaluate(`sources[${i}].y`),
  });
  e.draw.fire('click');
  for (const i of [1, 2]) {
    const p = point(i);
    e.canvas.fire('pointerdown', { ...p, ctrlKey: true });
    e.canvas.fire('pointerup', p);
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(evaluate('selectedNodes.size'), 3);
  const before = evaluate('JSON.stringify(sources.map(({x,y})=>({x,y})))'),
    p = point(1);
  e.canvas.fire('pointerdown', p);
  e.canvas.fire('pointermove', { clientX: p.clientX + 20, clientY: p.clientY + 10 });
  e.canvas.fire('pointerup', { clientX: p.clientX + 20, clientY: p.clientY + 10 });
  await new Promise((resolve) => setImmediate(resolve));
  const original = JSON.parse(before),
    after = JSON.parse(evaluate('JSON.stringify(sources.map(({x,y})=>({x,y})))'));
  for (let i = 0; i < 3; i++) {
    assert.ok(Math.abs(after[i].x - original[i].x - 20 / 684) < 1e-10);
    assert.ok(Math.abs(after[i].y - original[i].y - 10 / 684) < 1e-10);
  }
});

test('a zero-strength source remains selectable only near its fixed-size handle', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  e.allSources.checked = true;
  e.allSources.fire('change');
  e.strength.value = '0';
  await e.strength.fire('input');
  e.allSources.checked = false;
  e.allSources.fire('change');
  e.markers.checked = false;
  e.draw.fire('click');
  const p = { clientX: 8 + 684 * 0.3, clientY: 8 + 684 * 0.35 };
  e.canvas.fire('pointerdown', p);
  e.canvas.fire('pointerup', p);
  assert.equal(evaluate('selectedSource'), 'source-1');
  assert.equal(evaluate('selectedNodes.size'), 1);
  const outside = { clientX: p.clientX + 20, clientY: p.clientY };
  e.canvas.fire('pointerdown', outside);
  e.canvas.fire('pointerup', outside);
  assert.equal(evaluate('selectedNodes.size'), 0);
});

test('custom code applies after a typing debounce, errors preserve a running scene, selection cancels drafts', async () => {
  const app = explorer(),
    e = app.elements;
  const evaluate = app.evaluate;
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.formulaPreset.value = 'custom';
  await e.formulaPreset.fire('change');
  evaluate(
    'globalThis.sampleCalls=0;const oldSample=sampler.sampleTree;sampler.sampleTree=(...args)=>{sampleCalls++;return oldSample(...args);};',
  );
  e.formula.value = '(x,y,t) => .2';
  e.formula.fire('input');
  e.formula.value = '(x,y,t) => .3+t';
  e.formula.fire('input');
  assert.equal(evaluate('sampleCalls'), 0);
  await app.flushTimers();
  assert.equal(evaluate('sampleCalls'), 1);
  assert.equal(evaluate('sources[0].code'), '(x,y,t) => .3+t');
  const previous = evaluate('JSON.stringify(field)');
  e.formula.value = '() => NaN';
  e.formula.fire('input');
  await app.flushTimers();
  assert.equal(evaluate('running'), true);
  assert.equal(evaluate('JSON.stringify(field)'), previous);
  assert.equal(e.formulaError.hidden, false);
  assert.equal(e.formula.value, '() => NaN');
  await evaluate('advance(1)');
  assert.equal(e.formula.value, '() => NaN');
  e.formula.value = '() => .9';
  e.formula.fire('input');
  e.allSources.checked = false;
  e.allSources.fire('change');
  await app.flushTimers();
  assert.equal(evaluate('sources[0].code'), '(x,y,t) => .3+t');
});

test('threshold bounds stay fixed as field values evolve and are retained separately by mode', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.rangeMode.value = 'manual';
  e.rangeMode.fire('change');
  const bounds = [e.threshold.min, e.threshold.max];
  assert.ok(Number(bounds[0]) <= 0 && Number(bounds[1]) > 0.5);
  e.formulaPreset.value = 'custom';
  e.formula.value = '(x,y,t) => 10+t';
  await e.formulaPreset.fire('change');
  await evaluate('advance(1)');
  evaluate('render()');
  assert.deepEqual([e.threshold.min, e.threshold.max], bounds);
  e.thresholdMin.value = '-2';
  e.thresholdMax.value = '5';
  e.thresholdMax.fire('change');
  e.threshold.value = '-1';
  e.threshold.fire('input');
  e.experiment.value = 'painted';
  await e.experiment.fire('change');
  assert.equal(e.threshold.min, '0');
  assert.equal(e.threshold.max, '1');
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  assert.equal(e.threshold.min, '-2');
  assert.equal(e.threshold.max, '5');
  assert.equal(e.threshold.value, '-1');
});

test('the shared small plot inset maps drawing and hit testing to the same pixels', () => {
  const { evaluate } = explorer();
  assert.ok(Math.abs(evaluate("view(0,'x')*700") - 8) < 1e-10);
  assert.ok(Math.abs(evaluate("view(1,'y')*700") - 692) < 1e-10);
  assert.ok(Math.abs(evaluate('world({clientX:8,clientY:8}).x')) < 1e-10);
});

test('a delayed removal cannot overwrite a newer custom draft', async () => {
  const app = explorer(),
    e = app.elements,
    evaluate = app.evaluate;
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  evaluate('changeSelection([sources[1].id])');
  e.formulaPreset.value = 'custom';
  e.formula.value = '() => .5';
  await e.formulaPreset.fire('change');
  evaluate('changeSelection([sources[0].id])');
  deferSamples(evaluate);
  const remove = e.removeSource.fire('click');
  evaluate('changeSelection([sources[1].id])');
  e.formula.value = '() => .987';
  e.formula.fire('input');
  evaluate('finishJob(0)');
  await remove;
  assert.equal(e.formula.value, '() => .987');
  const pending = app.flushTimers();
  evaluate('finishJob(1)');
  await pending;
  assert.equal(evaluate("sources.find(source=>source.id==='source-2').code"), e.formula.value);
});

test('a failed old-selection draft never reports an error in a different editor', async () => {
  const app = explorer(),
    e = app.elements,
    evaluate = app.evaluate;
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.formulaPreset.value = 'custom';
  await e.formulaPreset.fire('change');
  deferSamples(evaluate);
  e.formula.value = '() => NaN';
  e.formula.fire('input');
  const pending = app.flushTimers();
  evaluate('changeSelection([sources[1].id])');
  evaluate('jobs[0].reject(new Error("Source 1 invalid draft"))');
  await pending;
  assert.equal(e.formulaError.hidden, true);
  assert.equal(evaluate('selectedSource'), 'source-2');
});

test('a failed new-source request leaves only real sources selected', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  deferSamples(evaluate);
  const pending = e.addSource.fire('click');
  evaluate('jobs[0].reject(new Error("combined field rejected"))');
  await pending;
  assert.equal(evaluate('Array.from(selectedNodes).every(id=>sources.some(source=>source.id===id))'), true);
  assert.equal(evaluate('selectedNodes.has(selectedSource)'), true);
});

test('Edit hides the inspected cell highlight and diagram while retaining the cell selection', () => {
  const { elements: e, calls, evaluate } = explorer();
  e.inspect.fire('click');
  e.canvas.fire('pointerdown', { clientX: 350, clientY: 350 });
  assert.ok(calls.some((call) => call.id === 'canvas' && call.method === 'fillRect' && call.args[2] !== 1));
  const cell = evaluate('JSON.stringify(selected)'),
    before = calls.length;
  e.draw.fire('click');
  assert.equal(
    calls
      .slice(before)
      .filter((call) => call.id === 'canvas' && call.method === 'fillRect' && call.args[2] !== 1).length,
    0,
  );
  assert.equal(e.cellCanvas.hidden, true);
  assert.equal(evaluate('JSON.stringify(selected)'), cell);
  const hiddenEnd = calls.length;
  e.inspect.fire('click');
  assert.ok(
    calls
      .slice(hiddenEnd)
      .some((call) => call.id === 'canvas' && call.method === 'fillRect' && call.args[2] !== 1),
  );
  assert.equal(e.cellCanvas.hidden, false);
});

test('sample, source and cell labels use readable CSS-pixel font sizes', async () => {
  const app = explorer(1, true, { values: { checked: true } }),
    e = app.elements;
  const gridLabels = app.calls.filter((call) => call.id === 'canvas' && call.method === 'fillText');
  assert.ok(gridLabels.length > 0);
  assert.ok(gridLabels.every((call) => parseFloat(call.font) >= 10));
  e.preset.value = 'saddle';
  e.preset.fire('change');
  e.inspect.fire('click');
  assert.ok(
    app.calls
      .filter((call) => call.id === 'cellCanvas' && call.method === 'fillText')
      .every((call) => parseFloat(call.font) >= 10),
  );
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  assert.ok(
    app.calls
      .filter((call) => call.id === 'canvas' && call.method === 'fillText')
      .every((call) => parseFloat(call.font) >= 10),
  );
});

test('dense Values shows a readable subset instead of disappearing', () => {
  const { elements: e, calls } = explorer(1, true, { values: { checked: true } });
  e.resolution.value = '256';
  const before = calls.length;
  e.resolution.fire('change');
  const labels = calls.slice(before).filter((call) => call.id === 'canvas' && call.method === 'fillText');
  assert.ok(labels.length > 0);
  assert.ok(labels.length < 256 * 256);
});

test('focused dropdown arrows skip disabled choices, dispatch changes, and keep boundary values', () => {
  const { evaluate } = explorer();
  const result = JSON.parse(
    evaluate(`JSON.stringify((()=>{
    const events=[];let prevented=0;
    const select={tagName:'SELECT',multiple:false,disabled:false,value:'a',options:[{value:'mixed',disabled:true},{value:'a',disabled:false},{value:'disabled',disabled:true},{value:'b',disabled:false}],dispatchEvent(event){events.push(event.type);}};
    const key=name=>adjustFocusedSelect({target:select,key:name,preventDefault(){prevented++;}});
    key('ArrowDown');const down=select.value;key('ArrowRight');const boundary=select.value;key('ArrowUp');const up=select.value;key('End');const end=select.value;key('Home');
    return {down,boundary,up,end,home:select.value,events,prevented};
  })())`),
  );
  assert.deepEqual(
    [result.down, result.boundary, result.up, result.end, result.home],
    ['b', 'b', 'a', 'b', 'a'],
  );
  assert.equal(result.prevented, 5);
  assert.deepEqual(result.events, [
    'input',
    'change',
    'input',
    'change',
    'input',
    'change',
    'input',
    'change',
  ]);
});

test('dropdown shortcuts preserve native opening keys and leave other inputs alone', () => {
  const { evaluate } = explorer();
  const result = JSON.parse(
    evaluate(`JSON.stringify((()=>{
    let prevented=0;const select={tagName:'SELECT',multiple:false,disabled:false,value:'a',options:[{value:'a'}],dispatchEvent(){throw Error('unexpected change');}};
    const results=[['Enter',{}],[' ',{}],['ArrowDown',{altKey:true}],['ArrowUp',{ctrlKey:true}],['ArrowDown',{metaKey:true}]].map(([key,flags])=>adjustFocusedSelect({target:select,key,...flags,preventDefault(){prevented++;}}));
    results.push(adjustFocusedSelect({target:{tagName:'INPUT'},key:'ArrowDown',preventDefault(){prevented++;}}));return{results,prevented};
  })())`),
  );
  assert.deepEqual(result.results, Array(6).fill(false));
  assert.equal(result.prevented, 0);
});

test('zoomed value labels skip offscreen samples instead of clamping them into view', () => {
  const { elements: e, calls } = explorer(1, true, { values: { checked: true } });
  e.points.checked = false;
  const before = calls.length;
  e.zoom.value = '16';
  e.zoom.fire('input');
  const labels = calls.slice(before).filter((call) => call.id === 'canvas' && call.method === 'fillText');
  assert.equal(labels.length, 1);
  assert.equal(labels[0].args[0], '0.00');
});

test('sample labels use fixed two decimals and evenly spaced top rows', () => {
  const { elements: e, calls } = explorer(1, true, { values: { checked: true } });
  e.resolution.value = '64';
  e.resolution.fire('change');
  const before = calls.length;
  e.preset.value = 'islands';
  e.preset.fire('change');
  const labels = calls.slice(before).filter((call) => call.id === 'canvas' && call.method === 'fillText');
  assert.ok(labels.length > 0);
  assert.ok(labels.every((call) => /^-?\d+\.\d{2}$/.test(call.args[0])));
  const rows = [...new Set(labels.map((call) => call.args[2]))].sort((a, b) => a - b);
  const gaps = rows.slice(1).map((y, i) => y - rows[i]);
  assert.ok(gaps.every((gap) => gap >= 32));
  assert.ok(Math.max(...gaps) - Math.min(...gaps) < 12);
});

test('tiny signed sample values display 0.00 without scientific notation or negative zero', () => {
  const { calls, evaluate } = explorer(1, true, { values: { checked: true } });
  for (const value of [1.23e-8, -1.23e-8]) {
    const before = calls.length;
    evaluate(`field=Array.from({length:n},()=>Array(n).fill(${value}));updateRange();render();`);
    const labels = calls.slice(before).filter((call) => call.id === 'canvas' && call.method === 'fillText');
    assert.ok(labels.length > 0);
    assert.ok(labels.every((call) => call.args[0] === '0.00'));
  }
});

test('softness edits apply only that property and native controls follow support', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  assert.equal(e.softnessControls.hidden, true);
  e.allSources.checked = true;
  e.allSources.fire('change');
  e.formulaPreset.value = 'heart';
  await e.formulaPreset.fire('change');
  assert.equal(e.softnessControls.hidden, false);
  const before = evaluate('JSON.stringify(sources.map(({softness,...rest})=>rest))');
  e.softness.value = '.3';
  await e.softness.fire('input');
  assert.equal(evaluate('sources.every(source=>source.softness===.3)'), true);
  assert.equal(evaluate('JSON.stringify(sources.map(({softness,...rest})=>rest))'), before);
});

test('source preview isolates a contribution while preserving the full scene and reducer', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.combine.value = 'max';
  await e.combine.fire('change');
  const before = evaluate('JSON.stringify(sources)');
  e.sourcePreview.value = 'source-2';
  await e.sourcePreview.fire('change');
  assert.equal(
    evaluate(
      'JSON.stringify(field)===JSON.stringify(sampleLivingField([sources[1]],n,"sum",simulationTime))',
    ),
    true,
  );
  assert.equal(evaluate('JSON.stringify(sources)'), before);
  assert.equal(e.combine.value, 'max');
  assert.equal(evaluate('displayedSources().length'), 1);
  e.sourcePreview.value = 'combined';
  await e.sourcePreview.fire('change');
  assert.equal(evaluate('field[20][20]===sampleLivingField(sources,n,"max",simulationTime)[20][20]'), true);
  e.sourcePreview.value = 'source-1';
  await e.sourcePreview.fire('change');
  await e.removeSource.fire('click');
  assert.equal(evaluate('previewSource'), 'combined');
  assert.equal(evaluate('sources.length'), 2);
});

test('heatmap uses opaque fixed-scale colors, reuses buffers and invalidates on bounds changes', () => {
  const { elements: e, evaluate } = explorer();
  e.heatmap.checked = true;
  e.heatmap.fire('input');
  evaluate(
    'globalThis.previousImage=heatImage;globalThis.previousPixels=Array.from(heatImage.data);render();',
  );
  assert.equal(evaluate('heatImage===previousImage'), true);
  assert.equal(evaluate('heatImage.data.every((value,i)=>i%4!==3||value===255)'), true);
  e.threshold.value = '.8';
  e.threshold.fire('input');
  assert.equal(evaluate('Array.from(heatImage.data).every((value,i)=>value===previousPixels[i])'), true);
  e.thresholdMax.value = '2';
  e.thresholdMin.value = '0';
  e.thresholdMax.fire('change');
  assert.equal(e.heatHigh.textContent, '2.00');
  assert.equal(evaluate('heatImage===previousImage'), true);
});

test('grid cache survives field edits but rebuilds for a changed view', () => {
  const { calls, elements: e, evaluate } = explorer();
  e.grid.checked = true;
  e.grid.fire('input');
  const before = calls.length;
  evaluate('field[0][0]=.3;updateRange();render();');
  assert.equal(
    calls.slice(before).filter((call) => call.id === 'texture' && call.method === 'stroke').length,
    0,
  );
  const next = calls.length;
  e.zoom.value = '2';
  e.zoom.fire('input');
  assert.equal(
    calls.slice(next).filter((call) => call.id === 'texture' && call.method === 'stroke').length,
    1,
  );
});

test('level contours cache geometry across zoom; 512 is a supported resampling size', async () => {
  const { elements: e, evaluate } = explorer();
  e.preset.value = 'gradient';
  e.preset.fire('change');
  e.levels.checked = true;
  e.levels.fire('input');
  assert.equal(evaluate('levelContours.length'), 8);
  evaluate('globalThis.previousLevels=levelContours');
  e.zoom.value = '2';
  e.zoom.fire('input');
  assert.equal(evaluate('levelContours===previousLevels'), true);
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.resolution.value = '512';
  await e.resolution.fire('change');
  assert.equal(evaluate('field.length'), 512);
  assert.equal(evaluate('field[0].length'), 512);
});

test('paused and painted experiments stop scheduling animation frames', async () => {
  const { elements: e, frames } = explorer();
  assert.equal(frames.length, 0);
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  assert.equal(frames.length, 1);
  e.play.fire('click');
  await frames.shift()(1000);
  assert.equal(frames.length, 0);
});

test('preview never commits an invalid hidden source and rolls the scene back', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.sourcePreview.value = 'source-2';
  await e.sourcePreview.fire('change');
  const before = evaluate('JSON.stringify(sources)');
  e.formulaPreset.value = 'custom';
  e.formula.value = '()=>NaN';
  await e.formulaPreset.fire('change');
  assert.equal(e.formulaError.hidden, false);
  assert.equal(evaluate('JSON.stringify(sources)'), before);
});

test('pending preview retains marker and picking ownership of the displayed field', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  deferSamples(evaluate);
  e.sourcePreview.value = 'source-2';
  const pending = e.sourcePreview.fire('change');
  assert.equal(evaluate('displayedSources().length'), 3);
  evaluate('jobs[0].resolve(sampleComposition(fixtureHydrate(desiredLiving.root),n,simulationTime))');
  await Promise.resolve();
  await Promise.resolve();
  if (evaluate('jobs.length') > 1) {
    evaluate('jobs[1].resolve(sampleLivingField([sources[1]],n,"sum",simulationTime))');
  }
  await pending;
  assert.equal(evaluate('displayedSources()[0].id'), 'source-2');
});

test('a pending scene load and resolution edit commit one coherent scene', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  deferSamples(evaluate);
  e.scenePreset.value = 'terrain';
  const load = e.scenePreset.fire('change');
  e.resolution.value = '32';
  const resize = e.resolution.fire('change');
  evaluate('finishJob(0)');
  await load;
  evaluate('finishJob(1)');
  await resize;
  assert.equal(evaluate('sources[0].shape'), 'fractal');
  assert.equal(evaluate('n'), 32);
  assert.equal(evaluate('currentScene'), 'terrain');
  assert.equal(e.scenePreset.value, 'terrain');
  assert.equal(e.heatmap.checked, true);
  assert.equal(e.levels.checked, true);
  assert.equal(e.motion.value, 'still');
});

test('scene profiles replace stale view settings and reset restores the selected preset', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.grid.checked = true;
  e.values.checked = true;
  e.zoom.value = '8';
  e.zoom.fire('input');
  e.scenePreset.value = 'terrain';
  await e.scenePreset.fire('change');
  assert.equal(e.heatmap.checked, true);
  assert.equal(e.heatPalette.value, 'batlow');
  assert.equal(e.grid.checked, false);
  assert.equal(e.values.checked, false);
  assert.equal(evaluate('camera.zoom'), 1);
  e.scenePreset.value = 'waves';
  await e.scenePreset.fire('change');
  assert.equal(e.phase.checked, true);
  assert.ok(evaluate('phaseSamples.weights.some(v=>v>0)'));
  e.strength.value = '2';
  await e.strength.fire('input');
  await e.restart.fire('click');
  assert.equal(evaluate('currentScene'), 'waves');
  assert.equal(evaluate('simulationTime'), 0);
  assert.equal(evaluate('sources[0].strength'), 1);
});

test('source colors and signed strength edit per property; mixing is optional and follows preview', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  assert.equal(evaluate('mixedPixels'), null);
  const before = evaluate('JSON.stringify(sources.map(({color,...source})=>source))');
  e.allSources.checked = true;
  e.allSources.fire('change');
  e.sourceColor.value = '#123456';
  await e.sourceColor.fire('input');
  assert.equal(evaluate('sources.every(source=>source.color==="#123456")'), true);
  assert.equal(evaluate('JSON.stringify(sources.map(({color,...source})=>source))'), before);
  e.strength.value = '-1';
  await e.strength.fire('input');
  assert.equal(evaluate('sources.every(source=>source.strength===-1)'), true);
  e.mix.checked = true;
  await e.mix.fire('input');
  assert.ok(evaluate('mixedPixels.length>0'));
  assert.equal(e.heatmap.checked, false);
  e.sourcePreview.value = 'source-2';
  await e.sourcePreview.fire('change');
  assert.equal(evaluate('displayedSources().length'), 1);
  e.solid.checked = true;
  await e.solid.fire('input');
  assert.equal(evaluate('mixedPixels'), null);
});

test('Fit current range pads data and threshold, then remains stable across motion', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.fitRange.fire('click');
  const bounds = [e.threshold.min, e.threshold.max];
  assert.ok(Number(bounds[0]) < evaluate('rangeMin'));
  assert.ok(Number(bounds[1]) > evaluate('rangeMax'));
  await evaluate('advance(1)');
  evaluate('render()');
  assert.deepEqual([e.threshold.min, e.threshold.max], bounds);
});

test('manual range edits during a scene load survive the composed commit', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  deferSamples(evaluate);
  e.scenePreset.value = 'terrain';
  const load = e.scenePreset.fire('change');
  e.thresholdMin.value = '-2';
  e.thresholdMax.value = '5';
  e.thresholdMax.fire('change');
  evaluate('finishJob(0)');
  await load;
  if (evaluate('jobs.length') > 1) {
    evaluate('finishJob(1)');
    await Promise.resolve();
    await Promise.resolve();
  }
  assert.equal(e.threshold.min, '-2');
  assert.equal(e.threshold.max, '5');
});

test('adding a source during loading preserves the new source selection', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  deferSamples(evaluate);
  e.scenePreset.value = 'terrain';
  const load = e.scenePreset.fire('change'),
    add = e.addSource.fire('click');
  evaluate('finishJob(0)');
  await load;
  evaluate('finishJob(1)');
  await add;
  assert.equal(evaluate('currentScene'), 'terrain');
  assert.equal(evaluate('selectedSource'), 'source-10');
});

test('Inspect and a cell chosen during loading survive the scene commit', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  deferSamples(evaluate);
  e.scenePreset.value = 'terrain';
  const load = e.scenePreset.fire('change');
  e.inspect.fire('click');
  e.canvas.fire('pointerdown', { clientX: 350, clientY: 350 });
  evaluate('finishJob(0)');
  await load;
  assert.equal(evaluate('mode'), 'inspect');
  assert.notEqual(evaluate('selected'), null);
});

test('a pending color view keeps rendering the committed field', async () => {
  const { elements: e, calls, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.grid.checked = false;
  deferSamples(evaluate);
  e.mix.checked = true;
  const pending = e.mix.fire('input');
  const before = calls.length;
  evaluate('render()');
  const drawing = calls.slice(before).filter((call) => call.id === 'canvas');
  assert.ok(
    !drawing.some((call) => call.method === 'fillRect') ||
      drawing.some((call) => call.method === 'drawImage'),
  );
  evaluate('finishJob(0)');
  await pending;
});

test('continuous source dragging commits intermediate positions without a growing sample queue', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  const point = JSON.parse(
    evaluate('JSON.stringify({clientX:view(sources[0].x,"x")*700,clientY:view(sources[0].y,"y")*700})'),
  );
  e.draw.fire('click');
  const initial = evaluate('sources[0].x');
  deferSamples(evaluate);
  e.canvas.fire('pointerdown', point);
  e.canvas.fire('pointermove', { ...point, clientX: point.clientX + 20 });
  e.canvas.fire('pointermove', { ...point, clientX: point.clientX + 40 });
  assert.equal(evaluate('jobs.length'), 1, 'coalesce pointer targets until the current pipeline finishes');
  evaluate('finishJob(0)');
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
  assert.ok(evaluate('sources[0].x') > initial, 'a completed position is visible before release');
  e.canvas.fire('pointerup', { ...point, clientX: point.clientX + 60 });
  evaluate('finishJob(1)');
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
  if (evaluate('jobs.length') > 2) {
    evaluate('finishJob(2)');
    for (let i = 0; i < 8; i++) {
      await Promise.resolve();
    }
  }
  assert.ok(
    Math.abs(evaluate('sources[0].x') - initial - 60 / 684) < 1e-8,
    'release applies the latest pointer target',
  );
});

test('automatic and estimated ranges use sum for an isolated negative preview', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.strength.value = '-1';
  await e.strength.fire('input');
  e.combine.value = 'rss';
  await e.combine.fire('change');
  e.sourcePreview.value = 'source-1';
  await e.sourcePreview.fire('change');
  e.rangeMode.value = 'full';
  e.rangeMode.fire('change');
  assert.ok(Number(e.threshold.min) <= -1);
  evaluate(
    'globalThis.estimatePreview="";estimator.estimateTree=async(root,t,seed,options,preview)=>{estimatePreview=preview;return {min:-1,max:0,snapshots:100,samples:96100};}',
  );
  e.rangeMode.value = 'estimated';
  await e.rangeMode.fire('change');
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
  assert.equal(evaluate('estimatePreview'), 'source-1');
  assert.ok(Number(e.threshold.min) <= -1);
});

test('manual range selection clears an in-flight estimate status', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  evaluate(
    'globalThis.estimateJobs=[];estimator.estimateTree=()=>new Promise(resolve=>estimateJobs.push(resolve))',
  );
  e.rangeMode.value = 'estimated';
  e.rangeMode.fire('change');
  assert.equal(evaluate('estimationPending'), true);
  e.rangeMode.value = 'manual';
  e.rangeMode.fire('change');
  evaluate('estimateJobs[0]({min:0,max:1,snapshots:100,samples:96100})');
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
  assert.equal(evaluate('estimationPending'), false);
  assert.doesNotMatch(e.rangeStatus.textContent, /Estimating/);
});

test('startup applies the full default profile over restored browser controls', async () => {
  const { elements: e, evaluate } = explorer(1, true, {
    experiment: { value: 'living', _attributes: { 'data-start': 'living' } },
    motion: { value: 'still' },
    speed: { value: '2' },
    heatPalette: { value: 'berlin' },
  });
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
  assert.equal(evaluate('experiment'), 'living');
  assert.equal(e.motion.value, 'drift');
  assert.equal(e.speed.value, '1');
  assert.equal(e.heatPalette.value, 'viridis');
  assert.equal(evaluate('sources.length'), 3);
});

test('a preset load replaces timing inherited from the previous scene', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  evaluate('sampleCost=12345');
  e.scenePreset.value = 'ring';
  await e.scenePreset.fire('change');
  assert.ok(evaluate('sampleCost') < 12345);
});

test('ordinary presets keep the chosen resolution while Contour Lab temporarily uses its study grid', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.resolution.value = '256';
  await e.resolution.fire('change');
  for (const id of ['terrain', 'ring', 'contour-lab', 'waves']) {
    e.scenePreset.value = id;
    await e.scenePreset.fire('change');
    assert.equal(evaluate('n'), id === 'contour-lab' ? 17 : 256);
  }
});

test('value labels remain centered on left and right edge sample nodes', () => {
  const { elements: e, calls, evaluate } = explorer();
  e.values.checked = true;
  e.preset.value = 'gradient';
  const before = calls.length;
  e.preset.fire('change');
  const labels = calls.slice(before).filter((call) => call.id === 'canvas' && call.method === 'fillText'),
    top = Math.min(...labels.map((call) => call.args[2]));
  const row = labels.filter((call) => Math.abs(call.args[2] - top) < 1e-7);
  const left = row[0],
    right = row.at(-1);
  for (const [label, x] of [
    [left, 0],
    [right, 1],
  ]) {
    const center = label.args[1] + (label.args[0].length * parseFloat(label.font) * 0.6) / 2;
    assert.ok(Math.abs(center - evaluate(`view(${x},'x')*700`)) < 1e-6);
  }
});

test('scene changes discard FPS samples from the previous scene', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  evaluate('resetFps();recordDrawFrame(100);recordDrawFrame(200);recordDrawFrame(300)');
  assert.equal(evaluate('displayFps'), 10);
  e.scenePreset.value = 'waves';
  await e.scenePreset.fire('change');
  assert.equal(evaluate('displayFps'), 0);
  evaluate('recordDrawFrame(1000);recordDrawFrame(1016);recordDrawFrame(1032)');
  assert.equal(evaluate('displayFps'), 62.5);
});

test('presets initialize useful Auto bounds and level, while the threshold slider freezes both', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.scenePreset.value = 'droplets';
  await e.scenePreset.fire('change');
  assert.equal(e.autoThreshold.checked, true);
  assert.ok(Number(e.threshold.max) < 3);
  assert.ok(Number(e.threshold.value) > 0 && Number(e.threshold.value) < evaluate('rangeMax'));
  e.threshold.value = '.6';
  e.threshold.fire('input');
  const bounds = [e.threshold.min, e.threshold.max];
  assert.equal(e.autoThreshold.checked, false);
  await evaluate('advance(1)');
  evaluate('render()');
  assert.equal(e.threshold.value, '.6');
  assert.deepEqual([e.threshold.min, e.threshold.max], bounds);
  e.autoThreshold.checked = true;
  e.autoThreshold.fire('change');
  assert.equal(evaluate('rangeModes.living'), 'auto');
  e.scenePreset.value = 'dipole';
  await e.scenePreset.fire('change');
  assert.equal(Number(e.threshold.value), 0);
  e.scenePreset.value = 'contour-lab';
  await e.scenePreset.fire('change');
  assert.equal(e.autoThreshold.checked, false);
  assert.equal(Number(e.threshold.value), 0.5);
});

test('tiny custom Auto fields retain a meaningful full-precision threshold', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.allSources.checked = true;
  e.allSources.fire('change');
  e.formulaPreset.value = 'custom';
  e.formula.value = '(x,y) => 1e-8*(.5+.5*Math.tanh(x))';
  await e.formulaPreset.fire('change');
  e.autoThreshold.checked = true;
  e.autoThreshold.fire('change');
  assert.equal(e.threshold.step, 'any');
  assert.ok(Number(e.threshold.value) > 0 && Number(e.threshold.value) < 1e-7);
  assert.ok(Number(e.threshold.max) < 1e-7);
});

test('paused level contours reuse one raster across threshold changes and invalidate on camera edits', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.scenePreset.value = 'ring';
  await e.scenePreset.fire('change');
  e.threshold.value = '.4';
  e.threshold.fire('input');
  const key = evaluate('levelRasterKey');
  assert.ok(key);
  e.threshold.value = '.3';
  e.threshold.fire('input');
  assert.equal(evaluate('levelRasterKey'), key);
  e.zoom.value = '2';
  e.zoom.fire('input');
  assert.notEqual(evaluate('lastLevelRasterCandidate'), key);
  e.levels.checked = false;
  e.levels.fire('input');
  assert.equal(evaluate('levelRasterKey'), '');
  assert.equal(evaluate('levelTexture.width'), 0);
});

test('manual threshold edits during a pending scene load keep Auto disabled after commit', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.scenePreset.value = 'droplets';
  await e.scenePreset.fire('change');
  deferSamples(evaluate);
  const bounds = [e.threshold.min, e.threshold.max];
  e.scenePreset.value = 'terrain';
  const load = e.scenePreset.fire('change');
  e.threshold.value = '.42';
  e.threshold.fire('input');
  evaluate('finishJob(0)');
  await load;
  evaluate('finishJob(1)');
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
  assert.equal(e.autoThreshold.checked, false);
  assert.equal(Number(e.threshold.value), 0.42);
  assert.deepEqual([e.threshold.min, e.threshold.max], bounds);
});

test('slow continuous redraws retain a truthful nonzero FPS', () => {
  const { evaluate } = explorer();
  evaluate('resetFps();[100,400,700,1000].forEach(recordDrawFrame)');
  assert.ok(Math.abs(evaluate('displayFps') - 10 / 3) < 1e-12);
  evaluate('resetFps();recordDrawFrame(0);recordDrawFrame(1500)');
  assert.ok(Math.abs(evaluate('displayFps') - 2 / 3) < 1e-12);
});

test('new rendering controls compose with an in-flight profile load', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  deferSamples(evaluate);
  e.scenePreset.value = 'terrain';
  const load = e.scenePreset.fire('change');
  e.heatBoost.value = '.75';
  e.heatBoost.fire('input');
  e.arrowDensity.value = '5';
  e.arrowDensity.fire('input');
  e.coloredLevels.checked = false;
  e.coloredLevels.fire('input');
  for (let i = 0; i < evaluate('jobs.length'); i++) {
    evaluate(`finishJob(${i})`);
    for (let j = 0; j < 8; j++) {
      await Promise.resolve();
    }
  }
  await load;
  assert.equal(Number(e.heatBoost.value), 0.75);
  assert.equal(e.arrowDensity.value, '5');
  assert.equal(e.coloredLevels.checked, false);
});

test('setting a threshold never mutates or repeatedly expands its frozen bounds', () => {
  const { evaluate } = explorer();
  evaluate('thresholdBounds.painted={min:-.11,max:1.11}');
  for (let i = 0; i < 100; i++) {
    evaluate('setThreshold(.42)');
  }
  assert.equal(evaluate('thresholdBounds.painted.min'), -0.11);
  assert.equal(evaluate('thresholdBounds.painted.max'), 1.11);
});

test('threshold and Auto bounds retain full precision without slider quantization', () => {
  const { elements: e, evaluate } = explorer();
  const low = -0.012345678901234567,
    high = 1.2345678901234567,
    value = 0.12345678901234567;
  evaluate(`thresholdBounds.painted={min:${low},max:${high}};setThreshold(${value})`);
  assert.equal(e.threshold.step, 'any');
  assert.equal(Number(e.threshold.min), low);
  assert.equal(Number(e.threshold.max), high);
  assert.equal(Number(e.threshold.value), value);
  evaluate(
    "experiment='living';autoLevels.living=true;rangeModes.living='auto';autoState=null;field=[[0,.123456789],[.876543219,1.234567891]];refreshAutoThreshold()",
  );
  assert.equal(Number(e.threshold.min), evaluate('autoState.bounds.min'));
  assert.equal(Number(e.threshold.max), evaluate('autoState.bounds.max'));
  assert.equal(Number(e.threshold.value), evaluate('autoState.level'));
  assert.equal(evaluate('autoConfig.averagingSeconds'), 1);
});

test('sample values do not change the plot transform and edge labels may be clipped', () => {
  const { elements: e, evaluate, calls } = explorer();
  const x = evaluate("view(0,'x')");
  e.values.checked = true;
  const before = calls.length;
  e.values.fire('input');
  assert.equal(evaluate("view(0,'x')"), x);
  const labels = calls.slice(before).filter((c) => c.id === 'canvas' && c.method === 'fillText');
  assert.ok(labels.some((c) => c.args[1] < 0));
});

test('positive and negative values use a common grid sampling density', () => {
  const { elements: e, evaluate, calls } = explorer();
  e.values.checked = true;
  e.resolution.value = '64';
  e.resolution.fire('change');
  e.zoom.value = '1.1';
  e.zoom.fire('input');
  const counts = [];
  for (const value of [1, -1]) {
    const before = calls.length;
    evaluate(`field=Array.from({length:n},()=>Array(n).fill(${value}));updateRange();render()`);
    counts.push(calls.slice(before).filter((c) => c.id === 'canvas' && c.method === 'fillText').length);
  }
  assert.equal(counts[0], counts[1]);
});

test('Looks preserve field state and can be retained across scene changes', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.scenePreset.value = 'dipole';
  await e.scenePreset.fire('change');
  const before = evaluate('JSON.stringify([sources,simulationTime,appliedCombination,threshold.value])');
  e.lookPreset.value = 'source-colors';
  await e.lookPreset.fire('change');
  assert.equal(evaluate('committedLiving.view'), 'mix');
  assert.equal(
    evaluate('JSON.stringify([sources,simulationTime,appliedCombination,threshold.value])'),
    before,
  );
  assert.equal(e.contour.checked, false);
  e.keepLook.checked = true;
  e.scenePreset.value = 'quadrupole';
  await e.scenePreset.fire('change');
  assert.equal(evaluate('committedLiving.view'), 'mix');
  assert.equal(e.lookPreset.value, 'source-colors');
  assert.equal(Number(e.threshold.value), 0);
  e.keepLook.checked = false;
  e.scenePreset.value = 'quadrupole';
  await e.scenePreset.fire('change');
  assert.equal(evaluate('committedLiving.view'), 'heatmap');
  assert.equal(e.lookPreset.value, 'recommended');
});

test('palette defaults and fixed color bounds stay independent of threshold and live edits', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.scenePreset.value = 'dipole';
  await e.scenePreset.fire('change');
  e.paletteDefaults.fire('click');
  assert.equal(e.colorRangeMode.value, 'fixed');
  assert.equal(e.colorMin.value, '-1');
  assert.equal(e.colorMax.value, '1');
  e.strength.value = '2';
  await e.strength.fire('input');
  e.threshold.value = '.2';
  e.threshold.fire('input');
  assert.equal(e.colorMin.value, '-1');
  assert.equal(e.colorMax.value, '1');
  e.keepLook.checked = true;
  e.scenePreset.value = 'ring';
  await e.scenePreset.fire('change');
  assert.equal(e.colorRangeMode.value, 'fixed');
  assert.equal(e.colorMin.value, '-1');
  assert.equal(e.colorMax.value, '1');
});

test('Look requests and later layer edits commit together during sampling', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  deferSamples(evaluate);
  e.lookPreset.value = 'topographic';
  const look = e.lookPreset.fire('change');
  e.grid.checked = true;
  e.grid.fire('input');
  evaluate('finishJob(0)');
  await look;
  evaluate('finishJob(1)');
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
  assert.equal(e.grid.checked, true);
  assert.equal(evaluate('committedLiving.view'), 'heatmap');
  assert.equal(e.lookPreset.value, 'custom');
});

test('function families apply variants and retain independent source parameters', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  const radius = evaluate('sources[0].radius');
  e.functionFamily.value = 'noise';
  await e.functionFamily.fire('change');
  assert.equal(evaluate('sources[0].shape'), 'noise');
  assert.equal(evaluate('sources[0].radius'), radius);
  assert.equal(e.functionFamily.value, 'noise');
  e.formulaPreset.value = 'fractal';
  await e.formulaPreset.fire('change');
  assert.equal(evaluate('sources[0].shape'), 'fractal');
});

test('rendering keeps the exact threshold when the browser serializes the slider with fewer digits', () => {
  const { elements: e, evaluate } = explorer();
  let serialized = e.threshold.value;
  Object.defineProperty(e.threshold, 'value', {
    get: () => serialized,
    set: (value) => {
      serialized = String(Number(Number(value).toPrecision(15)));
    },
  });
  const exact = 0.12345678901234567;
  evaluate(`thresholdBounds.painted={min:-1,max:1};setThreshold(${exact})`);
  assert.notEqual(Number(e.threshold.value), exact);
  assert.equal(evaluate('thresholdLevel()'), exact);
  evaluate('getContours()');
  assert.equal(evaluate('contourThreshold'), exact);
  e.threshold.value = '.25';
  e.threshold.fire('input');
  assert.equal(evaluate('thresholdLevel()'), 0.25);
});

test('comparison requests both optional buffers and renders the same field in two surfaces', async () => {
  const { elements: e, evaluate, calls } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.scenePreset.value = 'waves';
  await e.scenePreset.fire('change');
  e.comparisonView.value = 'mix';
  e.compare.checked = true;
  await e.compare.fire('change');
  assert.equal(evaluate('committedLiving.comparison'), 'mix');
  assert.equal(evaluate('mixedPixels instanceof Uint8ClampedArray'), true);
  assert.ok(evaluate('phaseSamples!==null'));
  assert.ok(calls.some((c) => c.id === 'comparisonCanvas' && c.method === 'drawImage'));
  assert.equal(e.comparisonWrap.hidden, false);
  e.compare.checked = false;
  await e.compare.fire('change');
  assert.equal(evaluate('committedLiving.comparison'), null);
  assert.equal(e.comparisonWrap.hidden, true);
  assert.equal(evaluate('mixedPixels'), null);
});

test('comparison is committed atomically and retained through scene and Look changes', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  deferSamples(evaluate);
  e.compare.checked = true;
  const enable = e.compare.fire('change');
  assert.equal(e.comparisonWrap.hidden, true);
  assert.equal(evaluate('committedLiving.comparison'), null);
  evaluate('finishJob(0)');
  await enable;
  assert.equal(e.comparisonWrap.hidden, false);
  assert.equal(evaluate('committedLiving.comparison'), 'heatmap');
  evaluate('sampler.sampleTree=async(root,n,t,preview)=>sampleComposition(fixtureHydrate(root),n,t,preview)');
  e.scenePreset.value = 'dipole';
  await e.scenePreset.fire('change');
  e.lookPreset.value = 'source-colors';
  await e.lookPreset.fire('change');
  assert.equal(evaluate('committedLiving.comparison'), 'heatmap');
});

test('the comparison surface shares editing and wheel camera transforms', () => {
  const { elements: e, evaluate } = explorer();
  e.compare.checked = true;
  e.compare.fire('change');
  e.comparisonCanvas.getBoundingClientRect = () => ({ left: 800, top: 0, width: 700, height: 700 });
  e.draw.fire('click');
  e.comparisonCanvas.fire('pointerdown', { clientX: 1150, clientY: 350 });
  e.comparisonCanvas.fire('pointerup', { clientX: 1150, clientY: 350 });
  assert.equal(evaluate('field[7][7]'), 1);
  e.comparisonCanvas.fire('wheel', { clientX: 1150, clientY: 350, deltaY: -100 });
  assert.ok(evaluate('camera.zoom') > 1);
  assert.equal(evaluate('camera.x'), 0.5);
  assert.equal(evaluate('camera.y'), 0.5);
});

test('groups are persistent tree nodes while source selection remains temporary', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  const poses = evaluate('JSON.stringify(sources.map(s=>[s.id,s.x,s.y,s.radius]))');
  evaluate('changeSelection([sources[0].id,sources[1].id])');
  await e.groupSelection.fire('click');
  assert.equal(evaluate('editorSelection()[0].kind'), 'group');
  assert.equal(evaluate('JSON.stringify(sources.map(s=>[s.id,s.x,s.y,s.radius]))'), poses);
  const id = evaluate('editorSelection()[0].id');
  e.strength.value = '2';
  await e.strength.fire('input');
  assert.equal(evaluate(`findCompositionNode(committedLiving.root,'${id}').strength`), 2);
  assert.equal(evaluate('sources[0].strength'), 1);
  e.allSources.checked = true;
  e.allSources.fire('change');
  e.formulaPreset.value = 'heart';
  await e.formulaPreset.fire('change');
  assert.equal(evaluate("compositionSources(committedLiving.root).every(s=>s.shape==='heart')"), true);
  assert.equal(evaluate(`findCompositionNode(committedLiving.root,'${id}').strength`), 2);
  evaluate(`changeSelection(['${id}'])`);
  await e.ungroupSelection.fire('click');
  assert.equal(evaluate(`findCompositionNode(committedLiving.root,'${id}')`), null);
  assert.equal(evaluate('sources.length'), 3);
});

test('unchecking a child expands an ancestor selection into the remaining antichain', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.scenePreset.value = 'nucleus';
  await e.scenePreset.fire('change');
  evaluate("changeSelection(['atom'])");
  assert.equal(evaluate("selectionCovers('source-1')"), true);
  evaluate("toggleNodeSelection('source-1',false)");
  assert.equal(evaluate("selectionCovers('source-1')"), false);
  assert.equal(evaluate("selectionCovers('source-2')"), true);
  assert.equal(evaluate("selectionCovers('electrons')"), true);
  assert.equal(evaluate("[...selectedNodes].some(id=>id==='atom'||id==='core')"), false);
});

test('motion editor separates a group movement from its member defaults and leaf overrides', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.scenePreset.value = 'nucleus';
  await e.scenePreset.fire('change');
  evaluate("changeSelection(['atom'])");
  e.motionScope.value = 'own';
  e.motionScope.fire('change');
  e.motion.value = 'vortex';
  await e.motion.fire('change');
  assert.equal(evaluate("findCompositionNode(committedLiving.root,'atom').motion.mode"), 'vortex');
  assert.equal(evaluate('committedLiving.root.memberMotion.mode'), 'wander');
  evaluate("changeSelection(['core'])");
  e.motionScope.value = 'members';
  e.motionScope.fire('change');
  e.motion.value = 'collapse';
  await e.motion.fire('change');
  assert.equal(evaluate("findCompositionNode(committedLiving.root,'core').memberMotion.mode"), 'collapse');
  evaluate("changeSelection(['source-1'])");
  e.motionScope.value = 'own';
  e.motionScope.fire('change');
  e.motion.value = 'still';
  await e.motion.fire('change');
  assert.equal(evaluate("findCompositionNode(committedLiving.root,'source-1').motion.mode"), 'still');
  e.parentGroup.value = 'electrons';
  await e.parentGroup.fire('change');
  assert.equal(evaluate("findCompositionNode(committedLiving.root,'source-1').motion.mode"), 'still');
});

test('canvas handles edit size, strength and rotation live without quantizing values', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  const point = (property) =>
    JSON.parse(
      evaluate(
        `JSON.stringify((()=>{const p=objectHandles().handles.find(h=>h.property==='${property}').point;return {clientX:view(p.x,'x')*700,clientY:view(p.y,'y')*700};})())`,
      ),
    );
  e.draw.fire('click');
  let start = point('radius');
  e.canvas.fire('pointerdown', start);
  e.canvas.fire('pointermove', { clientX: start.clientX + 23, clientY: start.clientY });
  await evaluate('dragPump');
  assert.ok(evaluate('sources[0].radius') > 0.15);
  e.canvas.fire('pointerup', { clientX: start.clientX + 23, clientY: start.clientY });
  await evaluate('dragPump');
  const size = evaluate('sources[0].radius');
  start = point('strength');
  e.canvas.fire('pointerdown', start);
  e.canvas.fire('pointermove', { clientX: start.clientX, clientY: start.clientY - 30 });
  e.canvas.fire('pointerup', { clientX: start.clientX, clientY: start.clientY - 30 });
  await evaluate('dragPump');
  assert.ok(Math.abs(evaluate('sources[0].strength') - 1.5) < 1e-12);
  assert.equal(evaluate('sources[0].radius'), size);
  start = point('rotation');
  const center = JSON.parse(
      evaluate("JSON.stringify({clientX:view(sources[0].x,'x')*700,clientY:view(sources[0].y,'y')*700})"),
    ),
    distance = center.clientY - start.clientY;
  e.canvas.fire('pointerdown', start);
  e.canvas.fire('pointermove', { clientX: center.clientX + distance, clientY: center.clientY });
  e.canvas.fire('pointerup', { clientX: center.clientX + distance, clientY: center.clientY });
  await evaluate('dragPump');
  assert.ok(Math.abs(evaluate('sources[0].rotation') - Math.PI / 2) < 1e-12);
  assert.equal(evaluate('sources[0].radius'), size);
});

test('selected group center drag carries children without changing local geometry', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  evaluate('changeSelection([sources[0].id,sources[1].id])');
  await e.groupSelection.fire('click');
  const before = evaluate('JSON.stringify(editorSelection()[0].children.map(n=>[n.x,n.y,n.radius]))'),
    world = evaluate('sources[0].x');
  const start = JSON.parse(
    evaluate(
      "JSON.stringify({clientX:view(objectHandles().center.x,'x')*700,clientY:view(objectHandles().center.y,'y')*700})",
    ),
  );
  e.draw.fire('click');
  e.canvas.fire('pointerdown', start);
  e.canvas.fire('pointermove', { clientX: start.clientX + 20, clientY: start.clientY });
  e.canvas.fire('pointerup', { clientX: start.clientX + 20, clientY: start.clientY });
  await evaluate('dragPump');
  assert.equal(evaluate('JSON.stringify(editorSelection()[0].children.map(n=>[n.x,n.y,n.radius]))'), before);
  assert.ok(Math.abs(evaluate('sources[0].x') - world - 20 / 684) < 1e-12);
});

async function asymmetricGroupEditor() {
  const app = explorer(),
    e = app.elements;
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  await app.evaluate(`computeLiving({root:groupNode('root',[groupNode('outer',[groupNode('g',[
  sourceNode({...sources[0],id:'a',x:.2,y:.3,radius:.04,vx:0,vy:0}),
  sourceNode({...sources[1],id:'b',x:.6,y:.7,radius:.08,vx:0,vy:0})
 ],{x:.35,y:.6,size:.8,rotation:.4})],{x:.55,y:.45,size:.7,rotation:-.2})])})`);
  app.evaluate("changeSelection(['g'])");
  e.draw.fire('click');
  return app;
}

test('editing group bounds use descendant sizes and compact handles at every zoom without changing its frame', async () => {
  const { evaluate } = await asymmetricGroupEditor();
  const before = evaluate('JSON.stringify(committedLiving.root)');
  const expected = JSON.parse(
    evaluate(
      "JSON.stringify(compositionTransformPoint(worldEntries(committedLiving.root).find(e=>e.node.id==='g').frame,.42,.52))",
    ),
  );
  const center = JSON.parse(evaluate('JSON.stringify(objectHandles().center)'));
  assert.ok(Math.hypot(center.x - expected.x, center.y - expected.y) < 1e-12);
  assert.equal(evaluate('JSON.stringify(committedLiving.root)'), before);
  for (const zoom of [0.5, 1, 4]) {
    evaluate(`setZoom(${zoom});syncViewport()`);
    assert.equal(
      evaluate(
        "objectHandles().handles.filter(h=>h.property!=='move').every(h=>Math.hypot(h.point.x-objectHandles().center.x,h.point.y-objectHandles().center.y)*viewport.width*viewport.span*camera.zoom<=90)",
      ),
      true,
    );
    assert.equal(
      evaluate('objectHandles().handles.every(h=>pickObjectHandle(h.point,10)?.property===h.property)'),
      true,
    );
  }
});

test('group size and rotation gestures keep the visible selection center fixed inside a rotated parent', async () => {
  const { elements: e, evaluate } = await asymmetricGroupEditor();
  const center = JSON.parse(evaluate('JSON.stringify(objectHandles().center)'));
  const locals = evaluate(
    "JSON.stringify(findCompositionNode(committedLiving.root,'g').children.map(n=>[n.x,n.y,n.radius]))",
  );
  const drag = async (property, scale, angle) => {
    const { start, end } = JSON.parse(
      evaluate(
        `JSON.stringify((()=>{const h=objectHandles().handles.find(h=>h.property==='${property}').point,c=objectHandles().center,dx=h.x-c.x,dy=h.y-c.y,a=${angle};return {start:{clientX:view(h.x,'x')*700,clientY:view(h.y,'y')*700},end:{clientX:view(c.x+${scale}*(Math.cos(a)*dx-Math.sin(a)*dy),'x')*700,clientY:view(c.y+${scale}*(Math.sin(a)*dx+Math.cos(a)*dy),'y')*700}}})())`,
      ),
    );
    e.canvas.fire('pointerdown', start);
    e.canvas.fire('pointermove', end);
    e.canvas.fire('pointerup', end);
    await evaluate('dragPump');
    const after = JSON.parse(evaluate('JSON.stringify(objectHandles().center)'));
    assert.ok(Math.hypot(after.x - center.x, after.y - center.y) < 1e-12);
  };
  await drag('radius', 1.2, 0);
  assert.ok(Math.abs(evaluate("findCompositionNode(committedLiving.root,'g').size") - 0.96) < 1e-12);
  await drag('rotation', 1, Math.PI / 3);
  assert.ok(
    Math.abs(evaluate("findCompositionNode(committedLiving.root,'g').rotation") - (0.4 + Math.PI / 3)) <
      1e-12,
  );
  assert.equal(
    evaluate(
      "JSON.stringify(findCompositionNode(committedLiving.root,'g').children.map(n=>[n.x,n.y,n.radius]))",
    ),
    locals,
  );
});

test('multiple selected sources have one move grip and editing hover feedback clears outside Edit', async () => {
  const { elements: e, evaluate } = await asymmetricGroupEditor();
  evaluate("changeSelection(['a','b'])");
  assert.equal(evaluate("objectHandles().handles.map(h=>h.property).join(',')"), 'move');
  const point = JSON.parse(
    evaluate(
      "JSON.stringify((()=>{const p=objectHandles().center;return {clientX:view(p.x,'x')*700,clientY:view(p.y,'y')*700};})())",
    ),
  );
  e.canvas.fire('pointermove', point);
  assert.equal(e.canvas.style.cursor, 'grab');
  e.pan.fire('click');
  assert.equal(evaluate('hoveredObjectHandle'), null);
  assert.equal(e.canvas.style.cursor, 'grab');
});

test('Alt-drag adjusts a source strength finely without rounding or changing its geometry', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  e.draw.fire('click');
  const radius = evaluate('sources[0].radius'),
    start = JSON.parse(
      evaluate(
        "JSON.stringify((()=>{const p=objectHandles().handles.find(h=>h.property==='strength').point;return {clientX:view(p.x,'x')*700,clientY:view(p.y,'y')*700};})())",
      ),
    );
  e.canvas.fire('pointerdown', { ...start, altKey: true });
  const end = { clientX: start.clientX, clientY: start.clientY - 17 };
  e.canvas.fire('pointermove', end);
  e.canvas.fire('pointerup', end);
  await evaluate('dragPump');
  assert.ok(Math.abs(evaluate('sources[0].strength') - (1 + 17 / 600)) < 1e-12);
  assert.equal(evaluate('sources[0].radius'), radius);
});

test('centered group transforms respect an orbit touching its motion bounds and playback continues', async () => {
  const { elements: e, evaluate } = await asymmetricGroupEditor();
  await evaluate(
    "computeLiving({root:updateCompositionNode(desiredLiving.root,'g',node=>({...node,x:.9,y:.6,motion:{mode:'orbit'},orbit:{cx:.9,cy:.5,rx:.1,ry:.1,angle:0,phase:Math.PI/2,speed:.5}}))})",
  );
  const orbit = JSON.parse(evaluate("JSON.stringify(findCompositionNode(committedLiving.root,'g').orbit)"));
  const { start, end } = JSON.parse(
    evaluate(
      "JSON.stringify((()=>{const c=objectHandles().center,p=objectHandles().handles.find(h=>h.property==='radius').point;return {start:{clientX:view(p.x,'x')*700,clientY:view(p.y,'y')*700},end:{clientX:view(c.x+(p.x-c.x)*1.5,'x')*700,clientY:view(c.y+(p.y-c.y)*1.5,'y')*700}}})())",
    ),
  );
  e.canvas.fire('pointerdown', start);
  e.canvas.fire('pointermove', end);
  e.canvas.fire('pointerup', end);
  await evaluate('dragPump');
  assert.ok(Math.abs(evaluate("findCompositionNode(committedLiving.root,'g').size") - 1.2) < 1e-12);
  const after = JSON.parse(evaluate("JSON.stringify(findCompositionNode(committedLiving.root,'g').orbit)"));
  assert.equal(await evaluate('advance(1)'), true);
  assert.equal(e.sceneError.hidden, true);
  for (const key of ['cx', 'cy', 'rx', 'ry', 'angle', 'phase', 'speed']) {
    assert.ok(Math.abs(after[key] - orbit[key]) < 1e-12);
  }
});

test('dragging a member of a scaled group stays inside its moving motion domain', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  e.allSources.checked = true;
  e.allSources.fire('change');
  await e.groupSelection.fire('click');
  e.radius.value = '.5';
  await e.radius.fire('input');
  evaluate('changeSelection([sources[0].id])');
  e.draw.fire('click');
  const start = JSON.parse(
    evaluate("JSON.stringify({clientX:view(sources[0].x,'x')*700,clientY:view(sources[0].y,'y')*700})"),
  );
  e.canvas.fire('pointerdown', start);
  e.canvas.fire('pointermove', { clientX: 40, clientY: start.clientY });
  e.canvas.fire('pointerup', { clientX: 40, clientY: start.clientY });
  await evaluate('dragPump');
  assert.equal(await evaluate('advance(1)'), true);
  assert.equal(e.sceneError.hidden, true);
});

test('a living scene recommendation cannot activate unsupported phase shading in Painted mode', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.scenePreset.value = 'waves';
  await e.scenePreset.fire('change');
  e.experiment.value = 'painted';
  await e.experiment.fire('change');
  const before = evaluate('JSON.stringify(readLookUI())');
  await evaluate("applyLook('recommended')");
  assert.equal(evaluate('JSON.stringify(readLookUI())'), before);
  assert.equal(e.phase.checked, false);
});

test('Auto analyzes once per committed field frame and retains wall-clock averaging controls', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.autoThreshold.checked = true;
  await e.autoThreshold.fire('change');
  evaluate(
    'globalThis.autoAnalyses=0;globalThis.originalAnalysis=analyzeThresholdField;analyzeThresholdField=values=>{autoAnalyses++;return originalAnalysis(values);};',
  );
  evaluate(
    'for(let i=0;i<5;i++){field=field.map(row=>row.map(v=>v*1.00001));updateRange();refreshAutoThreshold();refreshAutoThreshold();}',
  );
  assert.equal(evaluate('autoAnalyses'), 5);
  assert.equal(e.autoRate, undefined);
  e.autoAverage.value = '2';
  e.autoAverage.fire('input');
  assert.equal(evaluate('autoConfig.averagingSeconds'), 2);
  assert.equal(evaluate('autoConfig.updatesPerSecond'), undefined);
});

test('Pan is the default exclusive canvas mode and cannot paint or move sources', async () => {
  const { elements: e, evaluate } = explorer();
  const active = (id) => e[id].getAttribute('aria-pressed');
  assert.equal(evaluate('mode'), 'pan');
  assert.equal(active('pan'), 'true');
  assert.equal(active('draw'), 'false');
  assert.equal(active('inspect'), 'false');
  const paint = evaluate('JSON.stringify(field)');
  e.zoom.value = '4';
  e.zoom.fire('input');
  e.canvas.fire('pointerdown', { clientX: 350, clientY: 350 });
  e.canvas.fire('pointermove', { clientX: 390, clientY: 350 });
  e.canvas.fire('pointerup', { clientX: 390, clientY: 350 });
  assert.equal(evaluate('JSON.stringify(field)'), paint);
  assert.ok(evaluate('camera.x') < 0.5);
  e.pan.fire('click');
  assert.equal(evaluate('mode'), 'pan');
  e.draw.fire('click');
  assert.equal(active('pan'), 'false');
  assert.equal(active('draw'), 'true');
  e.inspect.fire('click');
  assert.equal(active('inspect'), 'true');
  assert.equal(active('draw'), 'false');
  e.pan.fire('click');
  assert.equal(active('inspect'), 'false');
  assert.equal(active('pan'), 'true');
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  const root = evaluate('JSON.stringify(committedLiving.root)'),
    selection = evaluate('JSON.stringify([...selectedNodes])');
  const point = JSON.parse(
    evaluate('JSON.stringify({clientX:view(sources[0].x,"x")*700,clientY:view(sources[0].y,"y")*700})'),
  );
  e.canvas.fire('pointerdown', point);
  e.canvas.fire('pointermove', { clientX: point.clientX + 20, clientY: point.clientY });
  e.canvas.fire('pointerup', { clientX: point.clientX + 20, clientY: point.clientY });
  assert.equal(evaluate('JSON.stringify(committedLiving.root)'), root);
  assert.equal(evaluate('JSON.stringify([...selectedNodes])'), selection);
});

test('exclusive canvas modes show transform handles only in Edit and reset scenes to Pan', async () => {
  const { elements: e, evaluate, calls } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  const handleLabels = (from) =>
    calls
      .slice(from)
      .filter(
        (call) =>
          call.id === 'canvas' &&
          call.method === 'fillText' &&
          ['Size', 'Rotate', 'Strength'].includes(call.args[0]),
      );
  assert.equal(handleLabels(0).length, 0);
  let before = calls.length;
  e.draw.fire('click');
  assert.ok(handleLabels(before).length >= 3);
  before = calls.length;
  e.pan.fire('click');
  assert.equal(handleLabels(before).length, 0);
  before = calls.length;
  e.inspect.fire('click');
  assert.equal(handleLabels(before).length, 0);
  e.scenePreset.value = 'ring';
  await e.scenePreset.fire('change');
  assert.equal(evaluate('mode'), 'pan');
  e.draw.fire('click');
  await e.restart.fire('click');
  assert.equal(evaluate('mode'), 'pan');
  e.scenePreset.value = 'contour-lab';
  await e.scenePreset.fire('change');
  assert.equal(evaluate('mode'), 'inspect');
  e.experiment.value = 'painted';
  await e.experiment.fire('change');
  e.draw.fire('click');
  e.reset.fire('click');
  assert.equal(evaluate('mode'), 'pan');
});

test('mode choices made while a scene is pending survive its recommendation', async () => {
  for (const mode of ['pan', 'draw', 'inspect']) {
    const { elements: e, evaluate } = explorer();
    e.experiment.value = 'living';
    await e.experiment.fire('change');
    e.draw.fire('click');
    deferSamples(evaluate);
    e.scenePreset.value = 'contour-lab';
    const pending = e.scenePreset.fire('change');
    e[mode].fire('click');
    evaluate('finishJob(0)');
    await pending;
    assert.equal(evaluate('mode'), mode);
    for (const id of ['pan', 'draw', 'inspect']) {
      assert.equal(e[id].getAttribute('aria-pressed'), String(id === mode));
    }
  }
});

test('switching Edit to Pan invalidates a pending influence pick without changing sources', async () => {
  const { elements: e, evaluate } = explorer();
  e.experiment.value = 'living';
  await e.experiment.fire('change');
  e.play.fire('click');
  e.draw.fire('click');
  e.markers.checked = false;
  evaluate('picker.pickTree=()=>new Promise(resolve=>{globalThis.resolvePick=resolve;})');
  const before = evaluate('JSON.stringify(committedLiving.root)'),
    selection = evaluate('JSON.stringify([...selectedNodes])');
  const point = { clientX: 8 + 684 * 0.76, clientY: 8 + 684 * 0.4 };
  e.canvas.fire('pointerdown', point);
  e.canvas.fire('pointerup', point);
  e.pan.fire('click');
  evaluate('resolvePick(sources[1].id)');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(evaluate('mode'), 'pan');
  assert.equal(evaluate('activePointer'), null);
  assert.equal(evaluate('JSON.stringify(committedLiving.root)'), before);
  assert.equal(evaluate('JSON.stringify([...selectedNodes])'), selection);
  assert.equal(e.pan.getAttribute('aria-pressed'), 'true');
  assert.equal(e.draw.getAttribute('aria-pressed'), 'false');
  assert.equal(e.inspect.getAttribute('aria-pressed'), 'false');
});
