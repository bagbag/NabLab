import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const code = ['field.ts','ranges.ts'].map(file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')).join('\n');
const model = await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(code)+'\nexport {sourceFormulas,createSources,compileJavaScript,sampleLivingField,deriveFieldBounds,estimateFieldBounds,analyzeThresholdField,thresholdStep};').toString('base64'));
const {sourceFormulas,createSources,compileJavaScript,sampleLivingField,deriveFieldBounds,estimateFieldBounds,analyzeThresholdField,thresholdStep}=model;
const methods=['sum','mean','min','max','product','rss'];
const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-12,`${a} ≈ ${b}`);
const source=(overrides={})=>({...createSources()[0],...overrides});

test('native normalized bounds are readonly metadata and derive three Gaussians regardless of layout',()=>{
  for(const preset of sourceFormulas){assert.deepEqual(preset.outputBounds,{min:0,max:1});assert.ok(Object.isFrozen(preset.outputBounds));}
  const sources=createSources();
  assert.deepEqual(deriveFieldBounds(sources,'sum'),{min:0,max:3});
  sources.forEach((s,i)=>{s.x=i*.1;s.y=1-i*.2;s.radius=.001+i;});
  assert.deepEqual(deriveFieldBounds(sources,'sum'),{min:0,max:3});
  assert.deepEqual(deriveFieldBounds(sources.map(({shape,strength})=>({shape,strength})),'sum'),{min:0,max:3});
});

test('derived intervals support all methods, signed strengths, zero and empty inputs',()=>{
  const sources=[2,-3,4].map(strength=>({shape:'blob',strength}));
  for(const [method,expected] of Object.entries({sum:[-3,6],mean:[-1,2],min:[-3,0],max:[0,4],product:[-24,0],rss:[0,Math.sqrt(29)]})){
    const bound=deriveFieldBounds(sources,method);near(bound.min,expected[0]);near(bound.max,expected[1]);
  }
  assert.deepEqual(deriveFieldBounds([-2,-3].map(strength=>({shape:'blob',strength})),'product'),{min:0,max:6});
  assert.deepEqual(deriveFieldBounds([-2,-3].map(strength=>({shape:'blob',strength})),'max'),{min:-2,max:0});
  for(const method of methods){assert.deepEqual(deriveFieldBounds([],method),{min:0,max:0});assert.deepEqual(deriveFieldBounds([{shape:'blob',strength:0}],method),{min:0,max:0});}
});

test('native derived intervals contain empirical samples for every preset and reducer',()=>{
  for(const preset of sourceFormulas)for(const method of methods){
    const sources=[-.7,1.2,-.2].map((strength,i)=>source({shape:preset.id,evaluate:preset.evaluate,strength,x:.2+i*.2,y:.3+i*.1,radius:.2+i*.03}));
    const bounds=deriveFieldBounds(sources,method);
    for(const t of [0,2.3])for(const row of sampleLivingField(sources,13,method,t))for(const value of row){assert.ok(value>=bounds.min-1e-12&&value<=bounds.max+1e-12,`${preset.id}/${method}: ${value}`);}
  }
});

test('custom bounds are unknown, malformed strengths/methods/presets fail without evaluation',()=>{
  assert.equal(deriveFieldBounds([{shape:'custom',strength:1}],'sum'),null);
  assert.equal(deriveFieldBounds([{shape:'custom',strength:0}],'product'),null);
  assert.throws(()=>deriveFieldBounds([{shape:'custom',strength:1},{shape:'unknown',strength:1}],'sum'),/unknown|preset/i);
  assert.throws(()=>deriveFieldBounds([], 'other'),/method/i);
  for(const strength of [NaN,Infinity,-Infinity,'1',undefined])assert.throws(()=>deriveFieldBounds([{shape:'blob',strength}],'sum'),/finite|strength/i);
});

