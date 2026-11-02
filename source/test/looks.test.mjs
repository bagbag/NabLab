import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const source=['field.ts','composition.ts','colors.ts','scenes.ts','looks.ts'].map(path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')).join('\n');
const {createScene,createLook,lookPresets,lookAvailable,paletteDefaultBounds}=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source)+'\nexport {createScene,createLook,lookPresets,lookAvailable,paletteDefaultBounds};').toString('base64'));
test('looks configure appearance without changing scene sources or threshold policy',()=>{
 const scene=createScene('dipole'),before=JSON.stringify(scene);
 for(const recipe of lookPresets){const look=createLook(recipe.id,scene);assert.ok(!('sources' in look));assert.ok(!('threshold' in look));assert.ok(!('motion' in look));assert.equal(JSON.stringify(scene),before);look.overlays.grid=true;assert.equal(scene.overlays.grid,false);}
 assert.equal(createLook('color-field',scene).palette,'berlin');assert.equal(createLook('color-field',scene).overlays.contour,false);
});
test('recommended appearance and optional fixed bounds are independent copies',()=>{
 const scene=createScene('ring');scene.colorRange='fixed';scene.fixedColorBounds={min:-1,max:1};const look=createLook('recommended',scene);look.fixedColorBounds.min=-2;assert.equal(scene.fixedColorBounds.min,-1);assert.equal(look.cyclicIntensity,'magnitude');
});
test('cyclic looks distinguish phase/direction from magnitude encodings',()=>{
 const wave=createScene('waves');assert.equal(createLook('wave-phase',wave).cyclicIntensity,'validity');assert.equal(createLook('phase-amplitude',wave).cyclicIntensity,'magnitude');assert.equal(createLook('slope-magnitude',wave).shading,'direction');
 assert.equal(lookAvailable('wave-phase',wave.sources,true),true);assert.equal(lookAvailable('phase-amplitude',createScene('droplets').sources,true),false);assert.equal(lookAvailable('source-colors',wave.sources,false),false);
 assert.deepEqual(paletteDefaultBounds('berlin'),{min:-1,max:1});assert.deepEqual(paletteDefaultBounds('viridis'),{min:0,max:1});assert.throws(()=>createLook('missing',wave),/Unknown look/);
});

test('scene recommendations are scoped to living scenes',()=>{assert.equal(lookAvailable('recommended',[],false),false);assert.equal(lookAvailable('recommended',[],true),true);});
