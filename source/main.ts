type Point = { x: number; y: number };
type Cell=ContourCell;
const elementCache=new Map<string,HTMLElement>();
const byId=<T extends HTMLElement>(id:string):T=>{let node=elementCache.get(id);if(!node){node=document.getElementById(id)!;if(!node)throw new Error(`Missing control: ${id}`);elementCache.set(id,node);}return node as T;};
function setProp<T,K extends keyof T>(node:T,key:K,value:T[K]):void{if(node[key]!==value)node[key]=value;}
function setText(id:string,value:string):void{setProp(byId(id),'textContent',value);}
function setAttr(id:string,name:string,value:string):void{const node=byId(id);if(node.getAttribute(name)!==value)node.setAttribute(name,value);}
const canvas = byId<HTMLCanvasElement>('canvas');
const ctx = canvas.getContext('2d',{alpha:false})!;
const opaqueContexts=new WeakMap<HTMLCanvasElement,CanvasRenderingContext2D>();
function opaque2D(target:HTMLCanvasElement):CanvasRenderingContext2D{let context=opaqueContexts.get(target);if(!context){context=target.getContext('2d',{alpha:false})!;opaqueContexts.set(target,context);}return context;}
const cellCanvas = byId<HTMLCanvasElement>('cellCanvas');
const texture = document.createElement('canvas');
const solidTexture=document.createElement('canvas');
const gridTexture=document.createElement('canvas');
const levelTexture=document.createElement('canvas');
let levelRasterKey='',lastLevelRasterCandidate='';
const mixTexture=document.createElement('canvas');
let mixedPixels:Uint8ClampedArray|null=null,mixSize=0;
let phaseSamples:{angles:Float32Array;weights:Float32Array}|null=null;
const cyclicTexture=document.createElement('canvas');
let cyclicKey='',legendKey='';
let cyclicImage:ImageData|null=null,mixImage:ImageData|null=null,cyclicRampInitialized=false;
let pointerTarget:Point|null=null;
let motionSettings:MotionSettings={...defaultMotionSettings};
let currentScene='droplets',currentSeed=1,cameraRevision=0;
let gridKey='',lastCanvasKey='';
let solidDirty=true;
let heatImage:ImageData|null=null,maskImage:ImageData|null=null;
let maskWords:Uint32Array|null=null;
let sampleMapKey='',sampleBases=new Int32Array(),sampleWeights=new Float64Array();
const solidPixel=new Uint32Array(new Uint8Array([57,188,156,155]).buffer)[0];
let maskThreshold=NaN;
let pickRevision=0;
let dragStart:Point|null=null;
let dragSources:FieldSource[]=[];
type DragTarget={point:Point;origin:Point;sources:FieldSource[]};
let dragTarget:DragTarget|null=null,dragPump:Promise<void>|null=null;
const threshold = byId<HTMLInputElement>('threshold');
const brush = byId<HTMLInputElement>('brush');
const preset = byId<HTMLSelectElement>('preset');
const ambiguity = byId<HTMLSelectElement>('ambiguity');
const experimentControl = byId<HTMLSelectElement>('experiment');
const resolution = byId<HTMLSelectElement>('resolution');
const combination = byId<HTMLSelectElement>('combine');
const sourceList = byId<HTMLDivElement>('sourceList');
const camera = {zoom:1,x:0.5,y:0.5};
let experiment: 'painted' | 'living' = 'painted';
let n=Number(experimentControl.getAttribute('data-painted-samples')??resolution.value)||16;
let preferredResolution=64;
let field: number[][] = [];
let selected: Point | null = null;
let hover: Point | null = null;
let mode: 'draw' | 'inspect' = 'draw';
let panEnabled = false;
let activePointer: number | null = null;
let gesture: 'paint' | 'source' | 'pan' | 'pick' | null = null;
let previousPointer: {clientX:number;clientY:number} | null = null;
const undoHistory: number[][][] = [];
let strokeSnapshot: number[][] | null = null;
let heatmapDirty = true;
let contoursDirty=true;
let contourSegments:[Point,Point][]=[];
let contourThreshold=NaN,contourAmbiguity='';
let fieldVersion=0,levelCacheKey='';
let levelContours:{level:number;segments:[ContourPoint,ContourPoint][]}[]=[];
let previewSource='combined';
let renderQueued=false,forceUIRender=false,animationScheduled=false;
let lastDiagnostics=-Infinity,lastRangeInfo=-Infinity,lastRangeThreshold=NaN,lastRangeMode='',lastDiagMode='',lastDiagRunning=false,lastDiagN=0;
let drawTimes:number[]=[],displayFps=0,sampleCost=0;
function resetFps():void{drawTimes=[];displayFps=0;}
function recordDrawFrame(time:number):void{
  drawTimes.push(time);
  while(drawTimes.length>2&&drawTimes[0]<time-1000)drawTimes.shift();
  const span=time-drawTimes[0];displayFps=span>0?(drawTimes.length-1)*1000/span:0;
}
let rangeMin = 0, rangeMax = 1;
let sources = createScene('droplets').sources;
let selectedSource = sources[0]?.id ?? '';
let nextSourceId = 10;
let running = true;
let livingN = 64, livingThreshold = 0.5;
let painted: {field:number[][];n:number;threshold:number;selected:Point|null} | null = null;
let lastTime: number | null = null;
let elapsedSimulation = 0;
let simulationTime = 0;
let frameCost = 0,drawCost=0,sampleLatency=0;
type SampleOutcome = 'applied' | 'superseded' | 'failed';
let sampleRevision = 0;
let tickGeneration = 0;
let appliedCombination = combination.value as CombineMethod;
type RangeMode='auto'|'full'|'estimated'|'manual';
type FieldView='shadingNone'|'solid'|'heatmap'|'mix'|'phase'|'direction';
const fieldViews:FieldView[]=['shadingNone','solid','heatmap','mix','phase','direction'];
type SceneSetup={id:string;seed:number;definition:SceneDefinition;editorRevision:number;cameraRevision:number;rangeAction:RangeMode|'snapshot'};
type LivingScene = {sources:FieldSource[];n:number;method:CombineMethod;time:number;preview:string;view:FieldView;mixMode:SourceColorMixMode;setup?:SceneSetup};
let committedLiving:LivingScene={sources,n:64,method:appliedCombination,time:0,preview:'combined',view:'solid',mixMode:'weighted'};
let desiredLiving=committedLiving;
let requestedSelection=selectedSource;
let selectedSources=new Set<string>(selectedSource?[selectedSource]:[]);
let customTimer:ReturnType<typeof setTimeout>|null=null;
let customGeneration=0;
let customDraftDirty=false;
const viewport={width:1,inset:0,span:1};
const rangeModes:Record<'living'|'painted',RangeMode>={living:'auto',painted:'manual'};
const autoLevels={living:false,painted:false};
let autoState:AutoThresholdState|null=null,autoRule:AutoThresholdRule='otsu',autoFraction=.5;
let rangeRevision=0,rangeSignature='',estimationPending=false;
const rangeMessages={living:'',painted:''};
let thresholdDragging=false;
let deferredBounds:{min:number;max:number;message:string;revision:number;signature:string}|null=null;
let thresholdBounds={painted:{min:0,max:1},living:{min:0,max:3}};
const colorBounds:Record<'painted'|'living',{min:number;max:number}|null>={painted:null,living:null};
let colorRangeKey='';
function displayedColorBounds():{min:number;max:number}{return colorBounds[experiment]??thresholdBounds[experiment];}
function fitColors():void{colorBounds[experiment]=fittedFieldRange(rangeMin,rangeMax,(rangeMin+rangeMax)/2);colorRangeKey=rangeSourceKey();heatmapDirty=true;render();}
let editorRevision=0;
let refreshEditorVersion:number|null=null;
let samplesPending = 0;
const sampler = createFieldSampler(fieldWorkerCode);
const picker = createFieldSampler(fieldWorkerCode);
const estimator=createFieldSampler(fieldWorkerCode);
const enabled = (id: string) => byId<HTMLInputElement>(id).checked;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const sampleValue=(value:number)=>Math.abs(value)<.005?'0.00':value.toFixed(2);
const format = (v: number) => v !== 0 && Math.abs(v) < 0.001 ? v.toExponential(2) : v.toFixed(2);
function updateRange(): void {
  fieldVersion++;
  rangeMin = Infinity; rangeMax = -Infinity;
  for (const row of field) for (const value of row) {if(value<rangeMin)rangeMin=value;if(value>rangeMax)rangeMax=value;}
  heatmapDirty = true;solidDirty=true;contoursDirty=true;
}
function showSceneError(error: unknown): void {
  running = false;
  byId('sceneError').textContent = `${error instanceof Error ? error.message : String(error)} Scene preserved; correct the source or settings to continue.`;
  byId('sceneError').hidden = false;
}
function clearSceneError(): void { byId('sceneError').hidden = true; }
async function computeLiving(patch: Partial<LivingScene> = {}, kind: 'edit'|'tick' = 'edit', entering = false, draftEdit = false): Promise<SampleOutcome> {
  const snapshot = kind === 'tick' ? {...committedLiving,...patch} : (desiredLiving={...desiredLiving,...patch});
  const revision=++sampleRevision,generation=tickGeneration,sampleStarted=performance.now();
  const draftRevision=editorRevision,draftSelection=[...selectedSources].sort().join(',');
  samplesPending++;
  let measuredWorker=0,hasWorkerTiming=true;
  const recordWorker=()=>{const ms=sampler.lastWorkerMs;if(typeof ms==='number')measuredWorker+=ms;else hasWorkerTiming=false;};
  try {
    const requestedPreview=snapshot.sources.some(source=>source.id===snapshot.preview)?snapshot.preview:'combined';
    const requestedPhase=snapshot.view==='phase';
    const requestedMix=snapshot.view==='mix'?snapshot.mixMode:'off';
    const sampleSources=requestedPreview==='combined'?snapshot.sources:snapshot.sources.filter(source=>source.id===requestedPreview);
    let next=await sampler.sample(snapshot.sources,snapshot.n,snapshot.method,snapshot.time);
    if(!next||revision!==sampleRevision||(kind==='tick'&&generation!==tickGeneration))return 'superseded';
    recordWorker();if(requestedPreview!=='combined'){next=await sampler.sample(sampleSources,snapshot.n,'sum',snapshot.time);if(next)recordWorker();}
    if(!next||revision!==sampleRevision||(kind==='tick'&&generation!==tickGeneration))return 'superseded';
    const colorSize=Math.min(169,snapshot.n);
    const nextColors=requestedMix==='off'?null:await sampler.mix(sampleSources,colorSize,snapshot.time,requestedMix);
    if(revision!==sampleRevision||(kind==='tick'&&generation!==tickGeneration)||(requestedMix!=='off'&&!nextColors))return 'superseded';
    if(nextColors)recordWorker();
    const nextPhase=requestedPhase?await sampler.phase(sampleSources,colorSize,snapshot.time):null;
    if(revision!==sampleRevision||(kind==='tick'&&generation!==tickGeneration)||(requestedPhase&&!nextPhase))return 'superseded';
    if(nextPhase)recordWorker();
    if(entering){
      finishStroke();painted={field,n,threshold:Number(threshold.value),selected};
      experiment='living';experimentControl.value='living';setThreshold(livingThreshold);selected=null;
    }
    sampleLatency=performance.now()-sampleStarted;sampleCost=hasWorkerTiming?measuredWorker:sampleLatency;
    const old=n,previousSource=selectedSource;
    previewSource=requestedPreview;
    mixedPixels=nextColors;mixSize=colorSize;phaseSamples=nextPhase;
    if(nextColors){if(mixTexture.width!==mixSize)mixTexture.width=mixTexture.height=mixSize;const context=opaque2D(mixTexture);if(!mixImage||mixImage.data.length!==nextColors.length)mixImage=context.createImageData(mixSize,mixSize);mixImage.data.set(nextColors);context.putImageData(mixImage,0,0);}
    field=next;sources=snapshot.sources;n=snapshot.n;livingN=n;simulationTime=snapshot.time;
    committedLiving={...snapshot,preview:requestedPreview,setup:undefined};desiredLiving=committedLiving;
    setFieldView(snapshot.view);setProp(byId<HTMLSelectElement>('mixMode'),'value',snapshot.mixMode);
    if(selected&&old!==n)selected={x:Math.min(n-2,Math.floor(selected.x/(old-1)*(n-1))),y:Math.min(n-2,Math.floor(selected.y/(old-1)*(n-1)))};
    setProp(resolution,'value',String(n));setProp(combination,'value',snapshot.method);appliedCombination=snapshot.method;
    const hadSelection=selectedSources.size>0;
    selectedSources=new Set([...selectedSources].filter(id=>sources.some(source=>source.id===id)));
    if(hadSelection&&selectedSources.size===0&&sources.length)selectedSources.add(sources[0].id);
    selectedSource=selectedSources.has(requestedSelection)?requestedSelection:([...selectedSources][0]??'');requestedSelection=selectedSource;
    const group=sources.filter(source=>selectedSources.has(source.id));
    if(customDraftDirty&&group.length&&group.every(source=>source.shape==='custom'&&source.code===byId<HTMLTextAreaElement>('formula').value))customDraftDirty=false;
    refreshSourceList();updateEditorOutputs();
    if(previousSource!==selectedSource||(!customDraftDirty&&document.activeElement!==byId('formula')&&refreshEditorVersion===editorRevision))refreshEditor();
    refreshEditorVersion=null;
    updateRange();if(snapshot.setup)commitSceneSetup(snapshot.setup);else {refreshAutomaticRange();refreshAutoThreshold();if(kind==='edit'&&colorBounds.living&&colorRangeKey!==rangeSourceKey())fitColors();}clearSceneError();return 'applied';
  }catch(error){
    if(revision!==sampleRevision||(kind==='tick'&&generation!==tickGeneration))return 'superseded';
    desiredLiving=committedLiving;setProp(byId<HTMLSelectElement>('scenePreset'),'value',currentScene);setFieldView(committedLiving.view);setProp(byId<HTMLSelectElement>('mixMode'),'value',committedLiving.mixMode);setProp(byId<HTMLSelectElement>('sourcePreview'),'value',previewSource);requestedSelection=selectedSource;refreshEditorVersion=null;
    const hadSelection=selectedSources.size>0;
    selectedSources=new Set([...selectedSources].filter(id=>sources.some(source=>source.id===id)));
    if(hadSelection&&selectedSources.size===0&&sources.some(source=>source.id===selectedSource))selectedSources.add(selectedSource);
    selectedSource=selectedSources.has(selectedSource)?selectedSource:([...selectedSources][0]??'');requestedSelection=selectedSource;
    refreshSourceList();updateEditorOutputs();
    resolution.value=String(n);combination.value=appliedCombination;
    if(draftEdit){
      if(draftRevision===editorRevision&&draftSelection===[...selectedSources].sort().join(',')){
        byId('formulaError').textContent=error instanceof Error?error.message:String(error);byId('formulaError').hidden=false;
      }
      if(/timed out/i.test(String(error)))showSceneError(error);
    }else showSceneError(error);
    render();return 'failed';
  }finally{samplesPending--;}
}
function reset(): void {
  if (experiment !== 'painted') return;
  finishStroke(); undoHistory.length = 0;
  field = Array.from({length:n},(_,y)=>Array.from({length:n},(_,x)=>{
    const gx=x/(n-1)*14, gy=y/(n-1)*14;
    if (preset.value==='empty') return 0;
    if (preset.value==='gradient') return x/(n-1);
    if (preset.value==='saddle') return clamp(0.5+(gx-7.5)*(gy-7.5)*0.8/9);
    return clamp(Math.exp(-((gx-5)**2+(gy-6)**2)/18)+Math.exp(-((gx-10)**2+(gy-8)**2)/14)*0.9);
  }));
  selected = preset.value==='saddle' ? {x:Math.min(n-2,Math.floor(7.5/14*(n-1))),y:Math.min(n-2,Math.floor(7.5/14*(n-1)))} : null;
  updateRange();render();
}
function resample(data: number[][], count: number): number[][] {
  const old=data.length;
  return Array.from({length:count},(_,py)=>Array.from({length:count},(_,px)=>{
    const gx=px/(count-1)*(old-1),gy=py/(count-1)*(old-1);
    const x=Math.min(old-2,Math.floor(gx)),y=Math.min(old-2,Math.floor(gy)),u=gx-x,v=gy-y;
    return (data[y][x]*(1-u)+data[y][x+1]*u)*(1-v)+(data[y+1][x]*(1-u)+data[y+1][x+1]*u)*v;
  }));
}
function setThreshold(value:number):void {
  const bounds=thresholdBounds[experiment];
  const step=thresholdStep(bounds.max-bounds.min);
  threshold.min=String(bounds.min);threshold.max=String(bounds.max);threshold.step=String(step);
  threshold.value=String(Math.max(bounds.min,Math.min(bounds.max,value)));
}
function roundedAutoBounds(bounds:{min:number;max:number}):{min:number;max:number}{
  const step=thresholdStep(bounds.max-bounds.min);
  const round=(value:number,up:boolean)=>{
    const quotient=value/step,nearest=Math.round(quotient);
    const stable=Math.abs(quotient-nearest)<=4*Number.EPSILON*Math.max(1,Math.abs(quotient))?nearest:quotient;
    const ticks=up?Math.ceil(stable):Math.floor(stable);
    const [tickMantissa,tickExponent]=ticks.toExponential().split('e'),[stepMantissa,stepExponent]=step.toExponential().split('e');
    // Native range inputs use decimal step origins; binary multiplication can shift exact zero.
    return Number(`${Number(tickMantissa)*Number(stepMantissa)}e${Number(tickExponent)+Number(stepExponent)}`);
  };
  const min=round(bounds.min,false),max=round(bounds.max,true);
  return min<max?{min,max}:{...bounds};
}
async function switchExperiment(next:'painted'|'living'):Promise<void>{
  resetFps();
  sampleRevision++;pickRevision++;rangeRevision++;if(estimationPending){rangeSignature='';estimationPending=false;}cancelCustomDraft();desiredLiving=committedLiving;
  if(next===experiment){experimentControl.value=experiment;return;}
  if(next==='living'){
    const result=await computeLiving({},'edit',true);
    if(result==='failed')experimentControl.value=experiment;
    elapsedSimulation=0;lastTime=null;render();scheduleAnimation();return;
  }
  finishStroke();livingThreshold=Number(threshold.value);
  experiment='painted';if(enabled('mix')||enabled('phase')){setProp(byId<HTMLInputElement>('mix'),'checked',false);setProp(byId<HTMLInputElement>('phase'),'checked',false);setProp(byId<HTMLInputElement>('solid'),'checked',true);}
  if(painted){field=painted.field;n=painted.n;setThreshold(painted.threshold);selected=painted.selected;updateRange();}
  experimentControl.value='painted';resolution.value=String(n);elapsedSimulation=0;lastTime=null;clearSceneError();render();
}
function syncViewport():DOMRect {
  const rect=canvas.getBoundingClientRect();viewport.width=Math.max(1,rect.width);
  let padding=8;
  if(enabled('values')){
    const bounds=experiment==='living'?deriveFieldBounds(displayedSources(),rangeCombination()):{min:0,max:1};
    const characters=Math.max(sampleValue(bounds?.min??-1e6).length,sampleValue(bounds?.max??1e6).length);
    padding=Math.max(padding,Math.ceil(characters*Math.max(10,Math.min(12,viewport.width/52))*.65/2+3));
  }
  viewport.inset=Math.min(padding,viewport.width/4)/viewport.width;viewport.span=1-2*viewport.inset;
  return rect;
}
function view(v:number,axis:'x'|'y'):number{return viewport.inset+(0.5+(v-camera[axis])*camera.zoom)*viewport.span;}
function world(event:{clientX:number;clientY:number}):Point{
  const rect=syncViewport();
  return{x:camera.x+(((event.clientX-rect.left)/rect.width-viewport.inset)/viewport.span-.5)/camera.zoom,
    y:camera.y+(((event.clientY-rect.top)/rect.height-viewport.inset)/viewport.span-.5)/camera.zoom};
}
function displayedValue(point:Point):number {
  const gx=point.x*(n-1),gy=point.y*(n-1),x=Math.min(n-2,Math.max(0,Math.floor(gx))),y=Math.min(n-2,Math.max(0,Math.floor(gy))),u=gx-x,v=gy-y;
  return (field[y][x]*(1-u)+field[y][x+1]*u)*(1-v)+(field[y+1][x]*(1-u)+field[y+1][x+1]*u)*v;
}
function clampCamera(): void {
  const half=0.5/camera.zoom;
  camera.x=Math.max(half,Math.min(1-half,camera.x));camera.y=Math.max(half,Math.min(1-half,camera.y));
}
function setZoom(value: number, anchor?: Point): void {
  cameraRevision++;const previous=camera.zoom;camera.zoom=Math.max(1,Math.min(32,value));
  if (anchor) {camera.x=anchor.x-(anchor.x-camera.x)*previous/camera.zoom;camera.y=anchor.y-(anchor.y-camera.y)*previous/camera.zoom;}
  clampCamera();byId<HTMLInputElement>('zoom').value=String(camera.zoom);render();
}
function cellAt(x:number,y:number,t=Number(threshold.value)):Cell {
  return contourCell(field,x,y,t,ambiguity.value as 'center'|'high'|'low');
}
function displayedSources():FieldSource[]{return previewSource==='combined'?sources:sources.filter(source=>source.id===previewSource);}
function getLevelContours():typeof levelContours {
  const bounds=displayedColorBounds(),count=Math.max(2,Math.min(16,Math.round(Number(byId<HTMLInputElement>('levelCount').value)||8)));
  const key=`${fieldVersion}:${bounds.min}:${bounds.max}:${count}:${ambiguity.value}`;
  if(key!==levelCacheKey){levelContours=extractLevelContours(field,Array.from({length:count},(_,i)=>bounds.min+(bounds.max-bounds.min)*(i+1)/(count+1)),ambiguity.value as 'center'|'high'|'low');levelCacheKey=key;}
  return levelContours;
}
function withPixelText(context:CanvasRenderingContext2D,width:number,backingSize:number,draw:()=>void):void {
  context.save();const ratio=backingSize/width;context.setTransform(ratio,0,0,ratio,0,0);draw();context.restore();
}
function renderCell(cell: Cell, origin: Point): void {
  const width = Math.max(1, cellCanvas.getBoundingClientRect().width);
  const size = Math.round(width * (window.devicePixelRatio || 1));
  if (cellCanvas.width !== size || cellCanvas.height !== size) cellCanvas.width = cellCanvas.height = size;
  const context = cellCanvas.getContext('2d')!;
  context.setTransform(size, 0, 0, size, 0, 0);
  context.clearRect(0, 0, 1, 1);
  const pad = 0.2, span = 0.6;
  const local = (point: Point) => ({x:pad + (point.x-origin.x)*span, y:pad + (point.y-origin.y)*span});
  context.strokeStyle = '#63738d'; context.lineWidth = 1 / width;
  context.strokeRect(pad, pad, span, span);
  context.strokeStyle = '#75f1d1'; context.lineWidth = 3 / width;
  for (const [start, end] of cell.segments) {
    const a = local(start), b = local(end);
    context.beginPath(); context.moveTo(a.x,a.y); context.lineTo(b.x,b.y); context.stroke();
    for (const p of [a,b]) {
      context.beginPath(); context.arc(p.x,p.y,3/width,0,Math.PI*2); context.fillStyle='#fff'; context.fill();
    }
  }
  const corners = [{x:pad,y:pad},{x:pad+span,y:pad},{x:pad+span,y:pad+span},{x:pad,y:pad+span}];
  corners.forEach((p,i) => {
    context.beginPath(); context.arc(p.x,p.y,5/width,0,Math.PI*2);
    context.fillStyle = cell.high[i] ? '#f8bc70' : '#63738d'; context.fill();
  });
  withPixelText(context,width,size,()=>{
    context.fillStyle='#e2e9f5';context.textAlign='center';context.font='12px system-ui';
    corners.forEach((p,i)=>context.fillText(`${sampleValue(cell.values[i])} ${cell.high[i]?'high':'low'}`,p.x*width,p.y*width+(i<2?-17:25)));
  });
}