test('overflow and zero products stay conservative and bounded by the valid-sample domain',()=>{
  const huge=Array.from({length:60},()=>({shape:'blob',strength:Number.MAX_VALUE}));
  for(const method of methods){const b=deriveFieldBounds(huge,method);assert.ok(Number.isFinite(b.min)&&Number.isFinite(b.max));assert.ok(b.min>=-1e6&&b.max<=1e6);}
  assert.deepEqual(deriveFieldBounds(huge,'product'),{min:0,max:1e6});
  assert.deepEqual(deriveFieldBounds([...huge,{shape:'blob',strength:0}],'product'),{min:0,max:0});
  assert.deepEqual(deriveFieldBounds([...huge,{shape:'blob',strength:-1}],'product'),{min:-1e6,max:0});
  assert.deepEqual(deriveFieldBounds([{shape:'blob',strength:Number.MAX_VALUE},{shape:'blob',strength:-Number.MAX_VALUE}],'sum'),{min:-1e6,max:1e6});
  const sources=Array.from({length:40},(_,i)=>source({x:0,y:0,strength:i%2?1e-6:1e6}));
  const bounds=deriveFieldBounds(sources,'product');
  const actual=sampleLivingField(sources,2,'product')[0][0];assert.ok(actual>=bounds.min&&actual<=bounds.max);
});

test('estimate visits 100 layouts and 96100 points, finds coincident Gaussian peak, and never mutates input',()=>{
  const sources=Object.freeze(createSources().map(s=>Object.freeze({...s})));
  const before=sources.map(s=>({...s}));
  const estimate=estimateFieldBounds(sources,'sum');
  assert.equal(estimate.snapshots,100);assert.equal(estimate.samples,96100);assert.equal(estimate.max,3);assert.ok(estimate.min>=0);
  assert.deepEqual(sources,before);sources.forEach((s,i)=>assert.equal(s.evaluate,before[i].evaluate));
  const empty=estimateFieldBounds([],'rss');assert.deepEqual(empty,{min:0,max:0,snapshots:100,samples:96100});
});

test('estimate is seeded and retains current layout, source properties, code/evaluator and current time',()=>{
  const seen=[];
  const evaluate=function(x,y,t){assert.equal(this.code,'retained');assert.equal(this.strength,2);seen.push([this.x,this.y,t]);return x+y+t;};
  const sources=[source({shape:'custom',code:'retained',evaluate,x:.123,y:.456,radius:2,strength:2})];
  const a=estimateFieldBounds(sources,'sum',2.5,7123);
  assert.deepEqual(seen[0],[.123,.456,2.5]);assert.equal(seen.length,96100);assert.ok(seen.every(v=>v[2]===2.5));
  assert.deepEqual(seen[961],[.5,.5,2.5]);
  assert.ok(seen.every(([x,y])=>x>=0&&x<=1&&y>=0&&y<=1));
  seen.length=0;
  assert.deepEqual(estimateFieldBounds(sources,'sum',2.5,7123),a);
  assert.notDeepEqual(estimateFieldBounds(sources,'sum',2.5,42),a);
  const zero=estimateFieldBounds(sources,'sum',2.5,0);assert.ok(Number.isFinite(zero.min));
  assert.equal(sources[0].x,.123);assert.equal(sources[0].y,.456);
});

test('estimate preserves custom runtime errors and rejects invalid seeds/time before evaluator calls',()=>{
  let calls=0;const s=source({shape:'custom',evaluate:()=>{calls++;return 1;}});
  for(const seed of [-1,1.5,NaN,Infinity,2**32,'1',null])assert.throws(()=>estimateFieldBounds([s],'sum',0,seed),/seed|32/i);
  for(const t of [-1,NaN,Infinity])assert.throws(()=>estimateFieldBounds([s],'sum',t),/time|finite/i);
  assert.equal(calls,0);
  s.evaluate=compileJavaScript('(x,y,t)=>{if(t===3)throw new Error("current-time failure");return 1;}');
  assert.throws(()=>estimateFieldBounds([s],'sum',3),/source-1.*current-time failure/);
  s.evaluate=()=>{throw new Error('custom failure');};assert.throws(()=>estimateFieldBounds([s],'sum'),/source-1.*custom failure/);
  s.evaluate=()=>NaN;assert.throws(()=>estimateFieldBounds([s],'sum'),/source-1.*finite/);
});


test('threshold analysis: Otsu binary plateau chooses an interior midpoint boundary',()=>{
  for(const field of [[[0,1]],[[0,0,0,1]],[[0,1],[0,1]]]) {
    const a=analyzeThresholdField(field);assert.deepEqual(a,{min:0,max:1,level:.5,flat:false});
    const values=field.flat();assert.ok(values.some(v=>v<a.level)&&values.some(v=>v>=a.level));
  }
  const signed=analyzeThresholdField([[-5,-1],[-5,-1]]);near(signed.level,-3);assert.equal(signed.flat,false);
  near(analyzeThresholdField([[-3,2]]).level,-.5);
  const separated=analyzeThresholdField([[0,.1,.9,1]]);assert.ok(separated.level>.1&&separated.level<.9);
});

