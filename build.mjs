import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';

const template = await readFile(new URL('./source/index.html', import.meta.url), 'utf8');
const model = await readFile(new URL('./source/field.ts', import.meta.url), 'utf8');
const composition=await readFile(new URL('./source/composition.ts',import.meta.url),'utf8');
const worker = stripTypeScriptTypes(model + '\n' + composition + '\n' + await readFile(new URL('./source/ranges.ts', import.meta.url), 'utf8') + '\n' + await readFile(new URL('./source/colors.ts', import.meta.url), 'utf8') + '\n' + await readFile(new URL('./source/field-worker.ts', import.meta.url), 'utf8'), { mode: 'strip' });
const source = model + '\n' + composition + '\nconst fieldWorkerCode = ' + JSON.stringify(worker) + ';\n' +
  (await Promise.all(['sampler.ts', 'palettes.ts', 'visuals.ts', 'ranges.ts', 'auto-threshold.ts', 'colors.ts', 'scenes.ts', 'looks.ts', 'main.ts'].map(path => readFile(new URL('./source/'+path, import.meta.url), 'utf8')))).join('\n');
const script = stripTypeScriptTypes(source, { mode: 'strip' });
const html=template.replace('/*__APP__*/', () => script.replaceAll('</script', '<\\/script'));
await writeFile(new URL(process.argv[2]??'./marching-squares.html',import.meta.url),html);
if(!process.argv[2]){await mkdir(new URL('./dist/',import.meta.url),{recursive:true});await writeFile(new URL('./dist/index.html',import.meta.url),html);}