function updateHeatmap(drawHeat=enabled('heatmap'),drawSolid=enabled('solid')):void {
  const t=Number(threshold.value),needHeat=drawHeat&&heatmapDirty,needSolid=drawSolid&&(solidDirty||maskThreshold!==t);
  if(!needHeat&&!needSolid)return;
  const pixels=Math.max(169,n),mapKey=`${n}:${pixels}`;
  if(sampleMapKey!==mapKey){
    sampleBases=new Int32Array(pixels);sampleWeights=new Float64Array(pixels);
    for(let i=0;i<pixels;i++){const g=i/(pixels-1)*(n-1),base=Math.min(n-2,Math.floor(g));sampleBases[i]=base;sampleWeights[i]=g-base;}
    sampleMapKey=mapKey;
  }
  if(needHeat&&(!heatImage||texture.width!==pixels)){
    texture.width=texture.height=pixels;heatImage=opaque2D(texture).createImageData(pixels,pixels);
  }
  if(needSolid&&(!maskImage||solidTexture.width!==pixels)){
    solidTexture.width=solidTexture.height=pixels;maskImage=solidTexture.getContext('2d')!.createImageData(pixels,pixels);
    maskWords=new Uint32Array(maskImage.data.buffer,maskImage.data.byteOffset,maskImage.data.byteLength/4);
  }
  const bounds=displayedColorBounds(),paletteId=byId<HTMLSelectElement>('heatPalette').value,palette=needHeat?fieldPalette(paletteId).rgba:null,index=needHeat?paletteIndexer(bounds.min,bounds.max,paletteId,Number(byId<HTMLInputElement>('heatBoost').value)):null;
  for(let py=0;py<pixels;py++){
    const y=sampleBases[py],v=sampleWeights[py],top=field[y],bottom=field[y+1];
    for(let px=0;px<pixels;px++){
      const x=sampleBases[px],u=sampleWeights[px],sample=(top[x]*(1-u)+top[x+1]*u)*(1-v)+(bottom[x]*(1-u)+bottom[x+1]*u)*v;
      const i=py*pixels+px;
      if(needSolid)maskWords![i]=sample>=t?solidPixel:0;
      if(needHeat){const value=index!(sample),offset=i*4,data=heatImage!.data;data[offset]=palette![value*4];data[offset+1]=palette![value*4+1];data[offset+2]=palette![value*4+2];data[offset+3]=255;}
    }
  }
  if(needHeat){opaque2D(texture).putImageData(heatImage!,0,0);heatmapDirty=false;}
  if(needSolid){solidTexture.getContext('2d')!.putImageData(maskImage!,0,0);solidDirty=false;maskThreshold=t;}
}
function drawCyclicField(kind:'phase'|'direction'):void{
  const size=kind==='phase'?mixSize:Math.min(n,169),key=`${kind}:${fieldVersion}:${size}`;
  if(key!==cyclicKey){
    const data=kind==='phase'?phaseSamples:fieldDirections(field,size);
    if(!data)return;
    if(cyclicTexture.width!==size)cyclicTexture.width=cyclicTexture.height=size;
    const context=opaque2D(cyclicTexture);if(!cyclicImage||cyclicImage.data.length!==size*size*4)cyclicImage=context.createImageData(size,size);const image=cyclicImage,palette=fieldPalette('twilight').rgba;
    for(let i=0;i<data.angles.length;i++){
      const fraction=((data.angles[i]/(2*Math.PI))%1+1)%1,index=Math.round(fraction*255)*4,offset=i*4,weight=data.weights[i];
      image.data[offset]=16*(1-weight)+palette[index]*weight;image.data[offset+1]=23*(1-weight)+palette[index+1]*weight;image.data[offset+2]=37*(1-weight)+palette[index+2]*weight;image.data[offset+3]=255;
    }
    context.putImageData(image,0,0);cyclicKey=key;
  }
  ctx.drawImage(cyclicTexture,view(0,'x'),view(0,'y'),viewport.span*camera.zoom,viewport.span*camera.zoom);
}
function drawCachedGrid(width:number,size:number,x0:number,x1:number,y0:number,y1:number):void {
  const key=`${n}:${size}:${width}:${camera.zoom}:${camera.x}:${camera.y}:${viewport.inset}`;
  if(key!==gridKey){
    if(gridTexture.width!==size||gridTexture.height!==size)gridTexture.width=gridTexture.height=size;
    const grid=gridTexture.getContext('2d')!;grid.setTransform(size,0,0,size,0,0);grid.clearRect(0,0,1,1);grid.strokeStyle='#344155';grid.lineWidth=1/width;grid.beginPath();
    for(let x=x0;x<=x1;x++){const at=view(x/(n-1),'x');grid.moveTo(at,viewport.inset);grid.lineTo(at,1-viewport.inset);}
    for(let y=y0;y<=y1;y++){const at=view(y/(n-1),'y');grid.moveTo(viewport.inset,at);grid.lineTo(1-viewport.inset,at);}grid.stroke();gridKey=key;
  }
  ctx.drawImage(gridTexture,0,0,1,1);
}
function getContours(): [Point,Point][] {
  const t=Number(threshold.value),method=ambiguity.value;
  if(!contoursDirty&&contourThreshold===t&&contourAmbiguity===method)return contourSegments;
  contourSegments=[];
  for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){
    const code=(field[y][x]>=t?1:0)|(field[y][x+1]>=t?2:0)|(field[y+1][x+1]>=t?4:0)|(field[y+1][x]>=t?8:0);
    if(code!==0&&code!==15)contourSegments.push(...cellAt(x,y).segments);
  }
  contourThreshold=t;contourAmbiguity=method;contoursDirty=false;return contourSegments;
}
function drawLevelPaths(target:CanvasRenderingContext2D,width:number,x0:number,x1:number,y0:number,y1:number):void{
  const px=(i:number)=>view(i/(n-1),'x'),py=(i:number)=>view(i/(n-1),'y'),bounds=displayedColorBounds(),paletteId=byId<HTMLSelectElement>('heatPalette').value;
  for(const level of getLevelContours()){
    target.beginPath();for(const [a,b] of level.segments){if(Math.max(a.x,b.x)<x0||Math.min(a.x,b.x)>x1||Math.max(a.y,b.y)<y0||Math.min(a.y,b.y)>y1)continue;target.moveTo(px(a.x),py(a.y));target.lineTo(px(b.x),py(b.y));}
    if(enabled('coloredLevels')){target.strokeStyle='#101725b3';target.lineWidth=3/width;target.stroke();target.strokeStyle=paletteColor(level.level,bounds.min,bounds.max,paletteId,Number(byId<HTMLInputElement>('heatBoost').value));}else target.strokeStyle='#eef5ff99';
    target.lineWidth=1.25/width;target.stroke();
  }
}
function drawLevels(width:number,size:number,x0:number,x1:number,y0:number,y1:number):void{
  const key=JSON.stringify([fieldVersion,size,width,viewport.inset,camera,displayedColorBounds(),byId<HTMLInputElement>('levelCount').value,ambiguity.value,enabled('coloredLevels'),byId<HTMLSelectElement>('heatPalette').value,byId<HTMLInputElement>('heatBoost').value]);
  const cacheable=!(experiment==='living'&&running)&&activePointer===null;
  if(cacheable&&key===levelRasterKey){ctx.drawImage(levelTexture,0,0,1,1);return;}
  if(cacheable&&key===lastLevelRasterCandidate){
    if(levelTexture.width!==size||levelTexture.height!==size)levelTexture.width=levelTexture.height=size;
    const target=levelTexture.getContext('2d')!;target.setTransform(size,0,0,size,0,0);target.clearRect(0,0,1,1);drawLevelPaths(target,width,x0,x1,y0,y1);levelRasterKey=key;ctx.drawImage(levelTexture,0,0,1,1);
  }else drawLevelPaths(ctx,width,x0,x1,y0,y1);
  lastLevelRasterCandidate=cacheable?key:'';
}
function updateDiagnostics(force=false):void {
  const now=performance.now();if(!force&&now-lastDiagnostics<250&&lastDiagMode===experiment&&lastDiagRunning===running&&lastDiagN===n)return;
  lastDiagnostics=now;lastDiagMode=experiment;lastDiagRunning=running;lastDiagN=n;
  const fps=experiment==='living'&&running?`${displayFps.toFixed(0)} FPS`:'0 FPS · paused';
  const fieldStats=experiment==='living'?`compute ${sampleCost.toFixed(1)} / overhead ${Math.max(0,sampleLatency-sampleCost).toFixed(1)} / draw ${drawCost.toFixed(1)} ms · t ${simulationTime.toFixed(1)}s`:`draw ${drawCost.toFixed(1)} ms`;
  setText('performance',`${fps} · ${fieldStats}`);
  setAttr('performance','title','Compute: worker evaluation and packing. Overhead: queueing, message delivery and result unpacking. Draw: main-thread canvas and UI work.');
}
function render(forceUI=true):void {
  if(forceUI)forceUIRender=true;
  if(renderQueued)return;
  renderQueued=true;
  requestAnimationFrame(function flushRender(time:number){
    renderQueued=false;const force=forceUIRender;forceUIRender=false;const start=performance.now();const drew=renderNow(force);if(drew)drawCost=performance.now()-start;frameCost=sampleCost+drawCost;
    if(drew)recordDrawFrame(time);
    updateDiagnostics(force);
  });
}
function renderNow(forceUI=true): boolean {
  if (!field.length) return false;
  const living=experiment==='living',viewMode=living?committedLiving.view:(fieldViews.find(id=>enabled(id))??'shadingNone'),rect=syncViewport(),width=Math.max(1,rect.width);
  const size=Math.max(1,Math.round(width*(window.devicePixelRatio||1)));
  const canvasKey=JSON.stringify([fieldVersion,n,size,width,camera.zoom,camera.x,camera.y,mode,panEnabled,selected,!living?hover:null,Number(threshold.value),viewMode,ambiguity.value,['contour','levels','gradient','grid','points','values','markers','diagram','orbitPaths','coloredLevels'].map(enabled),byId<HTMLInputElement>('levelCount').value,byId<HTMLSelectElement>('heatPalette').value,byId<HTMLInputElement>('heatBoost').value,displayedColorBounds(),byId<HTMLInputElement>('arrowDensity').value,[...selectedSources].sort(),byId<HTMLSelectElement>('motion').value]);
  const drewCanvas=canvasKey!==lastCanvasKey;
  if(drewCanvas){
  if(canvas.width!==size||canvas.height!==size) canvas.width=canvas.height=size;
  ctx.setTransform(size,0,0,size,0,0);ctx.fillStyle='#101725';ctx.fillRect(0,0,1,1);
  const px=(i:number)=>view(i/(n-1),'x'),py=(i:number)=>view(i/(n-1),'y'),step=viewport.span*camera.zoom/(n-1);
  ctx.save();ctx.beginPath();ctx.rect(viewport.inset,viewport.inset,viewport.span,viewport.span);ctx.clip();
  if((viewMode==='heatmap')||(viewMode==='solid'))updateHeatmap(viewMode==='heatmap',viewMode==='solid');
  if((viewMode==='direction')||(living&&(viewMode==='phase')))drawCyclicField(living&&(viewMode==='phase')?'phase':'direction');
  if(living&&(viewMode==='mix')&&mixedPixels)ctx.drawImage(mixTexture,view(0,'x'),view(0,'y'),viewport.span*camera.zoom,viewport.span*camera.zoom);
  if((viewMode==='heatmap'))ctx.drawImage(texture,view(0,'x'),view(0,'y'),viewport.span*camera.zoom,viewport.span*camera.zoom);
  if((viewMode==='solid'))ctx.drawImage(solidTexture,view(0,'x'),view(0,'y'),viewport.span*camera.zoom,viewport.span*camera.zoom);
  if(mode==='inspect'&&selected&&enabled('diagram')) {ctx.fillStyle='#81fff333';ctx.fillRect(px(selected.x),py(selected.y),step,step);}
  const half=0.5/camera.zoom;
  const x0=Math.max(0,Math.floor((camera.x-half)*(n-1))),x1=Math.min(n-1,Math.ceil((camera.x+half)*(n-1)));
  const y0=Math.max(0,Math.floor((camera.y-half)*(n-1))),y1=Math.min(n-1,Math.ceil((camera.y+half)*(n-1)));
  if(living&&enabled('orbitPaths')&&byId<HTMLSelectElement>('motion').value==='orbit'){
    ctx.lineWidth=1/width;for(const source of sources){const path=source.orbit;if(!path||path.rx===0||path.ry===0)continue;ctx.strokeStyle=sourceColorHex(source)+'70';ctx.beginPath();ctx.ellipse(view(path.cx,'x'),view(path.cy,'y'),path.rx*viewport.span*camera.zoom,path.ry*viewport.span*camera.zoom,path.angle,0,2*Math.PI);ctx.stroke();}
  }
  if(enabled('grid'))drawCachedGrid(width,size,x0,x1,y0,y1);
  if(enabled('levels'))drawLevels(width,size,x0,x1,y0,y1);
  else if(levelRasterKey){levelTexture.width=levelTexture.height=0;levelRasterKey=lastLevelRasterCandidate='';}
  if(enabled('contour')) {
    ctx.strokeStyle='#75f1d1';ctx.lineWidth=2.5/width;ctx.lineCap='round';ctx.beginPath();
    for(const [a,b] of getContours()){if(Math.max(a.x,b.x)<x0||Math.min(a.x,b.x)>x1||Math.max(a.y,b.y)<y0||Math.min(a.y,b.y)>y1)continue;ctx.moveTo(px(a.x),py(a.y));ctx.lineTo(px(b.x),py(b.y));}ctx.stroke();
  }
  if(enabled('gradient')){
    const spacing=[80,54,36,26,18][Math.max(0,Math.min(4,Number(byId<HTMLInputElement>('arrowDensity').value)-1))],stride=Math.max(1,Math.ceil(spacing/(step*width))),sample=createGradientSampler(field);
    const buckets:Array<{x:number;y:number;dx:number;dy:number;length:number}[]> = Array.from({length:16},()=>[]);
    for(let y=Math.ceil(y0/stride)*stride;y<=y1;y+=stride)for(let x=Math.ceil(x0/stride)*stride;x<=x1;x+=stride){
      const startX=px(x),startY=py(y);if(startX<viewport.inset||startX>1-viewport.inset||startY<viewport.inset||startY>1-viewport.inset)continue;
      const g=sample(x,y),magnitude=Math.hypot(g.dx,g.dy),style=gradientArrowStyle(magnitude);if(!style)continue;
      const bucket=Math.round(style.opacity*15);if(bucket===0)continue;
      buckets[bucket].push({x:startX,y:startY,dx:g.dx/magnitude,dy:g.dy/magnitude,length:style.length/width});
    }
    ctx.save();ctx.strokeStyle='#f5f8ff';ctx.lineWidth=1.25/width;
    for(let i=1;i<buckets.length;i++)if(buckets[i].length){
      ctx.globalAlpha=.7*i/15;ctx.beginPath();
      for(const arrow of buckets[i]){const {x,y,dx,dy,length}=arrow,endX=x+dx*length,endY=y+dy*length,head=Math.min(length*.4,4/width);ctx.moveTo(x,y);ctx.lineTo(endX,endY);ctx.moveTo(endX-head*dx+head*.6*dy,endY-head*dy-head*.6*dx);ctx.lineTo(endX,endY);ctx.lineTo(endX-head*dx-head*.6*dy,endY-head*dy+head*.6*dx);}
      ctx.stroke();
    }ctx.restore();
  }
  const showPoints=enabled('points')&&step*width>=8,showValues=enabled('values');
  const valueStride=Math.max(1,Math.ceil(32/(step*width)));
  const hints:string[]=[];
  if(enabled('points')&&!showPoints)hints.push('Zoom in for point classes.');
  let valuesThinned=showValues&&valueStride>1;
  const currentThreshold=Number(threshold.value);
  if(showPoints)for(const high of [false,true]){
    ctx.beginPath();
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)if((field[y][x]>=currentThreshold)===high){
      const sx=px(x),sy=py(y),radius=3.1/width;ctx.moveTo(sx+radius,sy);ctx.arc(sx,sy,radius,0,Math.PI*2);
    }
    ctx.fillStyle=high?'#f8bc70':'#63738d';ctx.fill();
  }
  if(showValues){
  ctx.restore();ctx.save();
  withPixelText(ctx,width,size,()=>{
    const fontSize=Math.max(10,Math.min(12,width/52));ctx.fillStyle='#e2e9f5';ctx.font=`${fontSize}px system-ui`;
    const left=2,right=width-2;
    ctx.textBaseline='middle';const widths=new Map<string,number>();
    const indices=(first:number,last:number)=>{if(first>last)return [];const intervals=Math.floor((last-first)/valueStride);return intervals===0?[Math.round((first+last)/2)]:Array.from({length:intervals+1},(_,i)=>Math.round(first+i*(last-first)/intervals));};
    const columns=indices(Math.max(0,Math.ceil((camera.x-half)*(n-1))),Math.min(n-1,Math.floor((camera.x+half)*(n-1))));
    const rows=indices(Math.max(0,Math.ceil((camera.y-half)*(n-1))),Math.min(n-1,Math.floor((camera.y+half)*(n-1))));
    for(const y of rows){
      let previousEnd=-Infinity;
      for(const x of columns){
        const sx=px(x)*width,sy=py(y)*width;
        if(sx<left-2||sx>right+2||sy<viewport.inset*width||sy>(1-viewport.inset)*width)continue;
        const text=sampleValue(field[y][x]);let textWidth=widths.get(text);
        if(textWidth===undefined){textWidth=ctx.measureText(text).width;widths.set(text,textWidth);}
        const drawX=sx-textWidth/2;
        if(drawX<previousEnd+4||textWidth>right-left){valuesThinned=true;continue;}
        ctx.textAlign='left';ctx.fillText(text,drawX,sy);previousEnd=drawX+textWidth;
      }
    }
  });
  ctx.beginPath();ctx.rect(viewport.inset,viewport.inset,viewport.span,viewport.span);ctx.clip();
  }
  if(valuesThinned)hints.push('Values are spaced for readability; zoom in for more.');
  setText('densityHint',hints.join(' '));setProp(byId('densityHint'),'hidden',hints.length===0);

  if(hover&&mode==='draw'&&!living&&!panEnabled) {ctx.beginPath();ctx.arc(px(hover.x),py(hover.y),7/width,0,Math.PI*2);ctx.strokeStyle='#fff';ctx.lineWidth=1.5/width;ctx.stroke();}
  if(living&&enabled('markers')) displayedSources().forEach((source)=>{
    const x=view(source.x,'x'),y=view(source.y,'y');ctx.beginPath();ctx.arc(x,y,11/width,0,Math.PI*2);
    const color=sourceColorHex(source);ctx.fillStyle=color;ctx.fill();ctx.strokeStyle=selectedSources.has(source.id)?'#fff':color;ctx.lineWidth=(selectedSources.has(source.id)?2.5:1)/width;ctx.stroke();
    withPixelText(ctx,width,size,()=>{const rgb=parseInt(sourceColorHex(source).slice(1),16);ctx.fillStyle=((rgb>>16)*.299+((rgb>>8)&255)*.587+(rgb&255)*.114)>145?'#101725':'#fff';ctx.textAlign='center';ctx.font='11px system-ui';ctx.fillText(String(sources.findIndex(item=>item.id===source.id)+1),x*width,y*width+4);});
  });
  ctx.restore();lastCanvasKey=canvasKey;
  }
  setProp(byId<HTMLInputElement>('mix'),'disabled',!living);setProp(byId<HTMLInputElement>('phase'),'disabled',!living);
  setProp(byId('cyclicLegend'),'hidden',!(viewMode==='phase')&&!(viewMode==='direction'));
  setProp(byId('phaseHelp'),'hidden',viewMode!=='phase'&&viewMode!=='direction');
  setText('phaseHelp',viewMode==='direction'?'Direction of steepest field increase: 0° right, 90° down. Brightness shows slope strength; flat regions fade.':displayedSources().some(source=>sourceFormulas.find(formula=>formula.id===source.shape)?.supportsPhase)?'Wave phase: hue wraps through a full cycle. Destructive interference fades toward the background.':'Choose Wave or Radial wave sources to see phase. Other shapes have no defined wave phase.');setProp(byId('mixControls'),'hidden',!living||!(viewMode==='mix'));
  for(const id of ['livingControls','combineControls','previewControls'])setProp(byId(id),'hidden',!living);
  for(const id of ['sourceControls','sourcePanel'])setProp(byId(id),'hidden',!living||mode==='inspect');
  for(const id of ['paintControls','paintPanel'])setProp(byId(id),'hidden',living||mode==='inspect');
  setProp(byId('inspectionPanel'),'hidden',mode!=='inspect');
  setProp(byId<HTMLButtonElement>('undo'),'disabled',living||undoHistory.length===0||activePointer!==null);
  setText('play',running?'Pause':'Play');setAttr('play','aria-pressed',String(running));
  setProp(byId<HTMLButtonElement>('step'),'disabled',running);
  setText('brushValue',Number(brush.value).toFixed(2));setText('zoomValue',`${camera.zoom.toFixed(2)}×`);
  setText('speedValue',`${Number(byId<HTMLInputElement>('speed').value).toFixed(1)}×`);
  const t=Number(threshold.value);
  setProp(threshold,'min',String(thresholdBounds[experiment].min));setProp(threshold,'max',String(thresholdBounds[experiment].max));
  const minInput=byId<HTMLInputElement>('thresholdMin'),maxInput=byId<HTMLInputElement>('thresholdMax');
  if(document.activeElement!==minInput)setProp(minInput,'value',threshold.min);if(document.activeElement!==maxInput)setProp(maxInput,'value',threshold.max);
  setText('thresholdValue',format(t));
  setProp(byId<HTMLInputElement>('autoThreshold'),'checked',autoLevels[experiment]);setProp(byId('autoThresholdControl'),'hidden',!living);
  const now=performance.now();
  if(forceUI||now-lastRangeInfo>=250||lastRangeThreshold!==t||lastRangeMode!==experiment){
    setText('rangeInfo',`Sampled range ${sampleValue(rangeMin)} … ${sampleValue(rangeMax)}${t<rangeMin||t>rangeMax?' · threshold is outside this field range':''}`);
    lastRangeInfo=now;lastRangeThreshold=t;lastRangeMode=experiment;
  }
  setProp(byId('heatmapLegend'),'hidden',!(viewMode==='heatmap')&&!enabled('levels'));
  const paletteBounds=displayedColorBounds(),paletteName=byId<HTMLSelectElement>('heatPalette').value;
  setProp(byId('paletteControls'),'hidden',!(viewMode==='heatmap')&&!enabled('levels'));
  const rampKey=`${paletteName}:${paletteBounds.min}:${paletteBounds.max}:${byId<HTMLInputElement>('heatBoost').value}`;if(((viewMode==='heatmap')||enabled('levels'))&&legendKey!==rampKey){setProp(byId('heatRamp').style,'background',paletteGradient(paletteName,paletteBounds.min,paletteBounds.max,Number(byId<HTMLInputElement>('heatBoost').value)));legendKey=rampKey;}
  if(((viewMode==='phase')||(viewMode==='direction'))&&!cyclicRampInitialized){setProp(byId('cyclicRamp').style,'background',paletteGradient('twilight',0,360));cyclicRampInitialized=true;}setText('heatLow',format(paletteBounds.min));setText('heatHigh',format(paletteBounds.max));setText('colorRangeLabel',colorBounds[experiment]?'Fitted colors':'Threshold range');
  setProp(byId('gradientControls'),'hidden',!enabled('gradient'));setText('arrowDensityValue',['Sparse','Low','Medium','High','Dense'][Number(byId<HTMLInputElement>('arrowDensity').value)-1]??'Medium');
  const motion=byId<HTMLSelectElement>('motion').value;setProp(byId('motionSettings'),'hidden',!['attract','vortex','flow'].includes(motion));for(const [id,value] of [['clusterSettings','attract'],['vortexSettings','vortex'],['flowSettings','flow']])setProp(byId(id),'hidden',motion!==value);
  setText('heatBoostValue',Number(byId<HTMLInputElement>('heatBoost').value)===0?'Linear':`${Math.round(Number(byId<HTMLInputElement>('heatBoost').value)*100)}%`);
  setProp(byId<HTMLSelectElement>('rangeMode'),'value',rangeModes[experiment]);setProp(byId<HTMLOptionElement>('estimatedRangeOption'),'disabled',!living);setProp(byId('estimateRange'),'hidden',!living||rangeModes[experiment]!=='estimated');setText('rangeStatus',rangeMessages[experiment]);
  setProp(byId('levelControls'),'hidden',!enabled('levels'));
  setProp(cellCanvas,'hidden',mode!=='inspect'||!selected||!enabled('diagram'));
  if(mode!=='inspect')return drewCanvas;
  const info=byId('inspection');
  if(!selected){setText('inspection','Click a cell to inspect its corner values and contour.');return drewCanvas;}
  const cell=cellAt(selected.x,selected.y);
  if(!cellCanvas.hidden&&drewCanvas)renderCell(cell,selected);
  const names=['Top-left','Top-right','Bottom-right','Bottom-left'];
  const inspectorHTML=`<strong>Cell (${selected.x}, ${selected.y}) · case ${cell.code}</strong><br>${names.map((name,i)=>`${name}: <code>${sampleValue(cell.values[i])}</code> ${cell.high[i]?'high':'low'}`).join('<br>')}<br><strong>${cell.segments.length} segment${cell.segments.length===1?'':'s'}</strong><br>${cell.resolution}`;
  setProp(info,'innerHTML',inspectorHTML);return drewCanvas;
}
let sourceListKey='';
function cancelCustomDraft():void {if(customTimer!==null)clearTimeout(customTimer);customTimer=null;customGeneration++;customDraftDirty=false;}
function changeSelection(ids:Iterable<string>,preferred?:string):void{
  cancelCustomDraft();pickRevision++;editorRevision++;
  selectedSources=new Set([...ids].filter(id=>sources.some(source=>source.id===id)));
  selectedSource=preferred&&selectedSources.has(preferred)?preferred:([...selectedSources][0]??'');requestedSelection=selectedSource;
  refreshEditor();render();
}
function chooseSource(id:string,toggle:boolean):boolean{
  if(!toggle&&selectedSources.has(id))return true;
  const next=new Set(toggle?selectedSources:[]);
  if(toggle&&next.has(id))next.delete(id);else next.add(id);
  changeSelection(next,id);return selectedSources.has(id);
}
function refreshSourceList():void{
  const key=sources.map(source=>source.id+':'+source.name+':'+source.shape+':'+sourceColorHex(source)).join(',');
  if(key!==sourceListKey){sourceList.innerHTML=sources.map((source,i)=>`<label class="source-row"><input type="checkbox" data-source-id="${source.id}"><span class="source-swatch" style="background:${sourceColorHex(source)}"></span><span>${source.name}</span><small>${sourceFormulas.find(shape=>shape.id===source.shape)?.name??'Custom JS'}</small></label>`).join('');sourceListKey=key;byId<HTMLSelectElement>('sourcePreview').innerHTML='<option value="combined">Combined field</option>'+sources.map((source,i)=>`<option value="${source.id}">${source.name}</option>`).join('');}
  setProp(byId<HTMLSelectElement>('sourcePreview'),'value',previewSource);
  for(const checkbox of sourceList.querySelectorAll<HTMLInputElement>('input[data-source-id]'))setProp(checkbox,'checked',selectedSources.has(checkbox.dataset.sourceId!));
  const all=byId<HTMLInputElement>('allSources');setProp(all,'checked',sources.length>0&&selectedSources.size===sources.length);setProp(all,'indeterminate',selectedSources.size>0&&selectedSources.size<sources.length);setProp(all,'disabled',sources.length===0);
  setProp(byId('sourceEditor'),'hidden',selectedSources.size===0);setProp(byId<HTMLButtonElement>('removeSource'),'disabled',selectedSources.size===0);setProp(byId<HTMLButtonElement>('addSource'),'disabled',sources.length>=12);
  setText('selectionSummary',selectedSources.size?`${selectedSources.size} selected`:'Select a source to edit');
}
function updateEditorOutputs():void{
  const group=sources.filter(source=>selectedSources.has(source.id));
  setText('sourceColorValue',group.length?group.some(source=>sourceColorHex(source)!==sourceColorHex(group[0]))?'Mixed':sourceColorHex(group[0]):'—');
  for(const [key,id] of [['radius','radiusValue'],['strength','strengthValue'],['softness','softnessValue']] as const){
    const values=group.map(source=>key==='softness'?(source.softness??.12):source[key]);setText(id,values.length&&values.some(value=>value!==values[0])?'Mixed':values.length?format(values[0]):'—');
  }
}
function refreshEditor():void{
  refreshSourceList();updateEditorOutputs();
  const group=sources.filter(source=>selectedSources.has(source.id)),source=group.find(source=>source.id===selectedSource)??group[0];
  byId('formulaError').hidden=true;
  setProp(byId('softnessControls'),'hidden',!group.some(item=>item.shape==='custom'||sourceFormulas.find(shape=>shape.id===item.shape)?.supportsSoftness));
  if(source){
    const mixed=group.some(other=>other.shape!==source.shape||(source.shape==='custom'&&other.code!==source.code));
    byId<HTMLSelectElement>('formulaPreset').value=mixed?'mixed':source.shape;
    byId<HTMLTextAreaElement>('formula').value=source.code;showFormulaDraft();
    byId<HTMLInputElement>('sourceColor').value=sourceColorHex(source);setText('sourceColorValue',group.some(item=>sourceColorHex(item)!==sourceColorHex(source))?'Mixed':sourceColorHex(source));
    byId<HTMLInputElement>('radius').value=String(source.radius);byId<HTMLInputElement>('strength').value=String(source.strength);byId<HTMLInputElement>('softness').value=String(source.softness??.12);
  }
}
function finishStroke(cancelDrag=true): void {
  if(cancelDrag)dragTarget=null;
  if(strokeSnapshot){undoHistory.push(strokeSnapshot);if(undoHistory.length>100)undoHistory.shift();}
  strokeSnapshot=null;activePointer=null;gesture=null;previousPointer=null;
}
function undo(): void {
  if(experiment!=='painted'||activePointer!==null)return;
  const previous=undoHistory.pop();if(previous){field=previous;updateRange();render();}
}
function position(event: {clientX:number;clientY:number},nearest: boolean): Point|null {
  const p=world(event),x=p.x*(n-1),y=p.y*(n-1);
  if(nearest){const px=Math.round(x),py=Math.round(y);if(px<0||px>=n||py<0||py>=n||Math.hypot(x-px,y-py)>0.5)return null;return{x:px,y:py};}
  if(x<0||y<0||x>=n-1||y>=n-1)return null;return{x:Math.floor(x),y:Math.floor(y)};
}
function paint(event: PointerEvent): void {
  const start=previousPointer??event,spacing=canvas.getBoundingClientRect().width*viewport.span*camera.zoom/(n-1);
  const steps=Math.max(1,Math.ceil(Math.hypot(event.clientX-start.clientX,event.clientY-start.clientY)/(spacing/3)));
  for(let i=0;i<=steps;i++){
    const p=position({clientX:start.clientX+(event.clientX-start.clientX)*i/steps,clientY:start.clientY+(event.clientY-start.clientY)*i/steps},true);
    if(p&&field[p.y][p.x]!==Number(brush.value)){strokeSnapshot??=field.map(row=>row.slice());field[p.y][p.x]=Number(brush.value);heatmapDirty=true;}
  }
  previousPointer={clientX:event.clientX,clientY:event.clientY};hover=position(event,true);updateRange();render();
}
async function movePointer(event: PointerEvent): Promise<void> {
  if(gesture==='paint')paint(event);
  else if(gesture==='pan'&&previousPointer){
    const width=canvas.getBoundingClientRect().width;
    camera.x-=(event.clientX-previousPointer.clientX)/width/viewport.span/camera.zoom;camera.y-=(event.clientY-previousPointer.clientY)/width/viewport.span/camera.zoom;
    cameraRevision++;clampCamera();previousPointer={clientX:event.clientX,clientY:event.clientY};render();
  }else if(gesture==='source'&&dragStart&&dragSources.length){
    return queueSourceDrag({point:world(event),origin:{...dragStart},sources:dragSources});
  }
}
function queueSourceDrag(target:DragTarget):Promise<void>{
  dragTarget=target;
  if(dragPump)return dragPump;
  const task=(async()=>{
    while(dragTarget){
      const current=dragTarget;dragTarget=null;
      const xs=current.sources.map(source=>source.x),ys=current.sources.map(source=>source.y);
      for(const source of current.sources){if(source.orbit){const p=source.orbit,c=Math.cos(p.angle),s=Math.sin(p.angle),ex=Math.hypot(p.rx*c,p.ry*s),ey=Math.hypot(p.rx*s,p.ry*c);xs.push(p.cx-ex,p.cx+ex);ys.push(p.cy-ey,p.cy+ey);}if(source.wander){const p=source.wander;xs.push(p.cx-p.outer,p.cx+p.outer);ys.push(p.cy-p.outer,p.cy+p.outer);}}
      const dx=Math.max(.02-Math.min(...xs),Math.min(.98-Math.max(...xs),current.point.x-current.origin.x));
      const dy=Math.max(.02-Math.min(...ys),Math.min(.98-Math.max(...ys),current.point.y-current.origin.y));
      const originals=new Map(current.sources.map(source=>[source.id,source]));
      const candidate=desiredLiving.sources.map(source=>{const start=originals.get(source.id);return start?{...source,x:start.x+dx,y:start.y+dy,...(start.orbit?{orbit:{...start.orbit,cx:start.orbit.cx+dx,cy:start.orbit.cy+dy}}:{}),...(start.wander?{wander:{...start.wander,cx:start.wander.cx+dx,cy:start.wander.cy+dy}}:{})}:source;});
      const result=await computeLiving({sources:candidate});render();
      if(result==='failed'){dragTarget=null;break;}
    }
  })();
  dragPump=task;
  void task.finally(()=>{if(dragPump===task)dragPump=null;if(dragTarget)void queueSourceDrag(dragTarget);});
  return task;
}
function beginSourceDrag(point:Point,pointerId:number):void {
  if(dragPump)sampleRevision++;dragTarget=null;
  dragStart=point;dragSources=sources.filter(source=>selectedSources.has(source.id)).map(source=>({...source}));
  activePointer=pointerId;gesture='source';
}
canvas.addEventListener('pointerdown',event=>{
  if(activePointer!==null||event.button!==0)return;
  const pickToken=++pickRevision;
  event.preventDefault();canvas.setPointerCapture(event.pointerId);
  if(panEnabled||event.shiftKey){activePointer=event.pointerId;gesture='pan';previousPointer={clientX:event.clientX,clientY:event.clientY};return;}
  if(mode==='inspect'){editorRevision++;selected=position(event,false);render();return;}
  if(experiment==='painted'){activePointer=event.pointerId;gesture='paint';previousPointer=null;paint(event);return;}
  const point=world(event),rect=canvas.getBoundingClientRect(),width=rect.width,toggle=event.ctrlKey||event.metaKey;
  const handleRadius=event.pointerType==='touch'?22:12;
  const hit=displayedSources().reduce<FieldSource|undefined>((best,source)=>{
    const distance=(s:FieldSource)=>Math.hypot(view(s.x,'x')*width+rect.left-event.clientX,view(s.y,'y')*width+rect.top-event.clientY);
    return distance(source)<handleRadius&&(!best||distance(source)<distance(best))?source:best;
  },undefined);
  if(hit){if(chooseSource(hit.id,toggle))beginSourceDrag(point,event.pointerId);render();return;}
  if(point.x<0||point.x>1||point.y<0||point.y>1)return;
  if(displayedValue(point)<Number(threshold.value)){
    if(!toggle)changeSelection([]);byId('selectionStatus').textContent='';return;
  }
  activePointer=event.pointerId;gesture='pick';
  void picker.pick(displayedSources(),point.x,point.y,simulationTime).then(id=>{
    if(pickToken!==pickRevision||experiment!=='living'||mode!=='draw'||panEnabled)return;
    const source=sources.find(source=>source.id===id),held=activePointer===event.pointerId;
    if(source){const retained=chooseSource(source.id,toggle);if(held&&retained)beginSourceDrag(point,event.pointerId);}
    else if(!toggle)changeSelection([]);
    byId('selectionStatus').textContent='';render();
  }).catch(error=>{if(pickToken===pickRevision){byId('selectionStatus').textContent=error instanceof Error?error.message:String(error);render();}});
});
canvas.addEventListener('pointermove',event=>{
  const target=world(event);pointerTarget=target.x>=0&&target.x<=1&&target.y>=0&&target.y<=1?target:null;
  if(event.pointerId===activePointer)movePointer(event);
  else if(activePointer===null){hover=position(event,true);if(experiment==='painted')render();}
});
canvas.addEventListener('pointerup',event=>{if(event.pointerId!==activePointer)return;void movePointer(event);finishStroke(false);render();});
for(const name of ['pointercancel','lostpointercapture'])canvas.addEventListener(name,event=>{if((event as PointerEvent).pointerId!==activePointer)return;pickRevision++;finishStroke();hover=null;render();});
canvas.addEventListener('pointerleave',()=>{pointerTarget=null;if(activePointer===null){hover=null;render();}});
canvas.addEventListener('wheel',event=>{event.preventDefault();setZoom(camera.zoom*Math.exp(-event.deltaY*.002),world(event));},{passive:false});
for(const id of ['draw','inspect'] as const)byId(id).addEventListener('click',()=>{
  pickRevision++;editorRevision++;finishStroke();mode=id;panEnabled=false;byId('pan').setAttribute('aria-pressed','false');
  for(const button of ['draw','inspect']){byId(button).classList.toggle('active',button===id);byId(button).setAttribute('aria-pressed',String(button===id));}render();
});
byId('pan').addEventListener('click',()=>{pickRevision++;finishStroke();panEnabled=!panEnabled;byId('pan').setAttribute('aria-pressed',String(panEnabled));render();});
byId('fit').addEventListener('click',()=>{camera.x=camera.y=.5;setZoom(1);});
byId('zoom').addEventListener('input',()=>setZoom(Number(byId<HTMLInputElement>('zoom').value)));
byId('undo').addEventListener('click',undo);
function adjustFocusedSelect(event:KeyboardEvent):boolean {
  const select=event.target as HTMLSelectElement|null;
  if(select?.tagName!=='SELECT'||select.multiple||select.disabled||event.altKey||event.ctrlKey||event.metaKey||event.isComposing)return false;
  const direction=event.key==='ArrowDown'||event.key==='ArrowRight'?1:event.key==='ArrowUp'||event.key==='ArrowLeft'?-1:0;
  if(!direction&&event.key!=='Home'&&event.key!=='End')return false;
  event.preventDefault();
  const options=Array.from(select.options).filter(option=>!option.disabled&&!(option.parentElement?.tagName==='OPTGROUP'&&(option.parentElement as HTMLOptGroupElement).disabled));
  if(!options.length)return true;
  const current=options.findIndex(option=>option.value===select.value);
  const next=event.key==='Home'?0:event.key==='End'?options.length-1:current<0?(direction>0?0:options.length-1):Math.max(0,Math.min(options.length-1,current+direction));
  if(options[next].value!==select.value){select.value=options[next].value;select.dispatchEvent(new Event('input',{bubbles:true}));select.dispatchEvent(new Event('change',{bubbles:true}));}
  return true;
}
window.addEventListener('keydown',event=>{
  if(adjustFocusedSelect(event))return;
  const target=event.target as HTMLElement;
  if((event.ctrlKey||event.metaKey)&&!event.shiftKey&&event.key.toLowerCase()==='z'&&!['INPUT','SELECT','TEXTAREA'].includes(target.tagName)&&!target.isContentEditable){event.preventDefault();undo();}
});
experimentControl.addEventListener('change',()=>switchExperiment(experimentControl.value as 'living'|'painted'));
resolution.addEventListener('change',async()=>{
  finishStroke();const count=Number(resolution.value),old=n;
  if(![16,17,32,64,128,256,512].includes(count))return;
  if(experiment==='living') {
    preferredResolution=count;const result=await computeLiving({n:count});
    if(result==='failed')resolution.value=String(n);
  } else {
    field=resample(field,count);undoHistory.length=0;updateRange();n=count;
    if(selected)selected={x:Math.min(n-2,Math.floor(selected.x/(old-1)*(n-1))),y:Math.min(n-2,Math.floor(selected.y/(old-1)*(n-1)))};
  }
  render();
});
preset.addEventListener('change',reset);byId('reset').addEventListener('click',reset);
for(const id of ['brush','ambiguity','contour','grid','points','values','diagram','markers','orbitPaths','levelCount','coloredLevels','arrowDensity'])byId(id).addEventListener('input',()=>{
  const setup=desiredLiving.setup;if(setup&&['contour','grid','points','values','markers','orbitPaths'].includes(id))void amendPendingScene({overlays:{...setup.definition.overlays,[id]:enabled(id)}});
  if(id==='ambiguity')void amendPendingScene({ambiguity:ambiguity.value as 'center'|'high'|'low'});
  if(id==='levelCount')void amendPendingScene({levelCount:Number(byId<HTMLInputElement>(id).value)});render();
  if(id==='arrowDensity')void amendPendingScene({arrowDensity:Number(byId<HTMLInputElement>(id).value)});
  if(id==='coloredLevels')void amendPendingScene({coloredLevels:enabled(id)});
});
byId('fitColors').addEventListener('click',fitColors);byId('fullColorRange').addEventListener('click',()=>{colorBounds[experiment]=null;heatmapDirty=true;render();});
byId('heatBoost').addEventListener('input',()=>{heatmapDirty=true;void amendPendingScene({colorBoost:Number(byId<HTMLInputElement>('heatBoost').value)});render();});
byId('heatPalette').addEventListener('change',()=>{heatmapDirty=true;void amendPendingScene({palette:byId<HTMLSelectElement>('heatPalette').value});render();});
threshold.addEventListener('input',()=>{freezeAutoThreshold();void amendPendingScene({threshold:Number(threshold.value),autoThreshold:false,bounds:{...thresholdBounds[experiment]}},'manual');render();});
for(const id of ['levels','gradient'] as const)byId(id).addEventListener('input',()=>{void amendPendingScene({[id]:enabled(id)});render();});
byId('speed').addEventListener('input',()=>{void amendPendingScene({speed:Number(byId<HTMLInputElement>('speed').value)});render();});
byId('motion').addEventListener('change',()=>{void amendPendingScene({motion:byId<HTMLSelectElement>('motion').value as MotionMode});});
function setFieldView(view:FieldView):void{for(const id of fieldViews)setProp(byId<HTMLInputElement>(id),'checked',id===view);}
for(const id of fieldViews)byId(id).addEventListener('input',async()=>{
  if(!enabled(id)){render();return;}
  setFieldView(id);if(experiment==='living')await computeLiving({view:id});render();
});
byId('mixMode').addEventListener('change',async()=>{if(experiment==='living')await computeLiving({mixMode:byId<HTMLSelectElement>('mixMode').value as SourceColorMixMode});render();});
combination.addEventListener('change',async()=>{
  if(experiment==='living') {
    const result=await computeLiving({method:combination.value as CombineMethod});
    if(result==='failed')combination.value=appliedCombination;
  }
  render();
});
byId('sourcePreview').addEventListener('change',async()=>{pickRevision++;await computeLiving({preview:byId<HTMLSelectElement>('sourcePreview').value});render();});
sourceList.addEventListener('change',event=>{
  const checkbox=event.target as HTMLInputElement,id=checkbox.dataset.sourceId;
  if(!id)return;
  const next=new Set(selectedSources);if(checkbox.checked)next.add(id);else next.delete(id);
  changeSelection(next,id);
});
byId('allSources').addEventListener('change',()=>changeSelection(byId<HTMLInputElement>('allSources').checked?sources.map(source=>source.id):[]));
byId('addSource').addEventListener('click',async()=>{
  cancelCustomDraft();pickRevision++;editorRevision++;
  if(desiredLiving.sources.length>=12)return;
  while(desiredLiving.sources.some(source=>source.id===`source-${nextSourceId}`))nextSourceId++;
  const shape=sourceFormulas[0],id=`source-${nextSourceId++}`;
  const source:FieldSource={id,name:`Source ${desiredLiving.sources.length+1}`,x:.5,y:.5,vx:.09,vy:-.07,radius:.16,strength:1,color:sourceColorPalette[(nextSourceId-1)%sourceColorPalette.length],softness:.12,shape:shape.id,code:shape.expression,evaluate:shape.evaluate};
  requestedSelection=id;selectedSources=new Set([id]);await computeLiving({sources:[...desiredLiving.sources,source]});render();
});
byId('removeSource').addEventListener('click',async()=>{
  cancelCustomDraft();pickRevision++;editorRevision++;
  const remaining=desiredLiving.sources.filter(source=>!selectedSources.has(source.id));
  requestedSelection=remaining[0]?.id??'';selectedSources=new Set(requestedSelection?[requestedSelection]:[]);
  await computeLiving({sources:remaining});render();
});
function showFormulaDraft():void {
  const id=byId<HTMLSelectElement>('formulaPreset').value;
  byId('customEditor').hidden=id!=='custom';byId('presetExpression').textContent=sourceFormulas.find(shape=>shape.id===id)?.expression??'';
}
byId('formulaPreset').innerHTML='<option value="mixed" disabled>Mixed shapes</option>'+sourceFormulas.map(shape=>`<option value="${shape.id}">${shape.name}</option>`).join('')+'<option value="custom">Custom JavaScript</option>';
async function applySourceProperty(property:'shape'|'radius'|'strength'|'softness'|'color',ids=[...selectedSources],customCode?:string):Promise<void>{
  pickRevision++;
  if(!ids.length)return;
  try{
    let patch:Partial<FieldSource>;
    if(property==='shape'){
      const shape=byId<HTMLSelectElement>('formulaPreset').value;
      if(shape==='mixed')return;
      const preset=sourceFormulas.find(formula=>formula.id===shape);
      patch={shape,code:shape==='custom'?(customCode??byId<HTMLTextAreaElement>('formula').value):preset!.expression};
    }else if(property==='color'){const color=byId<HTMLInputElement>('sourceColor').value;if(!/^#[0-9a-f]{6}$/i.test(color))throw new Error('Color must be a six-digit hex value');patch={color};
    }else{
      const input=byId<HTMLInputElement>(property),value=Number(input.value),min=property==='radius'?.02:property==='softness'?.01:-5,max=property==='radius'?.5:property==='softness'?.6:5;
      if(!input.value.trim()||!Number.isFinite(value)||value<min||value>max)throw new Error(`${property==='radius'?'Size':property==='softness'?'Softness':'Strength'} must be ${min}–${max}.`);
      patch={[property]:value};
    }
    const group=new Set(ids),candidate=desiredLiving.sources.map(source=>group.has(source.id)?{...source,...patch}:source);
    refreshEditorVersion=editorRevision;
    const result=await computeLiving({sources:candidate},'edit',false,true);
    if(result==='applied')byId('formulaError').hidden=true;
    updateEditorOutputs();render();
  }catch(error){byId('formulaError').textContent=error instanceof Error?error.message:String(error);byId('formulaError').hidden=false;}
}
byId('formulaPreset').addEventListener('change',async()=>{
  cancelCustomDraft();pickRevision++;editorRevision++;
  const preset=sourceFormulas.find(shape=>shape.id===byId<HTMLSelectElement>('formulaPreset').value);
  if(preset)byId<HTMLTextAreaElement>('formula').value=preset.expression;
  showFormulaDraft();await applySourceProperty('shape');
});
for(const id of ['radius','strength','softness'] as const)byId(id).addEventListener('input',async()=>{
  pickRevision++;editorRevision++;byId(id==='radius'?'radiusValue':id==='softness'?'softnessValue':'strengthValue').textContent=format(Number(byId<HTMLInputElement>(id).value));
  await applySourceProperty(id);
});
byId('sourceColor').addEventListener('input',async()=>{editorRevision++;await applySourceProperty('color');updateEditorOutputs();});
byId('formula').addEventListener('input',()=>{
  if(customTimer!==null)clearTimeout(customTimer);
  const generation=++customGeneration,ids=[...selectedSources],code=byId<HTMLTextAreaElement>('formula').value;
  pickRevision++;editorRevision++;customDraftDirty=true;
  customTimer=setTimeout(async()=>{customTimer=null;if(generation!==customGeneration)return;await applySourceProperty('shape',ids,code);},350);
});
function rangeCombination():CombineMethod{return previewSource==='combined'?appliedCombination:'sum';}
function rangeSourceKey():string{
  return JSON.stringify([rangeCombination(),previewSource,displayedSources().map(({id,shape,strength,radius,softness,code})=>({id,shape,strength,radius,softness,code}))]);
}
function applyFittedBounds(bounds:{min:number;max:number},message:string):void{
  if(thresholdDragging){deferredBounds={...bounds,message,revision:rangeRevision,signature:rangeSourceKey()};return;}
  thresholdBounds[experiment]=fittedFieldRange(bounds.min,bounds.max,Number(threshold.value));heatmapDirty=true;setThreshold(Number(threshold.value));rangeMessages[experiment]=message;
}
function refreshAutomaticRange(force=false):void{
  if(experiment!=='living')return;
  const key=rangeSourceKey();if(!force&&rangeSignature===key)return;rangeSignature=key;
  if(rangeModes.living==='manual')return;
  if(rangeModes.living==='auto'){autoState=null;refreshAutoThreshold();return;}
  if(rangeModes.living==='estimated'){void estimateRange();return;}
  const bounds=deriveFieldBounds(displayedSources(),rangeCombination());
  if(bounds){rangeRevision++;applyFittedBounds(bounds,'');}
  else{rangeModes.living='estimated';void estimateRange();}
}
function refreshAutoThreshold():void{
  if(experiment!=='living'||!autoLevels.living||thresholdDragging)return;
  autoState=updateAutoThreshold(autoState,field,performance.now(),autoRule,autoFraction);
  if(rangeModes.living==='auto'){
    const before=thresholdBounds.living,next=roundedAutoBounds(autoState.bounds);thresholdBounds.living=next;
    if(!colorBounds.living&&(before.min!==next.min||before.max!==next.max))heatmapDirty=true;
  }
  setThreshold(autoState.level);
}
function freezeAutoThreshold():void{
  autoLevels[experiment]=false;autoState=null;
  if(rangeModes[experiment]==='auto')rangeModes[experiment]='manual';
}
async function estimateRange():Promise<void>{
  if(experiment!=='living')return;
  const token=++rangeRevision,key=rangeSourceKey();rangeModes.living='estimated';rangeSignature=key;rangeMessages[experiment]='Estimating sampled layouts…';estimationPending=true;render();
  try{
    const result=await estimator.estimate(displayedSources(),rangeCombination(),simulationTime,7123);
    if(!result||token!==rangeRevision||key!==rangeSourceKey()||experiment!=='living')return;
    applyFittedBounds(result,'');render();
  }catch(error){if(token===rangeRevision&&experiment==='living'){rangeMessages[experiment]=`Estimate failed; previous range retained. ${error instanceof Error?error.message:String(error)}`;render();}}finally{if(token===rangeRevision)estimationPending=false;}
}
function updateThresholdBounds():void {
  const min=Number(byId<HTMLInputElement>('thresholdMin').value),max=Number(byId<HTMLInputElement>('thresholdMax').value);
  if(!Number.isFinite(min)||!Number.isFinite(max)||min>=max||Math.abs(min)>1e6||Math.abs(max)>1e6||max-min<=0){render();return;}
  rangeRevision++;estimationPending=false;rangeModes[experiment]='manual';rangeMessages[experiment]='';
  freezeAutoThreshold();thresholdBounds[experiment]={min,max};heatmapDirty=true;setThreshold(Number(threshold.value));
  void amendPendingScene({autoThreshold:false,bounds:{...thresholdBounds[experiment]},threshold:Number(threshold.value)},'manual').then(()=>render());render();
}
function fitCurrentRange():void{
  freezeAutoThreshold();
  rangeRevision++;estimationPending=false;if(desiredLiving.setup){void amendPendingScene({autoThreshold:false},'snapshot').then(()=>render());return;}
  rangeModes[experiment]='manual';applyFittedBounds({min:rangeMin,max:rangeMax},'');render();
}
byId('rangeMode').addEventListener('change',()=>{
  const policy=byId<HTMLSelectElement>('rangeMode').value as RangeMode;rangeRevision++;estimationPending=false;rangeModes[experiment]=policy;if(policy==='manual')rangeMessages[experiment]='';
  if(policy==='auto'){autoLevels[experiment]=experiment==='living';autoState=null;}else if(policy==='manual')freezeAutoThreshold();
  if(desiredLiving.setup){void amendPendingScene({autoThreshold:autoLevels[experiment]},policy).then(()=>render());return;}
  if(experiment==='painted'&&policy==='auto')applyFittedBounds({min:0,max:1},'');else refreshAutomaticRange(true);render();
});
byId('autoThreshold').addEventListener('change',()=>{
  if(enabled('autoThreshold')){autoLevels[experiment]=true;rangeModes[experiment]='auto';autoState=null;refreshAutomaticRange(true);}
  else freezeAutoThreshold();
  void amendPendingScene({autoThreshold:autoLevels[experiment]},rangeModes[experiment]).then(()=>render());render();
});
byId('estimateRange').addEventListener('click',()=>estimateRange());
threshold.addEventListener('pointerdown',()=>{thresholdDragging=true;});
for(const event of ['pointerup','pointercancel','lostpointercapture'])threshold.addEventListener(event,()=>{thresholdDragging=false;const pending=deferredBounds;deferredBounds=null;if(pending&&pending.revision===rangeRevision&&pending.signature===rangeSourceKey())applyFittedBounds(pending,pending.message);render();});
byId('fitRange').addEventListener('click',fitCurrentRange);
byId('thresholdMin').addEventListener('change',updateThresholdBounds);byId('thresholdMax').addEventListener('change',updateThresholdBounds);
async function advance(ticks: number): Promise<boolean> {
  const candidate=committedLiving.sources.map(source=>({...source}));
  for(let i=0;i<ticks;i++)advanceSources(candidate,1/60,byId<HTMLSelectElement>('motion').value as MotionMode,pointerTarget??undefined,committedLiving.time+i/60,motionSettings);
  return await computeLiving({sources:candidate,time:committedLiving.time+ticks/60},'tick')==='applied';
}
byId('play').addEventListener('click',()=>{running=!running;void amendPendingScene({running});if(!running)tickGeneration++;lastTime=null;elapsedSimulation=0;resetFps();render();scheduleAnimation();});
byId('step').addEventListener('click',async()=>{if(!running&&samplesPending===0){await advance(1);render();}});
byId('restart').addEventListener('click',()=>loadScene(currentScene,currentSeed));
function commitSceneSetup(setup:SceneSetup):void{
  resetFps();
  const scene=setup.definition;currentScene=setup.id;currentSeed=setup.seed;
  setProp(byId<HTMLSelectElement>('scenePreset'),'value',setup.id);setProp(byId<HTMLInputElement>('sceneSeed'),'value',String(setup.seed));setProp(byId('sceneSeedControl'),'hidden',setup.id!=='random');
  autoLevels.living=scene.autoThreshold;autoRule=scene.autoRule;autoFraction=scene.autoFraction;autoState=null;
  thresholdBounds.living={...scene.bounds};heatmapDirty=true;setThreshold(scene.threshold);rangeModes.living=setup.rangeAction==='snapshot'?'manual':setup.rangeAction;rangeSignature='';rangeRevision++;
  if(!scene.autoThreshold&&rangeModes.living==='auto')rangeModes.living='manual';
  if(setup.rangeAction==='snapshot')applyFittedBounds({min:rangeMin,max:rangeMax},'');else refreshAutomaticRange();livingThreshold=Number(threshold.value);
  colorBounds.living=scene.colorRange==='field'?fittedFieldRange(rangeMin,rangeMax,(rangeMin+rangeMax)/2):null;colorRangeKey=rangeSourceKey();heatmapDirty=true;
  setProp(ambiguity,'value',scene.ambiguity);motionSettings={...scene.motionSettings};syncMotionSettingsUI();
  setProp(byId<HTMLSelectElement>('motion'),'value',scene.motion);setProp(byId<HTMLInputElement>('speed'),'value',String(scene.speed));
  setProp(byId<HTMLInputElement>('arrowDensity'),'value',String(scene.arrowDensity));setProp(byId<HTMLInputElement>('heatBoost'),'value',String(scene.colorBoost));setProp(byId<HTMLInputElement>('coloredLevels'),'checked',scene.coloredLevels);setProp(byId<HTMLSelectElement>('heatPalette'),'value',scene.palette);setProp(byId<HTMLInputElement>('levelCount'),'value',String(scene.levelCount));
  for(const id of ['levels','gradient'] as const)setProp(byId<HTMLInputElement>(id),'checked',scene[id]);
  for(const [id,value] of Object.entries(scene.overlays))setProp(byId<HTMLInputElement>(id),'checked',value);
  running=scene.running;lastTime=null;elapsedSimulation=0;pointerTarget=null;
  if(cameraRevision===setup.cameraRevision){camera.x=camera.y=.5;setZoom(1);}
  if(editorRevision===setup.editorRevision){
    selected=null;changeSelection(sources[0]?[sources[0].id]:[]);mode=scene.inspect?'inspect':'draw';panEnabled=false;
    if(scene.inspect){let score=-Infinity;const center=(n-2)/2;for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){const cell=cellAt(x,y);if(cell.code===0||cell.code===15)continue;const candidate=([5,10].includes(cell.code)?1000:0)-Math.hypot(x-center,y-center);if(candidate>score){score=candidate;selected={x,y};}}}
    setProp(byId<HTMLInputElement>('diagram'),'checked',true);for(const id of ['draw','inspect']){setAttr(id,'aria-pressed',String(id===mode));byId(id).classList.toggle('active',id===mode);}setAttr('pan','aria-pressed','false');
  }
  setText('sceneDescription',scene.description);render();scheduleAnimation();
}
async function loadScene(id:string,seed=Number(byId<HTMLInputElement>('sceneSeed').value),entering=false):Promise<void>{
  if(!entering&&experiment!=='living')return;
  try{
    const scene=createScene(id,seed);cancelCustomDraft();pickRevision++;tickGeneration++;finishStroke();
    await computeLiving({sources:scene.sources,n:id==='contour-lab'?scene.n:preferredResolution,method:scene.method,time:0,preview:'combined',view:scene.shading,mixMode:scene.mixMode,setup:{id,seed,definition:scene,editorRevision,cameraRevision,rangeAction:'auto'}},'edit',entering);
    render();
  }catch(error){setProp(byId<HTMLSelectElement>('scenePreset'),'value',currentScene);showSceneError(error);render();}
}
async function amendPendingScene(patch:Partial<SceneDefinition>,rangeAction?:SceneSetup['rangeAction']):Promise<void>{
  const setup=desiredLiving.setup;if(!setup)return;
  await computeLiving({setup:{...setup,...(rangeAction===undefined?{}:{rangeAction}),definition:{...setup.definition,...patch}}});render();
}
byId('heatPalette').innerHTML=['sequential','diverging'].map(kind=>`<optgroup label="${kind==='sequential'?'Magnitude':'Signed values'}">${fieldPalettes.filter(palette=>palette.kind===kind).map(palette=>`<option value="${palette.id}">${palette.name}</option>`).join('')}</optgroup>`).join('');
byId<HTMLSelectElement>('heatPalette').value='viridis';
byId('scenePreset').innerHTML=scenePresets.map(scene=>`<option value="${scene.id}">${scene.name}</option>`).join('');
byId('scenePreset').addEventListener('change',()=>loadScene(byId<HTMLSelectElement>('scenePreset').value));
byId('sceneSeed').addEventListener('change',()=>loadScene('random',Number(byId<HTMLInputElement>('sceneSeed').value)));
byId('randomizeScene').addEventListener('click',()=>loadScene('random',Math.floor(Math.random()*4294967296)));
const motionSettingKeys=(Object.keys(defaultMotionSettings) as (keyof MotionSettings)[]);
function syncMotionSettingsUI():void{
  for(const key of Object.keys(defaultMotionSettings) as (keyof MotionSettings)[]){
    setProp(byId<HTMLInputElement>(key),'value',String(motionSettings[key]));
    const value=motionSettings[key];setText(key+'Value',key==='activity'?`${Math.round(value*100)}%`:key==='vortexRadius'?`${Math.round(value*100)}%`:value.toFixed(1)+'×');
  }
}
for(const key of motionSettingKeys)byId(key).addEventListener('input',()=>{
  const value=Number(byId<HTMLInputElement>(key).value);if(!Number.isFinite(value))return;
  motionSettings={...motionSettings,[key]:value};syncMotionSettingsUI();void amendPendingScene({motionSettings:{...motionSettings}});render();
});
syncMotionSettingsUI();
function scheduleAnimation():void{if(!animationScheduled&&experiment==='living'&&running&&!document.hidden){animationScheduled=true;requestAnimationFrame(animate);}}
async function animate(time: number): Promise<void> {
  animationScheduled=false;if(document.hidden){lastTime=null;return;}
  const elapsed=lastTime===null?0:Math.min(.1,(time-lastTime)/1000);lastTime=time;
  if(experiment==='living'&&running&&activePointer===null&&samplesPending===0&&!document.hidden){
    elapsedSimulation=Math.min(.25,elapsedSimulation+elapsed*Number(byId<HTMLInputElement>('speed').value));
    const ticks=Math.floor(elapsedSimulation*60);
    if(ticks>0){await advance(ticks);elapsedSimulation-=ticks/60;render(false);}
  }else elapsedSimulation=0;
  updateDiagnostics();
  scheduleAnimation();
}
new ResizeObserver(()=>render()).observe(canvas);new ResizeObserver(()=>render()).observe(cellCanvas);
window.addEventListener('resize',()=>render());
document.addEventListener('visibilitychange',()=>{lastTime=null;resetFps();if(!document.hidden)scheduleAnimation();});
reset();painted={field,n,threshold:Number(threshold.value),selected};
syncViewport();setThreshold(Number(threshold.value));refreshEditor();
if((experimentControl.getAttribute('data-start')??experimentControl.value)==='living')void loadScene('droplets',1,true);
scheduleAnimation();