test('threshold analysis: separated and coincident native droplets get useful occupancy and scale-aware levels',()=>{
  const separated=createSources(),aligned=separated.map(s=>({...s,x:.5,y:.5}));
  const a=sampleLivingField(separated,128,'sum'),b=sampleLivingField(aligned,128,'sum');
  const x=analyzeThresholdField(a),y=analyzeThresholdField(b);
  for(const [field,result] of [[a,x],[b,y]]) {
    const total=field.length*field[0].length,high=field.reduce((sum,row)=>sum+row.filter(v=>v>=result.level).length,0);
    assert.ok(high>0&&high<total);assert.ok(result.level>result.min&&result.level<result.max);
  }
  assert.ok(y.level>x.level*1.5);
  const scaled=analyzeThresholdField(a.map(row=>row.map(v=>v*4)));near(scaled.level,x.level*4);
});

test('threshold analysis: ring, noise and non-bimodal ramps remain deterministic and finite',()=>{
  for(const id of ['ring','noise','fractal']) {
    const preset=sourceFormulas.find(p=>p.id===id),field=sampleLivingField([source({shape:id,evaluate:preset.evaluate})],65,'sum',1.7);
    const a=analyzeThresholdField(field);assert.deepEqual(analyzeThresholdField(field),a);
    assert.ok(Number.isFinite(a.level)&&a.level>a.min&&a.level<=a.max);
  }
  const ramp=analyzeThresholdField([Array.from({length:256},(_,i)=>i/255)]);assert.ok(ramp.level>.4&&ramp.level<.6);
});

test('threshold analysis: flat fields, numeric extremes and invalid inputs',()=>{
  for(const value of [0,-2,3,Number.MIN_VALUE,Number.MAX_VALUE])assert.deepEqual(analyzeThresholdField([[value,value]]),{min:value,max:value,level:value,flat:true});
  for(const [min,max] of [[-Number.MAX_VALUE,Number.MAX_VALUE],[0,Number.MIN_VALUE],[1e-300,2e-300],[1e308,1.000000000000001e308]]) {
    const a=analyzeThresholdField([[min,max]]);assert.ok(Number.isFinite(a.level));assert.ok(a.level>min&&a.level<=max);assert.equal(a.flat,false);
  }
  for(const field of [[],[[]],[[1],[1,2]],[[0,NaN]],[[Infinity,0]],[[0,'1']],Array(2)])assert.throws(()=>analyzeThresholdField(field),/field|finite|rectangular/i);
  for(const budget of [0,-1,1.5,NaN,Infinity,'4'])assert.throws(()=>analyzeThresholdField([[0,1]],budget),/sample|budget/i);
  const frozen=Object.freeze([Object.freeze([0,1]),Object.freeze([.2,.8])]);analyzeThresholdField(frozen);
});

test('threshold analysis: 512 grid reads are bounded by the stratified budget plus row shape checks',()=>{
  let reads=0;
  const field=Array.from({length:512},(_,y)=>new Proxy(Array.from({length:512},(_,x)=>x+y),{get(target,key,receiver){if(typeof key==='string'&&/^\d+$/.test(key))reads++;return Reflect.get(target,key,receiver);}}));
  analyzeThresholdField(field);assert.ok(reads<=4096,`${reads} reads`);assert.ok(reads>0);
  reads=0;analyzeThresholdField(field,17);assert.ok(reads<=17);
  reads=0;analyzeThresholdField(field,99999);assert.ok(reads<=4096);
  field[511]=[1];assert.throws(()=>analyzeThresholdField(field),/rectangular/i);
});

test('threshold step: finite positive nice steps refine tiny spans down to representable subnormals',()=>{
  for(const span of [.5,1,100,Number.MAX_VALUE])assert.equal(thresholdStep(span),.01);
  for(const [span,expected] of [[.1,.001],[.01,.0001],[.001,.00001],[1e-14,1e-16],[1e-300,1e-302]])assert.equal(thresholdStep(span),expected);
  for(const span of [1e-320,Number.MIN_VALUE,Number.MIN_VALUE*2]){const step=thresholdStep(span);assert.ok(Number.isFinite(step)&&step>0&&step<=span);}
  for(const span of [0,-1,NaN,Infinity,-Infinity,'1',null])assert.throws(()=>thresholdStep(span),/span|finite|positive/i);
});
