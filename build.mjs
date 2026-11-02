import { readFile, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';

const template = await readFile(new URL('./source/index.html', import.meta.url), 'utf8');
const model = await readFile(new URL('./source/field.ts', import.meta.url), 'utf8');
const worker = stripTypeScriptTypes(model + '\n' + await readFile(new URL('./source/ranges.ts', import.meta.url), 'utf8') + '\n' + await readFile(new URL('./source/colors.ts', import.meta.url), 'utf8') + '\n' + await readFile(new URL('./source/field-worker.ts', import.meta.url), 'utf8'), { mode: 'strip' });
const source = model + '\nconst fieldWorkerCode = ' + JSON.stringify(worker) + ';\n' +
  (await Promise.all(['sampler.ts', 'palettes.ts', 'visuals.ts', 'ranges.ts', 'auto-threshold.ts', 'colors.ts', 'scenes.ts', 'main.ts'].map(path => readFile(new URL('./source/'+path, import.meta.url), 'utf8')))).join('\n');
const script = stripTypeScriptTypes(source, { mode: 'strip' });
await writeFile(new URL('./marching-squares.html', import.meta.url), template.replace('/*__APP__*/', () => script.replaceAll('</script', '<\\/script')));
