import { UPNG } from './upng.js'
import { decodePNG, png } from './png.js'
import { blend, bounds, crop, extendCanvas, extensionGeometry, growMaskWithin, inpaintMask, paintSketchPixel, placeCrop, polygonMask, renderReviewLayer, solidMaskBackdrop, strokeSketch } from './pixels.js'
import { connectGeneration } from './generation.js'
import { connectCreation } from './creation.js'
import { connectImageReferences, defaultImageModel, imageModels, imageQualities, imageSizeRules, validImageSize, imageOutputEstimate, imageUsageEstimate } from './gpt-images.js'
import { connectAssistant } from './assistant.js'
import { parseImageRecipe, planRecipe, pngRecipe } from './image-recipe.js'
import { connectImageLibrary } from './image-library.js'
import { mountRecipeCopy, recipeValues } from './recipe-copy.js'
import { commandLabel, startsGeneration, validCommands } from './commands.js'
import { connectLogoOverlay } from './logo-overlay.js'
const $=id=>document.getElementById(id), view=$('view')
const states=[{size:40,amount:8,camera:{}},{size:30,amount:12,camera:{}}]
const primaryReference=states[1]
const targetCameras = { mask: states[0].camera, sketch: states[0].camera, starting: {}, live: {}, output: {}, create: {}, hires: {}, img2img: {} }
let mode=0,s=states[0],candidate,stroke,box
let canvasView='mask', camera=targetCameras.mask, liveFrame, liveRunning=false, reviewFrame
let startingFrame, startingLabel, lastExtension
const creationViews={create:{label:'Text to image'},hires:{label:'Extras'},img2img:{label:'Image to image'}}
const workflowViews={creation:'create',hires:'hires',img2img:'img2img'}
const isCreationView=()=>Object.hasOwn(creationViews,canvasView)
let uiScale = 1
let inkOpacity = .75
let sketchErase = false
let targetMaskMode='masked'
const canPaint = () => canvasView === 'mask' || canvasView === 'sketch'
const drawingSketch = () => canvasView === 'sketch'
const erasing = () => drawingSketch()?sketchErase:s.erase
// Browser UI
let output
function show(c,data,w,h){
 if(c.width!==w)c.width=w
 if(c.height!==h)c.height=h
 c.getContext('2d').putImageData(new ImageData(data,w,h),0,0)
}
function overlay(s,mode,protect=false){
 let data=s.data.slice()
 for(let i=0;i<s.mask.length;i++)if(s.mask[i]){
  let k=i*4
  data[k]=data[k]*.5+(mode||protect?127:40);data[k+1]=data[k+1]*.5+(mode||protect?90:127);data[k+2]=data[k+2]*.5+(mode||protect?35:105);data[k+3]=Math.max(150,data[k+3])
 }
 return data
}
function draw(){
 const placeholder = $('emptyView')
 const creating = isCreationView()
 $('imageRecipeButton').textContent=visibleImage()||canvasView==='live'&&reviewFrame?.recipe?'Image recipe':'Open PNG recipe'
 const render=creationViews[canvasView]
 $('saveCanvas').disabled=!visibleOutputSave()
 $('logoOverlay').disabled=$('saveCanvas').disabled
 $('clearCanvas').disabled=creating?Boolean(render.running||!(render.carry||render.frame||render.source)):Boolean(mode||!s.data||$('generation').classList.contains('generating'))
 if(creating){
  $('empty').hidden=Boolean(render.running||render.frame||render.source||render.carry)
  $('empty').innerHTML='<strong>Open an image</strong>Click here or drop a file.'
 }
 const creationLive = creating&&render.running?render.live:null
 const review = creating ? render.carry||creationLive?null:render.frame : canvasView === 'live' ? reviewFrame : null
 if(creating) $('stage').setAttribute('data-creation','')
 else $('stage').removeAttribute('data-creation')
 $('creationActions').hidden=!creating||(!render?.frame&&!render?.archiveText)
 $('runSelectedHires').hidden=canvasView!=='create'||!render?.frame||Boolean(render.carry)
 $('runSelectedHires').disabled=Boolean(render?.running||creationViews.hires.running)
 $('archiveStatus').textContent=render?.archiveText??''
 $('canvasEditActions').hidden=creating
 $('extendCanvas').hidden=Boolean(mode)
 $('extendCanvas').disabled=!s.data
 $('revertCanvas').hidden=Boolean(mode)||!lastExtension||lastExtension.extended!==s.data
 $('previewNav').hidden = !review || review.count < 2
 if (!$('previewNav').hidden) {
  const position = `${review.index+1} / ${review.count}`
  if($('previewPosition').textContent!==position)$('previewPosition').textContent=position
 }
 if (creating) {
  view.hidden = !render.frame && !render.live && !render.source && !render.carry
  placeholder.hidden = !view.hidden || !$('empty').hidden
  if (!placeholder.hidden) placeholder.textContent = render.running ?
   'Waiting for a Forge preview frame…' : (canvasView!=='create'?'Open a source image or send a result from another workflow.':'Enter a prompt in Text to Image and click Generate.')
  if(creationLive)showLiveFrame(creationLive)
  else if(render.carry)showLiveFrame(render.carry.image)
  else if (render.frame) {
   const {data,w,h}=render.frame.image
   show(view,data,w,h)
  } else if (render.live||render.source) showLiveFrame(render.live||render.source)
  return
 }
 view.hidden = !s.data || (canvasView === 'live' && !liveFrame && !reviewFrame) ||
  (canvasView === 'output' && !output) || (canvasView === 'starting' && !startingFrame)
 placeholder.hidden = !s.data || !view.hidden
 if (!placeholder.hidden) placeholder.textContent = canvasView === 'live'
  ? (liveRunning ? 'Waiting for a Forge preview frame…' : 'No Forge preview frame. Generate to start a live preview.')
  : canvasView === 'starting' ? startingLabel
  : mode?'Paint a selection to preview the reference crop.':'Paint a mask and generate or load a candidate to see the output.'
 if (view.hidden) return
 if (canvasView === 'starting') {
  const {data,w,h} = startingFrame
  show(view,data,w,h)
  return
 }
 if (canvasView === 'live') {
  if (reviewFrame) {
   const { data, w, h } = reviewFrame.image
   show(view,data,w,h)
   return
  }
  showLiveFrame(liveFrame)
  return
 }
 if (drawingSketch()) {
  const pixels = s.data.slice()
  if (s.sketch) {
   for (let i = 0; i < s.sketch.length; i++) {
    if (Boolean(s.mask[i])!==(targetMaskMode==='unmasked') && s.sketch[i]) paintSketchPixel(pixels,i*4,s.sketch[i],inkOpacity)
   }
  }
  show(view,pixels,s.w,s.h)
  return
 }
 if(canvasView==='output'){
  show(view,output,mode?box.w:s.w,mode?box.h:s.h)
  return
 }
 show(view,overlay(s,mode,!mode&&targetMaskMode==='unmasked'),s.w,s.h)
 if(mode&&box){
  let c=view.getContext('2d');c.strokeStyle='#ffcd79';c.lineWidth=Math.max(1,s.w/600);c.strokeRect(box.x,box.y,box.w,box.h)
 }
}
function showLiveFrame(frame) {
 if (view.width !== frame.naturalWidth) view.width = frame.naturalWidth
 if (view.height !== frame.naturalHeight) view.height = frame.naturalHeight
 const context = view.getContext('2d')
 context.clearRect(0,0,view.width,view.height)
 context.drawImage(frame,0,0)
}
function refresh(){
 box=s.data&&bounds(s)
 if(!$('gptImagesPane').hidden)refreshGptEditSize()
 output=box&&(mode?crop(s,box):candidate&&blend(s,candidate))

 $('save').hidden=mode?!output:!candidate||Boolean(candidate.composited)
 $('save').disabled=!output;$('save').textContent=mode?'Export crop PNG ↓':'Export blend PNG ↓'
 $('startingView').hidden = !startingFrame && canvasView !== 'starting'
 for (const name of ['mask','sketch','starting','live','output']) {
  const button = $(name+'View')
  button.setAttribute('aria-pressed', String(canvasView === name))
 }
 $('outputView').textContent=mode?'Reference crop':'Output'
 $('setting').textContent=mode?'Crop padding':candidate?.composited?'Forge mask blend':'Blend edge (inside mask)'
 const forgeBlend=!mode&&Boolean(candidate?.composited)
 $('amount').disabled=!s.data||forgeBlend
 $('amount').hidden=forgeBlend
 $('amountHelp').textContent=mode?'Adds space around the selected reference crop.':
  forgeBlend?'The generated candidate already includes Forge’s edge blend.':
  'Higher values fade the candidate into the base along the inside of the mask.'
 $('amount').value=s.amount;$('value').textContent=forgeBlend?'Applied by Forge':s.amount+' px'
 $('saveMask').disabled=!box;$('loadMask').disabled=!s.data
 $('qundo').disabled=!(drawingSketch()?s.sketchHistory:s.history)?.length
 $('qredo').disabled=!(drawingSketch()?s.sketchRedo:s.redo)?.length
 $('sketchInk').hidden=!drawingSketch()
 widthChange(s.size)
 $('qpaint').classList.toggle('active',!erasing()&&canPaint()&&!hand)
 $('qerase').classList.toggle('active',erasing()&&canPaint()&&!hand)
 for(const id of ['target','ref'])$(id).className=id===(mode?'ref':'target')?'active':''
 if(!isCreationView())$('empty').hidden=!!s.data
 if(!isCreationView())$('empty').innerHTML=mode?'<strong>Open a reference PNG</strong>Click here or drop a file to select a crop.':'<strong>Open a base PNG</strong>Click here or drop a file to begin.'
 $('liveView').textContent=reviewFrame?'Candidate preview':'Live preview'
 $('hint').textContent=isCreationView() ? (creationViews[canvasView].carry?'Image from previous workflow':creationViews[canvasView].frame?.label) || creationViews[canvasView].label+(creationViews[canvasView].running?' · Live Forge preview':'')
  : canvasView==='live' ? (reviewFrame?.label || (liveRunning?'Live Forge preview':'Last Forge preview'))+' · Forge processing area'
  : canvasView==='output' ? (mode?(box?'Reference crop · '+box.w+' × '+box.h+' px · Origin '+box.x+', '+box.y:'Reference crop'):'Final blend · '+s.w+' × '+s.h+' px')
  : canvasView==='starting' ? (startingFrame ? startingLabel + ' · Forge starting image' : '')
  : drawingSketch() ? (targetMaskMode==='unmasked'?'Paint a color guide outside the protected mask.':'Paint a color guide inside the mask.')+' Use Original + Sketch to generate from it.'
  : (mode&&s.name?s.name+' · '+s.w+' × '+s.h+' px · ' : s.data?(mode?'Drop a PNG to replace reference · ':'Drop a PNG to replace base · ')+s.w+' × '+s.h+' px · ':'')+
   (mode?'The gold outline includes crop padding.':targetMaskMode==='unmasked'?'Gold marks pixels protected from Inpaint.':'Mint marks where the candidate can replace the base.')
 draw();resizeStage()
 gptReferences.refreshMasks()
 generation.updateSize()
}
function select(n, name = 'mask'){
 mode=n;s=states[n];canvasView=n&&name!=='output'?'mask':name
 camera=n?(name==='output'?(s.outputCamera??={}):s.camera):targetCameras[name];refresh()
}
$('target').onclick=()=>select(0)
function selectReference(reference){states[1]=reference;select(1)}
$('ref').onclick=()=>selectReference(primaryReference)
for (const name of ['mask','sketch','live','output']) {
 $(name+'View').onclick=()=>{
  const slot=name==='output'||name==='mask'?mode:0
  if(states[slot].data&&!stroke&&!drag)select(slot,name)
 }
}
function widthChange(n){
 s.size=Math.max(1,Math.min(500,Math.round(n)))
 $('qsize').value=s.size
 $('qdiam').textContent=s.size+' px'
}
$('qsize').oninput=e=>widthChange(e.target.value)
$('fold').onclick=()=>{
 let closed=$('quick').className!=='fold'
 $('quick').className=closed?'fold':''
 const button=$('fold')
 button.title=closed?'Expand toolbar':'Collapse toolbar'
 button.setAttribute('aria-label',button.title)
 button.setAttribute('aria-expanded',String(!closed))
}
for(let id of ['full','fit','minus','plus'])$('q'+id).onclick=()=>$(id).onclick()
$('qredo').onclick=()=>{
 if(stroke || drag)return
 if(drawingSketch()){
  if(!s.sketchRedo?.length)return
  s.sketchHistory.push(s.sketch);s.sketch=s.sketchRedo.pop();s.sketchRevision++;refresh()
 }else if(s.redo?.length){
  s.history.push(s.mask);s.mask=s.redo.pop();s.dist=null;select(mode)
 }
}
$('amount').oninput=e=>{s.amount=+e.target.value;refresh()}
for(let id of ['paint','erase'])$('q'+id).onclick=()=>{
 if(stroke || drag)return
 if(drawingSketch())sketchErase=id==='erase'
 else s.erase=id==='erase'
 panMode(false)
 select(mode,drawingSketch()?'sketch':'mask')
}
function undo(){
 if(stroke || drag)return
 if(drawingSketch()){
  if(!s.sketchHistory?.length)return
  s.sketchRedo.push(s.sketch);s.sketch=s.sketchHistory.pop();s.sketchRevision++;refresh()
 }else if(s.history?.length){
  s.redo.push(s.mask);s.mask=s.history.pop();s.dist=null;select(mode)
 }
}
$('qundo').onclick=undo
window.onkeydown = e => {
 if (shortcutGuide.open || $('outputInspector')?.open || $('logoDialog')?.open || assistantDialog.contains?.(e.target) || $('imageLibraryDialog')?.open || $('extendCanvasDialog')?.open || e.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return
 if ((!e.ctrlKey && !e.metaKey) || e.altKey) return
 const key = e.key.toLowerCase()
 if ((key==='x'||key==='z') && typeof canvasView!=='undefined' && isCreationView()) return
 if (key === 'z') {
  e.preventDefault()
  if (e.shiftKey) $('qredo').onclick()
  else undo()
 } else if (key === 'x' && !e.shiftKey) {
  e.preventDefault()
  if(drawingSketch()){
   if(!s.sketch?.some(Boolean)||stroke||drag)return
   recordSketch()
   s.sketch.fill(0)
   refresh()
  }else clearMask()
 }
}
function applyMask(state, mask) {
 state.history.push(state.mask)
 if (state.history.length > 20) state.history.shift()
 state.mask = mask
 state.redo = []
 state.dist = null
}
function clearMask() {
 if (!s.mask?.includes(1) || stroke || drag) return
 applyMask(s,new Uint8Array(s.mask.length))
 select(mode)
}
function clearSketch(){
 if(!drawingSketch())select(0,'sketch')
 if(!s.sketch?.some(Boolean)||stroke||drag)return
 recordSketch()
 s.sketch.fill(0)
 refresh()
}
function recordSketch(){
 s.sketch ??= new Uint32Array(s.mask.length)
 s.sketchHistory ??= []
 s.sketchHistory.push(s.sketch.slice())
 if(s.sketchHistory.length>8)s.sketchHistory.shift()
 s.sketchRedo=[]
 s.sketchRevision=(s.sketchRevision ?? 0)+1
}
function currentSketchBrush(){
 return {size:states[0].size,tool:$('sketchTool').value,softness:Number($('sketchSoftness').value)/100,
  color:Number.parseInt($('sketchColor').value.slice(1),16),erase:sketchErase,
  opacity:Number($('sketchOpacity').value)/100,pressureEnabled:$('sketchPressure').checked}
}
const sketchBrushKey = 'patchbrush-sketch-brush'
function updateSketchBrush() {
 const tool = $('sketchTool').value
 $('sketchColor').disabled = tool === 'smudge'
 $('sketchSoftnessValue').textContent = $('sketchSoftness').value + '%'
 $('sketchOpacityValue').textContent = $('sketchOpacity').value + '%'
}
try {
 const saved = JSON.parse(localStorage.getItem(sketchBrushKey))
 if (['solid','spray','smudge'].includes(saved?.tool)) $('sketchTool').value=saved.tool
 if (Number.isInteger(saved?.softness)&&saved.softness>=0&&saved.softness<=100) $('sketchSoftness').value=saved.softness
 if(Number.isInteger(saved?.opacity)&&saved.opacity>=0&&saved.opacity<=100)$('sketchOpacity').value=saved.opacity
 if(typeof saved?.pressure==='boolean')$('sketchPressure').checked=saved.pressure
 if (/^#[a-f0-9]{6}$/i.test(saved?.color ?? '')) $('sketchColor').value=saved.color
} catch { /* Storage is optional. */ }
updateSketchBrush()
for(const id of ['sketchTool','sketchColor','sketchSoftness','sketchOpacity','sketchPressure']){
 $(id).oninput=()=>{
  updateSketchBrush()
  if(id==='sketchTool'&&drawingSketch()&&!stroke&&!drag){sketchErase=false;panMode(false);refresh()}
  try {
   localStorage.setItem(sketchBrushKey,JSON.stringify({
    tool:$('sketchTool').value, softness:Number($('sketchSoftness').value), color:$('sketchColor').value,
    opacity:Number($('sketchOpacity').value),pressure:$('sketchPressure').checked,
   }))
  } catch { /* Storage is optional. */ }
 }
}
function move(e){
 if(drag&&drag.id===e.pointerId){if(!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<=4)return;drag.moved=true;camera.autoFit=false;camera.dx=drag.dx+(e.clientX-drag.x)/uiScale;camera.dy=drag.dy+(e.clientY-drag.y)/uiScale;layout();return}
 if(!stroke&&(space||hand))return
 if(!canPaint()||!s.data)return
 let r=view.getBoundingClientRect(),g=$('stage').getBoundingClientRect(),d=s.size*r.width/s.w/uiScale
 $('ring').hidden=false
 Object.assign($('ring').style,{width:d+'px',height:d+'px',left:(e.clientX-g.left)/uiScale-d/2+'px',top:(e.clientY-g.top)/uiScale-d/2+'px'})
 if(!stroke||stroke.id!==e.pointerId)return
 let x=Math.floor((e.clientX-r.left)*s.w/r.width),y=Math.floor((e.clientY-r.top)*s.h/r.height)
 const a=stroke.x??x,b=stroke.y??y
 if(stroke.sketch){
  const pressure=stroke.brush.pressureEnabled&&e.pointerType==='pen'&&Number.isFinite(e.pressure)?e.pressure:1
  strokeSketch(stroke.sketchState,{x:a,y:b,pressure:stroke.pressure??pressure},{x,y,pressure},stroke.brush)
  stroke.pressure=pressure
 }else {
  const n=Math.max(1,Math.abs(x-a),Math.abs(y-b)),rad=s.size/2
  for(let j=1;j<=n;j++){
   let shift=s.size%2?0:0.5,cx=Math.round(a+(x-a)*j/n)+shift,cy=Math.round(b+(y-b)*j/n)+shift
   for(let py=Math.max(0,Math.ceil(cy-rad));py<=Math.min(s.h-1,cy+rad);py++)
    for(let px=Math.max(0,Math.ceil(cx-rad));px<=Math.min(s.w-1,cx+rad);px++)
     if((px-cx)**2+(py-cy)**2<rad**2)s.mask[py*s.w+px]=s.erase?0:1
  }
 }
 stroke.x=x;stroke.y=y
 if(!stroke.sketch)s.dist=null
 draw()
}
view.onpointerdown=e=>{
 document.activeElement?.blur?.()
 if(stroke||drag||![0,2].includes(e.button))return
 if(e.button===2||hand||space||!canPaint()){$('ring').hidden=true;view.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY,dx:camera.dx,dy:camera.dy};return}
 if(drawingSketch()&&!s.mask.includes(targetMaskMode==='unmasked'?0:1))return
 view.setPointerCapture(e.pointerId);stroke={id:e.pointerId,sketch:drawingSketch()}
 if(stroke.sketch){
  recordSketch()
  stroke.brush={...currentSketchBrush(),strokeCoverage:new Map()}
  stroke.sketchState={...s,mask:inpaintMask(s.mask,targetMaskMode)}
 }else{
  s.redo=[];s.history.push(s.mask.slice());if(s.history.length>20)s.history.shift()
 }
 move(e)
}
view.onpointermove=move
view.onpointerleave=()=>$('ring').hidden=true
view.onlostpointercapture=e=>{finishPan(e);if(stroke?.id===e.pointerId){stroke=null;refresh()}}
const stage=$('stage')
let hand=false,drag,space=false
function layout(factor=1,ax=0,ay=0,absolute){
 $('ring').hidden=true
 if(view.hidden){$('percent').textContent='—';return}
 const W=stage.clientWidth,H=stage.clientHeight,fit=Math.min(W*uiScale/view.width,H*uiScale/view.height,expanded||camera.autoFit?32:1)
 if(!camera.zoom)camera.autoFit=true
 if(factor!==1||absolute!==undefined)camera.autoFit=false
 let old=camera.zoom||fit,z=Math.min(32,Math.max(Math.min(fit,.05),absolute??old*factor))
 function offset(pos,anchor,image,viewport){
  let m=(viewport+image)/2-Math.min(48,image/2,viewport/2)
  return Math.max(-m,Math.min(m,anchor+((pos||0)-anchor)*z/old))
 }
 const w=view.width*z/uiScale,h=view.height*z/uiScale
 camera.dx=offset(camera.dx,ax,w,W);camera.dy=offset(camera.dy,ay,h,H)
 camera.zoom=z
 Object.assign(view.style,{width:w+'px',height:h+'px',left:(W-w)/2+camera.dx+'px',top:(H-h)/2+camera.dy+'px',cursor:hand||!canPaint()||space?'grab':'crosshair',imageRendering:z>=2?'pixelated':'auto'})
 $('percent').textContent=+(z*100).toFixed(1)+'%'
}
function fitView(){camera.autoFit=true;camera.zoom=camera.dx=camera.dy=0;layout()}
$('fit').onclick=fitView
$('actual').onclick=()=>layout(1,0,0,1)
$('plus').onclick=()=>layout(1.25)
$('minus').onclick=()=>layout(.8)
function panMode(v){hand=v;$('qpaint').classList.toggle('active',!erasing()&&canPaint()&&!hand);$('qerase').classList.toggle('active',erasing()&&canPaint()&&!hand);$('hand').className=v?'active':'';layout()}
$('hand').onclick=()=>panMode(!hand)
let lastPan=0
stage.oncontextmenu=e=>{
 e.preventDefault()
 if(drag?.moved||Date.now()-lastPan<250)return
 const save=visibleOutputSave()
 if(save)openOutputMenu(e,save)
}
stage.onpointerdown=e=>{
 if(e.button!==2||view.hidden||drag||stroke||e.target.closest('#quick'))return
 stage.setPointerCapture(e.pointerId)
 drag={id:e.pointerId,x:e.clientX,y:e.clientY,dx:camera.dx,dy:camera.dy}
}
stage.onpointermove=e=>{if(drag&&e.target===stage)move(e)}
function finishPan(e){if(drag?.id===e.pointerId){if(drag.moved)lastPan=Date.now();drag=null}}
stage.onlostpointercapture=finishPan
stage.onwheel=e=>{
 if(e.altKey)return
 if(e.ctrlKey||e.metaKey){
  if(isCreationView())return
  e.preventDefault()
  if(!e.deltaY||drag||stroke)return
  let step=Math.max(1,Math.round(s.size*.1))
  widthChange(s.size-Math.sign(e.deltaY)*step)
  if(e.target===view)move(e)
  return
 }
 if(view.hidden||stroke||drag||!e.deltaY)return
 const cards=$('editorCards')
 const scroller=getComputedStyle(cards).overflowY==='auto'?cards:document.scrollingElement
 if(!expanded&&e.target!==view&&scroller.scrollHeight>scroller.clientHeight)return
 e.preventDefault()
 let r=stage.getBoundingClientRect()
 layout(e.deltaY<0?1.2:1/1.2,(e.clientX-r.left-r.width/2)/uiScale,(e.clientY-r.top-r.height/2)/uiScale)
}
const editorCards=$('editorCards')
editorCards.addEventListener('wheel',event=>{
 if(event.defaultPrevented||event.ctrlKey||event.metaKey||!event.deltaY)return
 if(getComputedStyle(editorCards).overflowY!=='auto'||editorCards.scrollHeight<=editorCards.clientHeight)return
 for(let node=event.target;node&&node!==editorCards;node=node.parentElement){
  if(!/^(auto|scroll)$/.test(getComputedStyle(node).overflowY))continue
  if(event.deltaY<0?node.scrollTop>1:node.scrollHeight-node.clientHeight-node.scrollTop>1)return
 }
 const scale=event.deltaMode===1?16:event.deltaMode===2?editorCards.clientHeight:1
 event.preventDefault()
 editorCards.scrollTop+=event.deltaY*scale
},{passive:false})
const desk=$('desk')
const workspace=$('workspace')
const shortcutGuide=$('shortcutGuide')
const assistantDialog=$('assistantDialog')
$('shortcutsButton').onclick=()=>shortcutGuide.showModal()
let expanded=false,clean=false
function resizeStage(){if(camera.autoFit)fitView();else layout()}
function screenState(on,hide=false){
 expanded=on;clean=on&&hide
 desk.className=on?(clean?'wide clean':'wide'):''
 document.body.style.overflow=on?'hidden':''
 $('full').textContent=on?'Exit full screen (F)':'Canvas full screen (F)'
 $('qfull').title=$('full').textContent
 $('qfull').setAttribute('aria-label',$('qfull').title)
 $('qfull').setAttribute('aria-pressed',String(on))
 $('focusMode').hidden=!on
 $('restore').hidden=!clean
 resizeStage()
}
async function fullscreen(){
 if(expanded){
  if(document.fullscreenElement===workspace)await document.exitFullscreen()
  screenState(false)
 }else{
  screenState(true)
  try{await workspace.requestFullscreen()}catch{/* Keep the viewport-sized canvas workspace. */}
 }
}
document.addEventListener('fullscreenchange',()=>screenState(document.fullscreenElement===workspace,clean))
$('full').onclick=fullscreen
$('focusMode').onclick=()=>screenState(true,true)
$('restore').onclick=()=>screenState(true)
new ResizeObserver(resizeStage).observe(stage)

const uiSize = $('uiScale')
const layoutKey = 'patchbrush-layout-v1'
let savedLayout = {}
try {
 const stored = JSON.parse(localStorage.getItem(layoutKey))
 if (stored && typeof stored === 'object' && !Array.isArray(stored)) savedLayout = stored
} catch { /* Storage is optional. */ }
const layoutRefits = []
function fitDefaultCards() {
 if (!workspace.getClientRects().length || desk.classList.contains('wide')) return
 const cards = $('editorCards')
 const top = cards.getClientRects().length ? cards.getBoundingClientRect().top : workspace.getBoundingClientRect().top + window.scrollY
 const available = cards.getClientRects().length ? cards.clientHeight : (window.innerHeight - top) / uiScale
 const height = Math.max(440, Math.floor(available))
 desk.style.setProperty('--default-card-height', height + 'px')
}
function saveLayout() {
 try { localStorage.setItem(layoutKey,JSON.stringify(savedLayout)) } catch { /* Storage is optional. */ }
}
function updateUiLayout() {
 const width = window.innerWidth / uiScale
 const height = window.innerHeight / uiScale
 document.body.classList.toggle('narrow-ui', width <= 760)
 document.body.classList.toggle('compact-ui', width <= 600)
 document.body.classList.toggle('short-ui', height <= 620)
 document.body.style.setProperty('--ui-viewport-width', width + 'px')
 document.body.style.setProperty('--ui-viewport-height', height + 'px')
 fitDefaultCards()
 for (const refit of layoutRefits) refit()
}
function applyUiSize() {
 uiScale = Number(uiSize.value) / 100
 document.body.style.zoom = uiScale
 updateUiLayout()
 resizeStage()
}
try {
 const saved = localStorage.getItem('patchbrush-ui-size')
 if (Array.from(uiSize.options).some(option => option.value === saved)) uiSize.value = saved
} catch { /* Storage is optional. */ }
uiSize.onchange = () => {
 applyUiSize()
 try { localStorage.setItem('patchbrush-ui-size', uiSize.value) } catch { /* Storage is optional. */ }
}
window.addEventListener('resize', updateUiLayout)
applyUiSize()
const defaultCardObserver = new ResizeObserver(fitDefaultCards)
for (const element of [desk, assistantDialog, document.querySelector('body > header'), $('files'), $('msg')]) {
 if (element) defaultCardObserver.observe(element)
}

function resizeHandle(id, { measure, limit, startAt, coordinate, property, direction, keys, observed }) {
 const handle = $(id)
 const vertical = coordinate === 'clientY'
 const scrollableResize=id==='canvasResize'||id==='settingsResize'
 const dimension = () => (vertical ? window.innerHeight : window.innerWidth) / uiScale
 let pointer,scrollFrame

 function updateRange() {
  handle.setAttribute('aria-valuemin', startAt)
  handle.setAttribute('aria-valuemax', limit())
  handle.setAttribute('aria-valuenow', measure())
 }
 function setSize(size) {
  const value = Math.round(Math.max(startAt, Math.min(limit(), size)))
  desk.style.setProperty(property, value + 'px')
  return value
 }
 function rememberSize(size) {
  savedLayout[id] = size / dimension()
  saveLayout()
 }
 function resetSize() {
  desk.style.removeProperty(property)
  delete savedLayout[id]
  saveLayout()
 }
 handle.ondblclick = resetSize
 handle.onpointerdown = e => {
  if (e.button !== 0 || pointer) return
  handle.setPointerCapture(e.pointerId)
  pointer = { id: e.pointerId, start: e[coordinate], size: measure() }
  if(scrollableResize){
   const cards=$('editorCards')
   pointer.scroller=getComputedStyle(cards).overflowY==='auto'?cards:document.scrollingElement
   pointer.startScroll=pointer.scroller.scrollTop
  }
  handle.classList.add('dragging')
 }
 const resizeDirection=()=>typeof direction==='function'?direction():direction
 function sizeFromPointer(){
  const scrolled=pointer.scroller?pointer.scroller.scrollTop-pointer.startScroll:0
  pointer.changed=setSize(pointer.size+resizeDirection()*((pointer.position-pointer.start)/uiScale+scrolled))
 }
 function autoScrollResize(){
  scrollFrame=null
  const scroller=pointer?.scroller
  if(!scroller)return
  const bottom=scroller===document.scrollingElement?window.innerHeight:Math.min(window.innerHeight,scroller.getBoundingClientRect().bottom)
  const speed=Math.min(28,Math.ceil((pointer.position-bottom+42)/2))
  if(speed<=0)return
  const previous=scroller.scrollTop
  scroller.scrollTop+=speed
  if(scroller.scrollTop!==previous){sizeFromPointer();scrollFrame=requestAnimationFrame(autoScrollResize)}
 }
 handle.onpointermove = e => {
  if (pointer?.id !== e.pointerId) return
  pointer.position=e[coordinate]
  sizeFromPointer()
  if(pointer.scroller&&!scrollFrame)scrollFrame=requestAnimationFrame(autoScrollResize)
 }
 handle.onlostpointercapture = () => {
  if (pointer?.changed !== undefined) rememberSize(pointer.changed)
  pointer = null
  if(scrollFrame)cancelAnimationFrame(scrollFrame)
  scrollFrame=null
  handle.classList.remove('dragging')
 }
 handle.onkeydown = e => {
  if (e.key === 'Home') {
   e.preventDefault()
   resetSize()
   return
  }
  if (!keys.includes(e.key)) return
  e.preventDefault()
  const step = e.shiftKey ? 64 : 16
  rememberSize(setSize(measure() + resizeDirection() * (e.key === keys[0] ? -step : step)))
 }
 const refit = () => {
  const proportion = savedLayout[id]
  if (!pointer && Number.isFinite(proportion) && proportion > 0) {
   setSize(proportion * dimension())
  }
 }
 layoutRefits.push(refit)
 refit()
 new ResizeObserver(updateRange).observe(observed)
 return {set:size=>rememberSize(setSize(size)),reset:resetSize}
}

const sidebarResize = resizeHandle('sidebarResize', {
 measure: () => $('sidebar').offsetWidth, limit: () => Math.floor((desk.clientWidth - 14) * .48),
 startAt: 230, coordinate: 'clientX', property: '--sidebar-size', direction: -1,
 keys: ['ArrowLeft', 'ArrowRight'], observed: $('sidebar'),
})
const canvasResize = resizeHandle('canvasResize', {
 measure: () => stage.clientHeight, limit: () => 100000,
 startAt: 220, coordinate: 'clientY', property: '--canvas-height', direction: 1,
 keys: ['ArrowUp', 'ArrowDown'], observed: stage,
})

resizeHandle('settingsResize', {
 measure:()=> $('sidebar').offsetHeight,limit:()=>100000,startAt:330,coordinate:'clientY',
 property:'--settings-height',direction:1,keys:['ArrowUp','ArrowDown'],observed:$('sidebar'),
})
const assistantResize=resizeHandle('assistantResize',{
 measure:()=>assistantDialog.offsetHeight,limit:()=>Math.max(225,Math.min(680,window.innerHeight*.75/uiScale,
  document.body.classList.contains('narrow-ui')||document.body.classList.contains('short-ui')?680:window.innerHeight/uiScale-310)),
 startAt:225,coordinate:'clientY',property:'--assistant-height',
 direction:()=>assistantDialog.getAttribute('data-position')==='bottom'?-1:1,
 keys:['ArrowUp','ArrowDown'],observed:assistantDialog,
})

resizeHandle('assistantSideResize',{
 measure:()=>assistantDialog.offsetWidth,limit:()=>Math.floor(desk.clientWidth*.48),
 startAt:250,coordinate:'clientX',property:'--assistant-width',
 direction:()=>assistantDialog.getAttribute('data-position')==='left'?1:-1,
 keys:['ArrowLeft','ArrowRight'],observed:assistantDialog,
})

function shortcuts(e){
 if (e.defaultPrevented || $('outputInspector')?.open || $('logoDialog')?.open || $('gptAlignDialog')?.open || shortcutGuide.open || assistantDialog.contains?.(e.target) || $('imageLibraryDialog')?.open || $('extendCanvasDialog')?.open) return
 const k=e.key.toLowerCase()
 if(k==='escape'&&expanded&&!document.fullscreenElement){screenState(false);return}
 if(e.ctrlKey||e.metaKey||e.altKey||e.target.isContentEditable||['TEXTAREA','SELECT'].includes(e.target.tagName)||e.target.tagName==='INPUT'&&e.target.type!=='range'||stroke||drag)return
 if(k.startsWith('arrow')&&e.target.type==='range')return
 if((k==='arrowleft'||k==='arrowright')&&!e.shiftKey&&((canvasView==='live'&&reviewFrame)||(isCreationView()&&!creationViews[canvasView].carry&&creationViews[canvasView].frame))){
  e.preventDefault()
  stepCanvasCandidate(k==='arrowleft'?-1:1)
  return
 }
 const step=e.shiftKey?200:50
 function shift(x,y){if(!view.hidden){camera.autoFit=false;camera.dx+=x*step;camera.dy+=y*step;layout()}}
 const actions={
  '+':()=>layout(1.25),'=':()=>layout(1.25),'-':()=>layout(.8),'_':()=>layout(.8),
  '0':fitView,'1':()=>layout(1,0,0,1),
  arrowleft:()=>shift(1,0),arrowright:()=>shift(-1,0),
  arrowup:()=>shift(0,1),arrowdown:()=>shift(0,-1),
  h:()=>panMode(!hand),f:fullscreen,
  t:()=>{if(expanded)screenState(true,!clean)},
  ' ':()=>{space=true;layout()}
 }
 if(!Object.hasOwn(actions,k))return
 if(k===' '&&e.target.tagName==='BUTTON'&&e.target.matches(':focus-visible'))return
 e.preventDefault()
 if(!e.repeat||!['f','t','h',' '].includes(k))actions[k]()
}
window.addEventListener('keydown',shortcuts)
function releaseSpace(){
 if(space){space=false;layout()}
}
assistantDialog.addEventListener('focusin',releaseSpace)
window.addEventListener('keyup',e=>{if(e.code==='Space')releaseSpace()})
window.addEventListener('blur',()=>{space=false;layout()})
function controlSections(){
 return Array.from($('sidebar').querySelectorAll('details')).filter(section=>!section.closest('[hidden]'))
}
$('collapseSections').onclick=()=>{for(const section of controlSections())section.open=false}
$('expandSections').onclick=()=>{for(const section of controlSections())section.open=true}
function placeSectionActions(pane){
 const actions=$('sectionActions')
 pane.querySelector('[data-section-toolbar]')?.append(actions)
 actions.hidden=!controlSections().length
}
function tab(id, checkForge = true) {
 if(Object.hasOwn(workflowViews,id)&&(stroke||drag))return
 for (const [button, pane] of [['chat','chatPane'], ['gptImages','gptImagesPane'], ['generation','generationPane'], ['creation','creationPane'], ['hires','hiresPane'], ['img2img','img2imgPane'], ['appSettings','appSettingsPane']]) {
  $(pane).hidden = button !== id
  $(button).classList.toggle('active', button === id)
 }
 if(Object.hasOwn(workflowViews,id)){
  const view=workflowViews[id]
  select(0,view)
  getCreation(view).prepare()
 }else if(isCreationView()&&id==='generation')select(0)
 if(id==='gptImages'){
  refreshGptEditSize()
  checkSunburst()
  assistant.open(false)
 }
 $('gptImageActions').hidden=id!=='gptImages'
 placeSectionActions($(id+'Pane'))
 assistant.refreshContext()
 if(id==='appSettings')openLocalConfig()
 if (id === 'generation') {
  generation.updateSize()
  if(checkForge)generation.check()
 }
}
for(const id of ['chat','gptImages','generation','creation','hires','img2img','appSettings'])$(id).onclick=()=>navigateWorkflow(id)
function note(msg){$('status').textContent=msg}
const gptReferences=connectImageReferences($('gptReferences'),{
 edit:editGptReference,openPrimary:()=>selectReference(primaryReference),replacePrimary:()=>slots[1].input.click(),
 remove(reference){if(states[1]===reference.state)selectReference(primaryReference)},
})
async function editGptReference(reference){
 if(stroke||drag)return
 try{
  if(!reference.state){
   const bitmap=await createImageBitmap(reference.file)
   try{
    const w=bitmap.width,h=bitmap.height
    if(w*h>32_000_000)throw Error('Choose a reference smaller than 32 megapixels.')
    const canvas=document.createElement('canvas')
    canvas.width=w;canvas.height=h
    const context=canvas.getContext('2d')
    context.drawImage(bitmap,0,0)
    reference.state={name:reference.name,file:reference.file,w,h,data:context.getImageData(0,0,w,h).data,
     mask:new Uint8Array(w*h),size:30,amount:12,history:[],redo:[],erase:false,camera:{}}
   }finally{bitmap.close()}
  }
  if(!stroke&&!drag&&gptReferences.list().includes(reference))selectReference(reference.state)
 }catch(error){fileError(error.message)}
}
const gptIntent=$('gptImageIntent'),gptScope=$('gptEditScope'),gptPadding=$('gptPadding')
let preparedGptCrop
function gptRegion(target){
 if(!target.data||!gptPadding.validity?.valid||gptPadding.value==='')return null
 return bounds({...target,amount:gptPadding.valueAsNumber})
}
function refreshGptEditSize(){
 const target=states[0],cropping=gptScope.value==='crop'
 const region=cropping?gptRegion(target):target.data?target:null
 const size=image=>image.w+' × '+image.h+' px'
 $('gptTargetDimensions').hidden=gptIntent.value==='create'
 $('gptTargetDimensions').textContent=!target.data?'Target input: no image loaded':gptIntent.value==='edit'&&cropping?
  'Original target: '+size(target)+' · Crop to send: '+(region?size(region):'paint a mask to calculate'):
  'Target input: '+size(target)
 $('gptPaddingLabel').hidden=!cropping
 $('gptEditSize').textContent=region?region.w+' × '+region.h+' px':cropping?'Load a target and paint a mask to prepare a crop.':'Load a target image.'
 updateImageSize()
}
gptScope.onchange=refreshGptIntent
gptPadding.oninput=refreshGptEditSize
function refreshGptIntent(){
 const creating=gptIntent.value==='create',inpainting=gptIntent.value==='edit'
 const match=sizeSelect.querySelector('[value=match]')
 if(!creating&&match.hidden)sizeSelect.value='match'
 else if(creating&&sizeSelect.value==='match')sizeSelect.value='auto'
 match.hidden=match.disabled=creating
 $('gptEditInputs').hidden=!inpainting
 $('gptImagesPane').setAttribute('data-sunburst-mode',gptIntent.value)
 $('sunburstModeHint').textContent=creating?'Generate a new image from your prompt. References are optional.':inpainting?'Paint a mask over the part of the target you want to change.':'Edit the entire target image. References are optional.'
 $('gptCandidateHint').hidden=!inpainting
 refreshGptEditSize()
 $('gptCandidateHint').textContent=creating?'Open the returned PNG in Inpaint or Image to image to keep working.':gptScope.value==='crop'?'Save the edit image and guide, then load the returned crop under Edited candidate to align it.':'Load the returned PNG under Edited candidate to align it to the full image.'
}
gptIntent.onchange=()=>{
 refreshGptIntent()
 if(sunburstConfigured&&!sunburstRunning)sunburstStatus.textContent=''
}
async function downloadPNG(data,w,h,name,recipe){
 try{
 return await saveOutputImage({data,w,h,recipe},'patchbrush-'+name)
 }catch(e){$('msg').textContent='PNG export failed. '+e.message}
}
function uniqueOutputName(name){
 return name.replace(/\.png$/i,'')+'-'+crypto.randomUUID()+'.png'
}
async function saveOutputImage(image,name,chooseLocation=true){
 const suggestedName=uniqueOutputName(name)
 let handle
 if(chooseLocation&&typeof window.showSaveFilePicker==='function'){
  try{
   handle=await window.showSaveFilePicker({
    id:'patchbrush-image-output',suggestedName,
    types:[{description:'PNG image',accept:{'image/png':['.png']}}],
   })
  }catch(error){
   if(error.name==='AbortError')return false
   throw error
  }
 }
 const source=typeof image==='function'?image():image
 const blob=source instanceof File?source:await png(source.data,source.w,source.h,source.recipe)
 if(!handle){downloadBlob(blob,suggestedName);return true}
 const writable=await handle.createWritable()
 try{
  await writable.write(blob)
  await writable.close()
  return true
 }catch(error){
  await writable.abort().catch(()=>{})
  throw error
 }
}
function visibleOutputSave(save=saveOutputImage){
 if(isCreationView()){
  const render=creationViews[canvasView],file=!render.carry&&!render.running&&render.frame&&render.controller.visibleFile()
  if(file)return choose=>save(file,file.name,choose)
  if(render.running)return
  const source=render.carry?.image??render.source
  if(source)return choose=>save(()=>{
   const canvas=document.createElement('canvas')
   canvas.width=source.naturalWidth;canvas.height=source.naturalHeight
   const context=canvas.getContext('2d')
   context.drawImage(source,0,0)
   return {w:canvas.width,h:canvas.height,data:context.getImageData(0,0,canvas.width,canvas.height).data}
  },'patchbrush-source',choose)
  return
 }
 if(!mode&&canvasView==='live'&&reviewFrame?.composite){
  const {composite,recipe}=reviewFrame
  return choose=>save(()=>({...composite(),recipe}),'patchbrush-inpaint',choose)
 }
 if(canvasView==='output'&&output){
  const image={data:output,w:mode?box.w:s.w,h:mode?box.h:s.h,recipe:mode?undefined:candidate?.recipe}
  return choose=>save(image,mode?'patchbrush-reference-crop':'patchbrush-inpaint',choose)
 }
 if(canvasView==='starting'&&startingFrame)return choose=>save(startingFrame,'patchbrush-starting-image',choose)
 if(canPaint()&&s.data)return choose=>save(s,mode?'patchbrush-reference':'patchbrush-target',choose)
}
$('saveCanvas').onclick=()=>visibleOutputSave()?.(true).catch(error=>fileError(error.message))
const openLogoOverlay=connectLogoOverlay($('logoDialog'),saveOutputImage)
$('logoOverlay').onclick=()=>{
 const view=canvasView,render=creationViews[view],target=states[0],base=target.data
 const frame=render?.frame,carry=render?.carry,source=render?.source
 const recipe=render&&!carry?render.controller?.visibleRecipe():undefined
 const apply=mode?null:async image=>{
  if(canvasView!==view||mode||stroke||drag||$('tabs').querySelector('[data-generating]')||
     (render?(render.frame!==frame||render.carry!==carry||render.source!==source):target.data!==base))
   throw Error('The canvas changed. Reopen Overlay logo on the image you want to edit.')
  if(!render){
   generation.clearReview()
   applyResultToTarget({...image,composited:true},'Logo applied')
   return
  }
  const file=await imageFile(image)
  const workflow=view==='create'?'txt2img':view
  if(!await openLibraryImage(file,workflow))throw Error('Could not apply the logo to the canvas.')
  render.archiveText='Logo applied to the canvas.'
  draw()
 }
 visibleOutputSave(image=>openLogoOverlay(image,apply,recipe))?.()
}
const outputMenu=$('outputContext')
function openOutputMenu(event,save,host=document.body){
 host.append(outputMenu)
 outputMenu.hidden=false
 const {offsetWidth,offsetHeight}=outputMenu
 outputMenu.style.left=Math.max(0,Math.min(event.clientX/uiScale,window.innerWidth/uiScale-offsetWidth))+'px'
 outputMenu.style.top=Math.max(0,Math.min(event.clientY/uiScale,window.innerHeight/uiScale-offsetHeight))+'px'
 $('contextSave').onclick=()=>{
  outputMenu.hidden=true
  save(true).catch(error=>fileError(error.message))
 }
 $('contextSave').focus()
}
document.addEventListener('pointerdown',event=>{
 if(!outputMenu.hidden&&!outputMenu.contains(event.target))outputMenu.hidden=true
})
document.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&!outputMenu.hidden){
  outputMenu.hidden=true
  event.preventDefault()
 }
})
function downloadBlob(blob,name){
 const link=document.createElement('a')
 link.href=URL.createObjectURL(blob)
 link.download=name
 link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
async function saveGptEditImage(guide){
 const target=states[0]
 if(!target.data)return note('Load a target image first.')
 const cropping=gptScope.value==='crop',region=cropping?gptRegion(target):null
 if(cropping&&!region)return note('Paint a target mask and enter valid context padding.')
 if(guide&&!target.mask.includes(1))return note('Paint a target mask first.')
 const source=guide?{...target,data:overlay(target,false)}:target
 const snapshot=region?{region,data:target.data,mask:target.mask.slice()}:null
 if(region){
  const saved=await downloadPNG(crop(source,region),region.w,region.h,guide?'edit-crop-guide':'edit-crop')
  if(saved)preparedGptCrop=snapshot
 }else return downloadPNG(source.data,source.w,source.h,guide?'guide':'edit-image')
}
$('guide').onclick=()=>saveGptEditImage(true)
$('gptEditSource').onclick=()=>saveGptEditImage(false)

let chatService=null
let sunburstConfigured=false,sunburstRunning=false,sunburstResult
const sunburstStatus=$('sunburstStatus')
function updateServiceStatus(){
 const services=[chatService==='plan'?'ChatGPT plan':chatService==='api'?'GPT chat API':null,sunburstConfigured?'OpenAI Images API':null].filter(Boolean)
 $('serviceStatus').textContent='●  '+(services.join(' · ')||'Local only')
}
const imageModel=$('imageModel'),qualitySelect=$('sunburstQuality'),complexitySelect=$('imageComplexity')
const backgroundSelect=$('imageBackground')
const sizeSelect=$('imageSize'),widthInput=$('imageWidth'),heightInput=$('imageHeight')
function matchImageSize(){
 const target=states[0]
 if(!target.data||gptIntent.value==='create')return null
 const input=gptIntent.value==='edit'&&gptScope.value==='crop'?gptRegion(target):target
 return input?input.w+'x'+input.h:null
}
function sizeValue(){
 if(sizeSelect.value==='custom')return widthInput.value+'x'+heightInput.value
 if(sizeSelect.value==='match'){
  const match=matchImageSize()
  return validImageSize(match)?match:'auto'
 }
 return sizeSelect.value||'auto'
}
const formatImageCost=usd=>usd.toLocaleString('en-US',{style:'currency',currency:'USD',minimumFractionDigits:usd<.01?4:3,maximumFractionDigits:usd<.01?4:3})
function updateImageEstimate(size){
 const estimate=imageOutputEstimate(imageModel.value,size,qualitySelect.value)
 $('sunburstEstimate').textContent=estimate?(estimate.example?'1024 × 1024 output example (selected size cost unknown): ':'Estimated output cost: ')+estimate.usd.map(formatImageCost).join('–')+' USD · '+
  estimate.tokens.map(count=>count.toLocaleString()).join('–')+' image tokens. Input costs are additional.':
  'Select a valid size and quality to estimate image output cost.'
}
function renderImageUsage(usage){
 const counts=imageUsageEstimate(usage)
 const items=counts&&[[counts.text,'text input'],[counts.images,'image input'],[counts.output,'image output'],[counts.total,'total']]
 $('sunburstUsage').textContent=counts?
  [counts.usd===null?'Cost unavailable':'Estimated cost from reported usage: '+formatImageCost(counts.usd)+' USD',
   ...items.filter(([count])=>Number.isSafeInteger(count)&&count>=0).map(([count,label])=>count.toLocaleString()+' '+label+' tokens')].join(' · '):
  'OpenAI did not report token usage for this result.'
}
function updateImageSize(){
 const custom=sizeSelect.value==='custom',size=sizeValue()
 $('imageCustomSize').hidden=!custom
 widthInput.disabled=heightInput.disabled=!custom
 const experimental=imageModels[imageModel.value]?.experimentalLarge&&size!=='auto'&&
  size.split('x').map(Number).reduce((width,height)=>width*height)>2560*1440
 const matching=sizeSelect.value==='match',match=matching?matchImageSize():null
 const dimensions=value=>value.replace('x',' × ')+' px'
 const largeSizeHint='This size is experimental on GPT Image 2.5. Use GPT Image 2.6 for large outputs.'
 $('imageSizeHint').textContent=!validImageSize(size)?imageSizeRules:
  matching&&!match?'Load the edit input to check whether its dimensions can be matched.':
  matching&&size==='auto'?'Sunburst cannot be asked for exactly '+dimensions(match)+' at this size. It will choose the output dimensions automatically.':
  matching?'Requesting '+dimensions(size)+' to match the edit input.'+(experimental?' '+largeSizeHint:''):
  experimental?largeSizeHint:custom?dimensions(size):''
 updateImageEstimate(size)
 $('sunburstRun').disabled=!sunburstConfigured||sunburstRunning||!validImageSize(size)
}
function updateImageModel(){
 const model=imageModels[imageModel.value]
 const previous=qualitySelect.value
 const qualities=imageQualities(imageModel.value)
 const labels={auto:'Auto',low:'Low',medium:'Medium',high:'High',xhigh:'Extra high',max:'Maximum'}
 qualitySelect.replaceChildren(...qualities.map(value=>new Option(labels[value],value)))
 qualitySelect.value=qualities.includes(previous)?previous:previous?'high':'medium'
 $('imageComplexityLabel').hidden=complexitySelect.disabled=!model?.advanced
 updateImageSize()
}
function setImageSize(size){
 const presets=['auto','1024x1024','1536x1024','1024x1536','2048x2048','3840x2160','2160x3840']
 sizeSelect.value=presets.includes(size)?size:'custom'
 if(sizeSelect.value==='custom')[widthInput.value,heightInput.value]=size.split('x')
 updateImageSize()
}
imageModel.replaceChildren(...Object.entries(imageModels).map(([value,{label}])=>new Option(label,value)))
imageModel.value=defaultImageModel
imageModel.onchange=updateImageModel
sizeSelect.onchange=qualitySelect.onchange=widthInput.oninput=heightInput.oninput=updateImageSize
refreshGptIntent()
updateImageModel()
async function checkSunburst(){
 if(sunburstRunning)return
 try{
  const response=await fetch('/api/sunburst/status')
  if(!response.ok)throw Error('Cannot check Sunburst availability.')
  const info=await response.json()
  sunburstConfigured=info.configured===true&&info.imageOptions===true
  updateServiceStatus()
  backgroundSelect.disabled=info.imageBackground!==true
  if(backgroundSelect.disabled)backgroundSelect.value='auto'
  updateImageSize()
  if(info.imageOptions!==true){sunburstStatus.textContent='Restart Patchbrush to enable the new image model and size controls.';return}
  sunburstStatus.textContent=sunburstConfigured?'':'Add a Sunburst API key in Settings, then save.'
 }catch(error){sunburstStatus.textContent=error.message}
}
function sunburstImage(state){
 const region=bounds(state)
 return region?{...region,data:crop(state,region)}:state
}
function blobDataUrl(blob){
 return new Promise((resolve,reject)=>{
  const reader=new FileReader()
  reader.onload=()=>resolve(reader.result)
  reader.onerror=()=>reject(reader.error)
  reader.readAsDataURL(blob)
 })
}
async function imageDataUrl(image){
 return blobDataUrl(await png(image.data,image.w,image.h))
}
$('sunburstForm').onsubmit=async event=>{
 event.preventDefault()
 if(!sunburstConfigured||sunburstRunning)return
 const intent=gptIntent.value,prompt=$('sunburstPrompt').value.trim(),quality=qualitySelect.value
 const background=backgroundSelect.disabled?'auto':backgroundSelect.value
 const model=imageModel.value,size=sizeValue(),complexity=complexitySelect.disabled?'default':complexitySelect.value
 if(!validImageSize(size)){sunburstStatus.textContent=imageSizeRules;return}
 if(!prompt)return
 const target=states[0],inpainting=intent==='edit',wholeEdit=intent==='whole-edit'
 if(wholeEdit&&!target.data){
  sunburstStatus.textContent='Load a target image before running a whole-image edit.'
  return
 }
 const region=inpainting&&target.data?(gptScope.value==='crop'?gptRegion(target):{x:0,y:0,w:target.w,h:target.h}):null
 if(inpainting&&(!region||!target.mask.includes(1)||stroke)){
  sunburstStatus.textContent='Paint a target mask for Inpaint target, or choose Create image for standalone generation.'
  return
 }
 const prepared=region?{region,data:target.data,mask:target.mask.slice()}:null
 const sent=region??(wholeEdit?target:null)
 const sentSize=sent?{w:sent.w,h:sent.h,crop:inpainting&&gptScope.value==='crop'}:null
 const images=[]
 if(region)images.push(imageDataUrl({...region,data:crop(target,region)}))
 else if(wholeEdit)images.push(imageDataUrl(target))
 if(primaryReference.data)images.push(imageDataUrl(sunburstImage(primaryReference)))
 for(const reference of gptReferences.list()){
  const source=reference.file
  images.push(reference.state?imageDataUrl(sunburstImage(reference.state)):
   ['image/png','image/jpeg','image/webp'].includes(source.type)?blobDataUrl(source):reference.url)
 }
 sunburstRunning=true
 $('sunburstRun').disabled=true
 sunburstStatus.textContent='Sending to '+imageModels[model].label+'…'
 try{
  let mask
  if(region){
   const data=new Uint8ClampedArray(region.w*region.h*4)
   for(let row=0;row<region.h;row++)for(let col=0;col<region.w;col++){
    const index=(region.y+row)*target.w+region.x+col
    data[(row*region.w+col)*4+3]=prepared.mask[index]?0:255
   }
   mask=imageDataUrl({...region,data})
  }
  const [inputs,maskUrl]=await Promise.all([Promise.all(images),mask])
  const response=await fetch('/api/sunburst/image',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({intent,prompt,quality,model,size,complexity,background,images:inputs,mask:maskUrl})})
  const result=await response.json()
  if(!response.ok)throw Error(result.error||'Sunburst generation failed.')
  const bytes=Uint8Array.from(atob(result.png),character=>character.charCodeAt(0))
  const image=decodePNG(bytes.buffer)
  const file=new File([bytes],'patchbrush-openai-'+crypto.randomUUID()+'.png',{type:'image/png'})
  const url=URL.createObjectURL(file)
  if(sunburstResult)URL.revokeObjectURL(sunburstResult.url)
  sunburstResult={prepared,image,file,url}
  $('sunburstPreview').src=url
  const requested=size==='auto'?'Automatic':size.replace('x',' × ')+' px'
  const resized=sentSize&&(sentSize.w!==image.w||sentSize.h!==image.h)
  const mismatch=size!=='auto'&&size!==image.w+'x'+image.h
  $('sunburstDimensions').textContent=[sentSize?'Sent '+(sentSize.crop?'crop':'target')+': '+sentSize.w+' × '+sentSize.h+' px':null,
   'Requested: '+requested,'Returned: '+image.w+' × '+image.h+' px',resized?'Returned size differs from the input.':null,mismatch?'Returned size differs from the requested size.':null].filter(Boolean).join(' · ')
  const reportedModel=typeof result.model==='string'&&result.model.trim()?result.model:null
  const sameModel=reportedModel===model||reportedModel?.startsWith(model+'-20')
  $('sunburstModelUsed').textContent='Requested model: '+imageModels[model].label+' · '+
   (reportedModel?'API reported: '+reportedModel+(sameModel?'':' (differs from request)'):'API did not report the model')+
   (result.quality?' · Reported quality: '+result.quality:'')
  renderImageUsage(result.usage)
  $('sunburstReferenceStatus').textContent=''
  $('sunburstUse').textContent=prepared?'Align candidate':'Use as target'
  $('sunburstResult').hidden=false
  sunburstStatus.textContent='Image returned at '+image.w+' × '+image.h+' px.'+(result.warning?' '+result.warning:'')
  if(result.path)imageLibrary?.refreshOutputs()
 }catch(error){sunburstStatus.textContent=error.message}
 finally{
  sunburstRunning=false
  updateImageSize()
 }
}
$('sunburstReference').onclick=async()=>{
 const file=sunburstResult?.file
 if(!file)return
 const button=$('sunburstReference'),status=$('sunburstReferenceStatus')
 if(gptReferences.list().some(reference=>reference.file===file)){
  status.textContent='This result is already in your references.'
  return
 }
 button.disabled=true
 try{
  const added=await gptReferences.addFiles([file])
  if(sunburstResult?.file===file)status.textContent=added?'Added to references.':'Could not add the reference. Check the reference list for details.'
 }finally{button.disabled=false}
}
$('sunburstDownload').onclick=()=>{
 const file=sunburstResult?.file
 if(file)return saveOutputImage(file,file.name).catch(error=>fileError(error.message))
}
const inspector=$('outputInspector'),inspectStage=$('inspectStage'),inspectImage=$('inspectImage')
let inspection,inspectionDrag
function layoutInspection(){
 if(!inspection)return
 const {image}=inspection.result,w=inspectStage.clientWidth,h=inspectStage.clientHeight
 const fit=Math.min(w/image.w,h/image.h,1)
 const zoom=inspection.fit?fit:inspection.zoom
 const width=image.w*zoom,height=image.h*zoom
 Object.assign(inspectImage.style,{width:width+'px',height:height+'px',
  left:((w-width)/2+inspection.x)+'px',top:((h-height)/2+inspection.y)+'px',
  imageRendering:zoom>=2?'pixelated':'auto'})
 $('inspectPercent').textContent=Math.round(zoom*100)+'%'
}
function inspectionZoom(factor,anchorX=0,anchorY=0){
 if(!inspection)return
 const {image}=inspection.result
 const old=inspection.fit?Math.min(inspectStage.clientWidth/image.w,inspectStage.clientHeight/image.h,1):inspection.zoom
 const zoom=Math.min(32,Math.max(Math.min(old,.05),old*factor))
 inspection.x=anchorX+(inspection.x-anchorX)*zoom/old
 inspection.y=anchorY+(inspection.y-anchorY)*zoom/old
 inspection.zoom=zoom
 inspection.fit=false
 layoutInspection()
}
$('inspectSunburst').onclick=()=>{
 if(!sunburstResult)return
 inspection={result:sunburstResult,fit:true,zoom:1,x:0,y:0}
 inspectImage.src=sunburstResult.url
 inspector.showModal()
 layoutInspection()
}
inspector.addEventListener('close',()=>{
 outputMenu.hidden=true
 inspection=null
 inspectionDrag=null
 inspectImage.removeAttribute('src')
})
new ResizeObserver(layoutInspection).observe(inspectStage)
$('inspectFit').onclick=()=>{if(inspection){Object.assign(inspection,{fit:true,x:0,y:0});layoutInspection()}}
$('inspectActual').onclick=()=>{if(inspection){Object.assign(inspection,{fit:false,zoom:1,x:0,y:0});layoutInspection()}}
$('inspectPlus').onclick=()=>inspectionZoom(1.25)
$('inspectMinus').onclick=()=>inspectionZoom(.8)
function saveInspected(chooseLocation=true){
 const file=inspection?.result.file
 if(file)return saveOutputImage(file,file.name,chooseLocation)
}
$('inspectSave').onclick=()=>saveInspected()?.catch(error=>fileError(error.message))
$('sunburstPreview').oncontextmenu=event=>{
 event.preventDefault()
 const file=sunburstResult?.file
 if(file)openOutputMenu(event,choose=>saveOutputImage(file,file.name,choose))
}
inspectStage.oncontextmenu=event=>{event.preventDefault();if(inspection)openOutputMenu(event,saveInspected,inspector)}
inspectStage.onwheel=event=>{
 if(!inspection||!event.deltaY)return
 event.preventDefault()
 const rect=inspectStage.getBoundingClientRect()
 inspectionZoom(event.deltaY<0?1.2:1/1.2,(event.clientX-rect.left-rect.width/2)/uiScale,(event.clientY-rect.top-rect.height/2)/uiScale)
}
inspectStage.onpointerdown=event=>{
 if(event.button!==0||!inspection)return
 inspectStage.setPointerCapture(event.pointerId)
 inspectionDrag={id:event.pointerId,x:event.clientX,y:event.clientY,offsetX:inspection.x,offsetY:inspection.y}
}
inspectStage.onpointermove=event=>{
 if(inspectionDrag?.id!==event.pointerId||!inspection)return
 inspection.x=inspectionDrag.offsetX+(event.clientX-inspectionDrag.x)/uiScale
 inspection.y=inspectionDrag.offsetY+(event.clientY-inspectionDrag.y)/uiScale
 layoutInspection()
}
inspectStage.onlostpointercapture=()=>{inspectionDrag=null}
inspectStage.onkeydown=event=>{
 const directions={ArrowLeft:[-40,0],ArrowRight:[40,0],ArrowUp:[0,-40],ArrowDown:[0,40]}
 if(!inspection||!Object.hasOwn(directions,event.key))return
 event.preventDefault()
 const [x,y]=directions[event.key]
 inspection.x+=x
 inspection.y+=y
 layoutInspection()
}

$('sunburstUse').onclick=async()=>{
 if(!sunburstResult)return
 const {prepared,image,file}=sunburstResult
 try{
  if(prepared){
   validateGptAlignment(prepared)
   openGptAlignment(prepared,image,file.name)
  }else await slots[0].load(file)
 }catch(error){sunburstStatus.textContent=error.message}
}
$('referenceOut').onclick=()=>{
 let a=states[1],b=a.data&&bounds(a)
 if(!b)return note('Paint a reference selection first.')
 downloadPNG(crop(a,b),b.w,b.h,'reference')
}
// Local, allowlisted control commands. No evaluation of user text.
$('apply').onclick=()=>{
 const m=/^\/?(zoom|brush|feather|padding)\s+(\d+)\s*%?$/i.exec($('command').value.trim())
 if(!m)return note('Try /zoom 200, /brush 25, /feather 8 or /padding 12.')
 let key=m[1].toLowerCase(),n=Number(m[2]),[low,high]={zoom:[1,3200],brush:[1,500],feather:[0,256],padding:[0,256]}[key]
 if(n<low||n>high)return note('Choose a value from '+low+' to '+high+'.')
 if(key==='zoom'){
 if(!s.data)return note('Load an image before zooming.')
 layout(1,0,0,n/100);return note('Zoom set to '+$('percent').textContent+'.')
 }
 if(key==='brush')s.size=n
 else{let index=key==='padding'?1:0;states[index].amount=n;if(index!==mode)select(index)}
 refresh();note('Applied '+key+' at '+n+' px.')
}
$('command').onkeydown=e=>{if(e.key==='Enter')$('apply').click()}

$('save').onclick=()=>{
 if(!output)return
 if(mode)return downloadPNG(output,box.w,box.h,'reference')
 return saveOutputImage({data:output,w:s.w,h:s.h,recipe:candidate?.recipe},'patchbrush-inpaint').catch(error=>fileError(error.message))
}
$('saveMask').onclick=()=>{
 if(!s.data)return
 const pixels=new Uint8ClampedArray(s.mask.length*4)
 for(let i=0;i<s.mask.length;i++){
  let k=i*4
  pixels[k]=pixels[k+1]=pixels[k+2]=s.mask[i]?255:0
  pixels[k+3]=255
 }
 return downloadPNG(pixels,s.w,s.h,mode?'reference-mask':'edit-mask')
}
$('loadMask').onclick=()=>$('maskFile').click()
$('maskFile').onchange=()=>{
 const f=$('maskFile').files[0];$('maskFile').value=''
 if(f)return importMask(f)
}
async function importMask(file){
 const a=s,original=a.data
 if(!original)return fileError('Load the image before its mask.')
 try{
 const raw=await file.arrayBuffer()
 if(raw.byteLength<45||new Uint8Array(raw,0,8).join()!=='137,80,78,71,13,10,26,10')throw Error('Select a PNG mask.')
 const img=UPNG.decode(raw)
 if(img.tabs.acTL||img.width!==a.w||img.height!==a.h)throw Error('Mask must be a still PNG matching '+a.w+' × '+a.h+'.')
 const pixels=new Uint8ClampedArray(UPNG.toRGBA8(img)[0]),mask=new Uint8Array(a.w*a.h)
 for(let i=0;i<mask.length;i++){
  const k=i*4,v=pixels[k]
  if((v!==255&&v!==0)||pixels[k+1]!==v||pixels[k+2]!==v||pixels[k+3]!==255)throw Error('Use a black-and-white mask PNG. White pixels mark the selection.')
  mask[i]=v===255?1:0
 }
 if(a!==s||a.data!==original||stroke||drag)throw Error('The active image changed. Load the mask again.')
 a.history.push(a.mask);if(a.history.length>20)a.history.shift()
 a.mask=mask;a.redo=[];a.dist=null
 fileError();select(mode)
 }catch(e){fileError(e.message||'Could not read this mask.')}
}
$('loadMask').ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect='copy'}
$('loadMask').ondrop=e=>{
 e.preventDefault()
 const f=e.dataTransfer.files
 if(f.length!==1)return fileError('Drop one mask PNG at a time.')
 return importMask(f[0])
}

const slots=[],names=['Base image','Add primary reference','Edited candidate']
let errorTimer
function fileError(message=''){
 $('msg').textContent=$('dropError').textContent=message
 $('dropError').hidden=!message
 clearTimeout(errorTimer)
 if(message)errorTimer=setTimeout(()=>$('dropError').hidden=true,5000)
}
function acceptDrop(el,slot){
 function mark(active){
  if(el===stage){
   $('dropHint').hidden=!active
   if(active)$('dropHint').textContent=!$('gptImagesPane').hidden&&gptIntent.value==='create'?'Drop image · add reference':canvasView==='create'?'Drop image · load its recipe': ['hires','img2img'].includes(canvasView)?'Drop image · '+creationViews[canvasView].label+' source':'Drop PNG · '+names[slot()]
  }else el.className=active?'over':''
 }
 el.ondragover=e=>{
  if(!Array.from(e.dataTransfer.types).includes('Files'))return
  e.preventDefault();e.dataTransfer.dropEffect='copy';mark(true)
 }
 el.ondragleave=e=>{if(!el.contains(e.relatedTarget))mark(false)}
 el.ondrop=e=>{
  e.preventDefault();mark(false)
  const files=e.dataTransfer.files
  if(el===stage&&!$('gptImagesPane').hidden&&gptIntent.value==='create')return gptReferences.addFiles(Array.from(files))
  if(files.length!==1)return fileError('Drop one PNG at a time.')
  if(el===stage&&!$('gptImagesPane').hidden)return slots[mode].load(files[0])
 if(el===stage&&canvasView==='create')return importDroppedTextImage(files[0])
 if(el===stage&&['hires','img2img'].includes(canvasView))return getCreation(canvasView).setSource(files[0])
  return slots[slot()].load(files[0])
 }
}
for(const event of ['dragover','drop'])window.addEventListener(event,e=>{
 if(Array.from(e.dataTransfer.types).includes('Files'))e.preventDefault()
})
$('empty').onclick=()=>{
 if(isCreationView())$('canvasImageFile').click()
 else if(!s.data)slots[mode].input.click()
}
$('canvasImageFile').onchange=event=>{
 const file=event.target.files[0]
 event.target.value=''
 if(!file||!isCreationView())return
 if(canvasView==='create')return importDroppedTextImage(file)
 return getCreation(canvasView).setSource(file)
}
$('clearCanvas').onclick=()=>{
 if(stroke||drag)return
 if(isCreationView()){
  const render=creationViews[canvasView]
  if(!render.controller.clearCanvas())return
  handoffRevision++
  Object.assign(render,{carry:null,frame:null,live:null,source:null,archiveText:''})
  targetCameras[canvasView]={}
  select(0,canvasView)
  return
 }
 if(mode||!s.data||generation.snapshot().generating)return
 if((candidate||s.mask.includes(1)||s.sketch?.some(Boolean))&&!window.confirm('Clear the target image, mask, sketch and candidate from the canvas?'))return
 handoffRevision++
 const {size,amount}=states[0]
 states[0]={size,amount,camera:{}}
 lastExtension=candidate=liveFrame=reviewFrame=startingFrame=null
 liveRunning=false
 Object.assign(targetCameras,{mask:states[0].camera,sketch:states[0].camera,starting:{},live:{},output:{}})
 for(const slot of [slots[0],slots[2]]){
  slot.label.querySelector('small').textContent='Choose or drop PNG'
  slot.label.querySelector('em').textContent='+'
 }
 generation.clearReview()
 fileError()
 select(0)
}
acceptDrop(stage,()=>mode)
names.forEach((name,i)=>{
 let label=document.createElement('label')
 label.hidden=i===0
 label.innerHTML='<em>+</em><span>'+name+'<small>Choose or drop PNG</small></span><input type=file accept="image/png" hidden>'
 $('files').append(label)
 let input=label.querySelector('input')
 slots[i]={input,load,label}
 acceptDrop(label,()=>i)
 input.onchange=()=>{const file=input.files[0];input.value='';if(file)return load(file)}
 async function load(file){
 try{
 const { w, h, data } = decodePNG(await file.arrayBuffer())
 let base=states[0]
 if(i===2&&!base.data)throw Error('Load the base first.')
 if(i===2&&base.data&&gptIntent.value==='edit'){
  const prepared=gptScope.value==='crop'?preparedGptCrop:{
   region:{x:0,y:0,w:base.w,h:base.h},data:base.data,mask:base.mask.slice()
  }
  if(!prepared)throw Error('Save the edit crop before importing a cropped candidate.')
  validateGptAlignment(prepared)
  fileError()
  openGptAlignment(prepared,{w,h,data},file.name)
  return true
 }
 if(i===2&&(w!==base.w||h!==base.h))throw Error('Candidate rejected ('+w+' × '+h+'). Expected '+base.w+' × '+base.h+'. Previous selection unchanged.')
 const destination=i===1?primaryReference:states[i]
 if(i!==2&&destination.data&&(destination.mask.includes(1)||(!i&&candidate))&&!window.confirm('Replace the '+(i===1?'primary reference':names[i].toLowerCase())+' and clear its mask'+(!i?' and candidate':'')+'?'))return
 fileError()
 if(i===2)return setCandidate({w,h,data},file.name,true)
 else{
 Object.assign(destination,{w,h,data,file,recipe:undefined,outputCamera:{},mask:new Uint8Array(w*h),dist:null,history:[],redo:[],erase:false,camera:{}})
 if(!i){
  lastExtension=null;candidate=null;liveFrame=null;liveRunning=false;reviewFrame=null;startingFrame=null
  Object.assign(states[0],{sketch:null,sketchHistory:[],sketchRedo:[],sketchRevision:0})
  Object.assign(targetCameras,{mask:states[0].camera,sketch:states[0].camera,starting:{},live:{},output:{}})
  slots[2].label.querySelector('small').textContent='Choose or drop PNG';slots[2].label.querySelector('em').textContent='+'
 }
 }
 label.querySelector('small').textContent=w+' × '+h+' · '+file.name;label.querySelector('em').textContent='✓'
 if(i===1){
  gptReferences.setPrimary(file,primaryReference)
  label.hidden=true
  selectReference(primaryReference)
 }
 else select(0)
 return true
 }catch(e){fileError(String(e.message||'Unable to decode PNG.'))}
 }
})
const alignmentDialog=$('gptAlignDialog'),alignmentPreview=$('gptAlignPreview')
const alignX=$('gptAlignX'),alignY=$('gptAlignY'),alignScale=$('gptAlignScale')
const alignView=$('gptAlignView'),maskGrow=$('gptMaskGrow'),alphaMode=$('gptAlphaMode'),fillColor=$('gptFillColor')
const layerTool=$('gptLayerTool'),layerBrush=$('gptLayerBrush'),alignScene=$('gptAlignScene'),brushRing=$('gptBrushRing')
let pendingAlignment,alignmentDrag,alignmentFrame
const reviewCamera={fit:true,zoom:1,x:0,y:0}
function alignmentTarget(pending){
 const target=states[0],radius=maskGrow.valueAsNumber
 if(pending.radius!==radius){
  pending.radius=radius
  pending.expanded=growMaskWithin(pending.mask,target.w,pending.region,radius)
  pending.guide=null
 }
 return {...target,mask:pending.expanded,dist:null}
}
function reviewLayer(pending,target,name){
 if(name==='candidate')return pending.candidateLayer??=renderReviewLayer(pending.image,pending.candidateSketch,pending.candidateHidden)
 const original=pending.originalLayer??=renderReviewLayer(target,pending.originalSketch)
 return {...target,data:original.data}
}
function alignedImage(pending,target){
 const color=fillColor.value.slice(1).match(/../g).map(channel=>parseInt(channel,16))
 return placeCrop(reviewLayer(pending,target,'original'),pending.region,reviewLayer(pending,target,'candidate'),{...alignmentValues(),alpha:alphaMode.value,color,cleanupMask:pending.cleanup,plate:pending.plate,protectedPixels:pending.protectedPixels})
}
function alignmentNotice(pending,target){
 const {x,y,w,h}=pending.region
 const {x:dx,y:dy,scale}=alignmentValues()
 let uncovered=false
 for(let row=0;row<h&&!uncovered;row++)for(let col=0;col<w;col++){
  if(target.mask[(row+y)*target.w+x+col]&&(col+.5<dx||row+.5<dy||col+.5>=dx+pending.image.w*scale||row+.5>=dy+pending.image.h*scale)){
   uncovered=true;break
  }
 }
 const painted=pending.painted
 const reachesEdge=maskGrow.valueAsNumber>0&&
  ((x>0&&painted.x-maskGrow.valueAsNumber<=x)||(y>0&&painted.y-maskGrow.valueAsNumber<=y)||
   (x+w<target.w&&painted.x+painted.w+maskGrow.valueAsNumber>=x+w)||
   (y+h<target.h&&painted.y+painted.h+maskGrow.valueAsNumber>=y+h))
 $('gptMaskNotice').textContent=uncovered?'Some editable pixels fall beyond the aligned candidate and will keep the original.':
  reachesEdge?'Expansion reaches the source crop boundary. More context is needed for changes beyond that edge.':
  maskGrow.valueAsNumber?'The expanded area becomes part of the target mask when you apply.':'The original target mask limits the edit.'
}
function validateGptAlignment({data,mask}){
 const target=states[0]
 if(stroke||data!==target.data||mask.some((value,index)=>value!==target.mask[index])){
  throw Error('The target or mask changed. Restore it or prepare a new edit.')
 }
 if(!mask.includes(1))throw Error('Paint a target mask first.')
}
function alignmentValues(){
 return {x:alignX.valueAsNumber,y:alignY.valueAsNumber,scale:alignScale.valueAsNumber/100}
}
function updateGptAlignment(){
 if(!pendingAlignment)return
 const {region,image,plate}=pendingAlignment,{x,y,scale}=alignmentValues()
 const missingPlate=alphaMode.value==='plate'&&!plate
 const valid=!missingPlate&&[alignX,alignY,alignScale,maskGrow].every(input=>input.validity.valid) &&
  x<region.w&&y<region.h&&x+image.w*scale>0&&y+image.h*scale>0
 $('gptAlignApply').disabled=!valid
 $('gptAlignStatus').textContent=missingPlate?(pendingAlignment.plateError||'Choose a background PNG that matches the full target dimensions.'):
  valid?'':'Check the expansion and align the candidate so it overlaps the target.'
 const candidateOverlay=$('gptAlignOverlay')
 candidateOverlay.hidden=!valid||!['alignment','candidate'].includes(alignView.value)
 candidateOverlay.style.opacity=alignView.value==='candidate'?'1':'.55'
 $('gptFillColorLabel').hidden=alphaMode.value!=='fill'
 $('gptCleanPlateLabel').hidden=alphaMode.value!=='plate'
 if(valid)Object.assign(candidateOverlay.style,{left:x/region.w*100+'%',top:y/region.h*100+'%',
  width:image.w*scale/region.w*100+'%',height:image.h*scale/region.h*100+'%'})
 if(alignmentFrame)cancelAnimationFrame(alignmentFrame)
 alignmentFrame=requestAnimationFrame(()=>{
  alignmentFrame=null
  const pending=pendingAlignment
  if(!pending||!valid)return
  const target=alignmentTarget(pending)
  alignmentNotice(pending,target)
  const candidate=reviewLayer(pending,target,'candidate')
  if(!candidateOverlay.hidden&&pending.drawnLayer!==candidate){
   pending.drawnLayer=candidate
   show(candidateOverlay,candidate.data,candidate.w,candidate.h)
  }
  let pixels
  if(alignView.value==='candidate')pixels=pending.empty??=new Uint8ClampedArray(region.w*region.h*4)
  else if(alignView.value==='original')pixels=crop(reviewLayer(pending,target,'original'),region)
  else if(alignView.value==='alignment')pixels=pending.guide??=crop({...target,data:overlay(target,false)},region)
  else if(alignView.value==='cleanup'){
   const mask=target.mask.map((selected,index)=>Number(selected&&pending.cleanup[index]&&!pending.protectedPixels?.[index]))
   pixels=crop({...target,data:overlay({...target,mask},false)},region)
  }else pixels=crop({...target,data:blend(target,alignedImage(pending,target))},region)
  show($('gptAlignBase'),pixels,region.w,region.h)
 })
}
function resetGptAlignment(){
 const {region,image}=pendingAlignment
 const scale=Math.min(region.w/image.w,region.h/image.h)
 alignScale.value=scale*100
 alignX.value=Math.round((region.w-image.w*scale)/2)
 alignY.value=Math.round((region.h-image.h*scale)/2)
 updateGptAlignment()
}
function openGptAlignment(prepared,image,name){
 const {region}=prepared,target=states[0]
 pendingAlignment={...prepared,image,name,cleanup:prepared.mask.slice(),painted:bounds({...target,mask:prepared.mask,amount:0})}
 $('gptCleanPlate').value=''
 maskGrow.value=0
 alignView.value='composite'
 layerTool.value='align'
 $('gptLayerBrushLabel').hidden=true
 $('gptLayerColorLabel').hidden=true
 brushRing.hidden=true
 alignmentPreview.style.cursor='move'
 const backdrop=image.data.some((channel,index)=>index%4===3&&channel<255)?solidMaskBackdrop(target,region):null
 alphaMode.value=backdrop?'fill':'original'
 fillColor.value=backdrop?'#'+backdrop.map(channel=>channel.toString(16).padStart(2,'0')).join(''):'#ffffff'
 $('gptAlignSize').textContent=image.w+' × '+image.h+' returned · '+region.w+' × '+region.h+' target'
 Object.assign(reviewCamera,{fit:true,zoom:1,x:0,y:0})
 show($('gptAlignBase'),crop({...target,data:overlay(target,false)},region),region.w,region.h)
 show($('gptAlignOverlay'),image.data,image.w,image.h)
 resetGptAlignment()
 if(!alignmentDialog.open)alignmentDialog.showModal()
 layoutReviewCanvas()
}
for(const input of [alignX,alignY,alignScale,maskGrow,fillColor])input.oninput=updateGptAlignment
alignView.onchange=alphaMode.onchange=updateGptAlignment
$('gptCleanPlate').onchange=async event=>{
 const pending=pendingAlignment,file=event.target.files[0]
 if(!pending||!file)return
 pending.plate=null
 pending.plateError=''
 updateGptAlignment()
 try{
  const plate=decodePNG(await file.arrayBuffer()),target=states[0]
  if(plate.w!==target.w||plate.h!==target.h)throw Error('The background PNG must match the target at '+target.w+' × '+target.h+' px.')
  pending.plate=plate
 }catch(error){pending.plateError=error.message}
 if(pendingAlignment===pending)updateGptAlignment()
}
$('gptAlignReset').onclick=()=>{if(alignmentDialog.open)resetGptAlignment()}
$('gptAlignCancel').onclick=()=>alignmentDialog.close()
alignmentDialog.onclose=()=>{pendingAlignment=null;alignmentDrag=null}
layerTool.onchange=()=>{
 const tool=layerTool.value
 $('gptLayerBrushLabel').hidden=tool==='align'
 alignmentPreview.style.cursor=tool==='align'?'move':'crosshair'
 if(tool==='clean'||tool==='erase-clean')alignView.value='cleanup'
 else if(tool==='restore'||tool==='reveal')alignView.value='composite'
 else if(tool.endsWith('-candidate'))alignView.value='candidate'
 else if(tool.endsWith('-original'))alignView.value='original'
 $('gptLayerColorLabel').hidden=!tool.startsWith('draw-')
 updateGptAlignment()
}
$('gptResetLayerMasks').onclick=()=>{
 if(!pendingAlignment)return
 pendingAlignment.cleanup=pendingAlignment.mask.slice()
 pendingAlignment.protectedPixels=null
 pendingAlignment.candidateHidden=pendingAlignment.candidateSketch=pendingAlignment.originalSketch=null
 pendingAlignment.candidateLayer=pendingAlignment.originalLayer=null
 updateGptAlignment()
}
function reviewFit(){
 const {region}=pendingAlignment
 return Math.min(alignmentPreview.clientWidth/region.w,alignmentPreview.clientHeight/region.h,1)
}
function layoutReviewCanvas(){
 if(!pendingAlignment)return
 const {region}=pendingAlignment,zoom=reviewCamera.fit?reviewFit():reviewCamera.zoom
 const w=region.w*zoom,h=region.h*zoom
 Object.assign(alignScene.style,{width:w+'px',height:h+'px',
  left:((alignmentPreview.clientWidth-w)/2+reviewCamera.x)+'px',
  top:((alignmentPreview.clientHeight-h)/2+reviewCamera.y)+'px'})
 $('gptZoomValue').textContent=Math.round(zoom*100)+'%'
}
function zoomReview(factor,anchorX=0,anchorY=0){
 if(!pendingAlignment)return
 const old=reviewCamera.fit?reviewFit():reviewCamera.zoom
 if(!old)return
 const zoom=Math.max(Math.min(reviewFit(),.05),Math.min(32,old*factor))
 reviewCamera.x=anchorX+(reviewCamera.x-anchorX)*zoom/old
 reviewCamera.y=anchorY+(reviewCamera.y-anchorY)*zoom/old
 Object.assign(reviewCamera,{fit:false,zoom})
 layoutReviewCanvas()
}
$('gptZoomFit').onclick=()=>{Object.assign(reviewCamera,{fit:true,x:0,y:0});layoutReviewCanvas()}
$('gptZoomActual').onclick=()=>{Object.assign(reviewCamera,{fit:false,zoom:1,x:0,y:0});layoutReviewCanvas()}
$('gptZoomIn').onclick=()=>zoomReview(1.25)
$('gptZoomOut').onclick=()=>zoomReview(.8)
new ResizeObserver(layoutReviewCanvas).observe(alignmentPreview)
alignmentPreview.oncontextmenu=event=>event.preventDefault()
alignmentPreview.onwheel=event=>{
 if(!pendingAlignment||!event.deltaY)return
 event.preventDefault()
 if(event.ctrlKey){
  layerBrush.value=Math.max(1,Math.min(512,Math.round(layerBrush.valueAsNumber*(event.deltaY<0?1.1:.9))||1))
 }else{
  const rect=alignmentPreview.getBoundingClientRect()
  zoomReview(event.deltaY<0?1.2:1/1.2,(event.clientX-rect.left-rect.width/2)/uiScale,(event.clientY-rect.top-rect.height/2)/uiScale)
 }
 showReviewBrush(event)
}
function showReviewBrush(event){
 const size=layerBrush.valueAsNumber
 brushRing.hidden=!pendingAlignment||layerTool.value==='align'||!size||alignmentDrag?.tool==='pan'
 if(brushRing.hidden)return
 const rect=alignmentPreview.getBoundingClientRect(),native=layerTool.value.endsWith('-candidate')
 const zoom=reviewCamera.fit?reviewFit():reviewCamera.zoom
 const diameter=size*zoom*(native?alignmentValues().scale:1)
 Object.assign(brushRing.style,{width:diameter+'px',height:diameter+'px',
  left:((event.clientX-rect.left)/uiScale-diameter/2)+'px',top:((event.clientY-rect.top)/uiScale-diameter/2)+'px'})
}
alignmentPreview.onpointerleave=()=>{brushRing.hidden=true}
function paintAlignmentLayer(event){
 const pending=pendingAlignment,stroke=alignmentDrag
 const {region,image}=pending,rect=alignScene.getBoundingClientRect()
 const px=(event.clientX-rect.left)*region.w/rect.width,py=(event.clientY-rect.top)*region.h/rect.height
 const native=stroke.tool.endsWith('-candidate'),transform=alignmentValues()
 const w=native?image.w:region.w,h=native?image.h:region.h
 const x=Math.max(0,Math.min(w-1,Math.floor(native?(px-transform.x)/transform.scale:px)))
 const y=Math.max(0,Math.min(h-1,Math.floor(native?(py-transform.y)/transform.scale:py)))
 const startX=stroke.lastX??x,startY=stroke.lastY??y
 const radius=stroke.radius,target=alignmentTarget(pending)
 if(stroke.tool.startsWith('draw-')||stroke.tool.startsWith('erase-')&&stroke.tool!=='erase-clean'){
  const sketch=native?(pending.candidateSketch??=new Uint32Array(w*h)):(pending.originalSketch??=new Uint32Array(target.w*target.h))
  const allowed=native?(pending.fullCandidateMask??=new Uint8Array(w*h).fill(1)):target.mask
  const ox=native?0:region.x,oy=native?0:region.y
  strokeSketch({sketch,mask:allowed,w:native?w:target.w,h:native?h:target.h},
   {x:startX+ox,y:startY+oy},{x:x+ox,y:y+oy},{
    size:2*radius,softness:.15,tool:'solid',erase:stroke.tool.startsWith('erase-'),
    color:parseInt($('gptLayerColor').value.slice(1),16),
   })
  if(native)pending.candidateLayer=null
  else pending.originalLayer=null
 }else{
  const steps=Math.max(1,Math.ceil(Math.hypot(x-startX,y-startY)/Math.max(1,radius/2)))
  const cleanup=stroke.tool==='clean'||stroke.tool==='erase-clean'
  const layer=native?(pending.candidateHidden??=new Uint8Array(w*h)):
   cleanup?pending.cleanup:(pending.protectedPixels??=new Uint8Array(pending.mask.length))
  const value=Number(['clean','restore','mask-candidate'].includes(stroke.tool))
  for(let step=1;step<=steps;step++){
   const cx=Math.round(startX+(x-startX)*step/steps),cy=Math.round(startY+(y-startY)*step/steps)
   for(let row=Math.max(0,Math.ceil(cy-radius));row<Math.min(h,cy+radius+1);row++){
    for(let col=Math.max(0,Math.ceil(cx-radius));col<Math.min(w,cx+radius+1);col++){
     const index=native?row*w+col:(region.y+row)*target.w+region.x+col
     if((native||target.mask[index])&&(col-cx)**2+(row-cy)**2<=radius**2)layer[index]=value
    }
   }
  }
  if(native)pending.candidateLayer=null
 }
 stroke.lastX=x;stroke.lastY=y
 updateGptAlignment()
}
alignmentPreview.onpointerdown=event=>{
 if(![0,2].includes(event.button)||!pendingAlignment||$('gptAlignApply').disabled)return
 const tool=event.button===2?'pan':layerTool.value
 const imageBounds=alignScene.getBoundingClientRect()
 if(tool!=='align'&&tool!=='pan'&&(event.clientX<imageBounds.left||event.clientX>=imageBounds.right||event.clientY<imageBounds.top||event.clientY>=imageBounds.bottom))return
 if(tool!=='align'&&tool!=='pan'&&(!layerBrush.validity.valid||!layerBrush.value))return
 alignmentDrag={id:event.pointerId,left:event.clientX,top:event.clientY,tool,panX:reviewCamera.x,panY:reviewCamera.y,radius:layerBrush.valueAsNumber/2,...alignmentValues()}
 alignmentPreview.setPointerCapture(event.pointerId)
 if(tool!=='align'&&tool!=='pan')paintAlignmentLayer(event)
 showReviewBrush(event)
}
alignmentPreview.onpointermove=event=>{
 showReviewBrush(event)
 if(alignmentDrag?.id!==event.pointerId)return
 if(alignmentDrag.tool==='pan'){
  reviewCamera.x=alignmentDrag.panX+(event.clientX-alignmentDrag.left)/uiScale
  reviewCamera.y=alignmentDrag.panY+(event.clientY-alignmentDrag.top)/uiScale
  layoutReviewCanvas()
  return
 }
 if(alignmentDrag.tool!=='align'){paintAlignmentLayer(event);return}
 const {region}=pendingAlignment,rect=alignScene.getBoundingClientRect()
 alignX.value=Math.round(alignmentDrag.x+(event.clientX-alignmentDrag.left)*region.w/rect.width)
 alignY.value=Math.round(alignmentDrag.y+(event.clientY-alignmentDrag.top)*region.h/rect.height)
 updateGptAlignment()
}
alignmentPreview.onlostpointercapture=()=>{alignmentDrag=null}
$('gptAlignApply').onclick=()=>{
 if(!pendingAlignment||$('gptAlignApply').disabled)return
 try{
  validateGptAlignment(pendingAlignment)
  const {name}=pendingAlignment,target=alignmentTarget(pendingAlignment)
  const data=blend(target,alignedImage(pendingAlignment,target))
  const base=states[0]
  if(target.mask!==pendingAlignment.mask)applyMask(base,target.mask)
  generation.clearReview()
  reviewFrame=null
  applyResultToTarget({w:base.w,h:base.h,data,composited:true},name)
  alignmentDialog.close()
 }catch(error){$('gptAlignStatus').textContent=error.message}
}
function applyResultToTarget(image,name){
 const base=states[0]
 Object.assign(base,{data:image.data,file:undefined,recipe:image.recipe})
 liveFrame=startingFrame=null
 liveRunning=false
 slots[0].label.querySelector('small').textContent=base.w+' × '+base.h+' · '+name
 setCandidate(image,name)
 select(0,'output')
}
function setCandidate(image, name, switchToTarget = false) {
 const base = states[0]
 if (!base.data || image.w !== base.w || image.h !== base.h) {
  throw Error('Candidate rejected. Expected ' + base.w + ' × ' + base.h + '.')
 }
 candidate = image
 const label = slots[2].label
 label.querySelector('small').textContent = image.w + ' × ' + image.h + ' · ' + name
 label.querySelector('em').textContent = '✓'
 if (switchToTarget) select(0)
 else if (!mode) refresh()
}

function markGenerating(tabId,running){
 const button=$(tabId)
 button.classList.toggle('generating',running)
 if(tabId==='generation'&&!isCreationView())$('clearCanvas').disabled=Boolean(running||mode||!s.data)
 if(running){
  button.setAttribute('data-generating','')
  button.setAttribute('aria-label',button.textContent+' — Generating on Forge')
 }else{
  button.removeAttribute('data-generating')
  button.removeAttribute('aria-label')
 }
}

const generation = connectGeneration($('generationPane'), {
 archive:()=>imageLibrary?.refreshOutputs(),
 read: () => ({ target: states[0], candidate, painting: Boolean(stroke && !mode), maskMode:targetMaskMode }),
 busy: running=>markGenerating('generation',running),
 maskModeChanged: value=>{targetMaskMode=value==='unmasked'?'unmasked':'masked';refresh()},
 viewingStarting: () => canvasView==='starting',
 startingPreview: (image,label) => {
  if(stroke||drag)return
  startingFrame=image
  startingLabel=label
  if(image||canvasView==='starting')select(0,'starting')
 },
 editSketch: () => $('sketchView').click(),
 sketchOpacity: value => {
  if(!Number.isFinite(value))return
  inkOpacity=value
  if(drawingSketch())draw()
 },
 load: applyResultToTarget,
 startPreview: base => {
  if (states[0].data !== base) return
  liveFrame=null;reviewFrame=null;liveRunning=true
  if (!mode && !stroke && !drag) select(0,'live')
 },
 preview: (image, base) => {
  if (states[0].data !== base) return
  liveFrame=image
  if (canvasView==='live') {draw();resizeStage()}
 },
 review: (image, label, base, open, index, count, recipe, composite) => {
  if (states[0].data !== base) return
  reviewFrame={image,label,index,count,recipe,composite}
  if (!stroke && !drag && (open || canvasView==='live')) select(0,'live')
  else $('liveView').textContent='Candidate preview'
 },
 finishPreview: base => {
  if (states[0].data !== base) return
  liveRunning=false
  if (canvasView==='live') refresh()
 },
 view: () => {
  if (!candidate || stroke || drag) return
  tab('generation',false)
  select(0,'output')
 },
})
$('startingView').onclick=()=>generation.previewStarting()
mountRecipeCopy($('generationPane').querySelector('[data-recipe-copy]'),'inpaint',recipeController)
function recipeController(mode){
 return mode==='inpaint'?generation:getCreation(mode==='txt2img'?'create':mode)
}
function getCreation(key='create'){
 const render=creationViews[key]
 const tabId=key==='create'?'creation':key
 const pane=$(tabId+'Pane')
 if(render.controller)return render.controller
 render.controller = connectCreation(pane,{
  runSelectedHires,
  archive: text=>{render.archiveText=text;if(canvasView===key)draw();if(text)imageLibrary?.refreshOutputs()},
  start: preserveFrame => {
   render.archiveText=''
   markGenerating(tabId,true)
   render.carry=null;if(!preserveFrame)render.frame=null;render.live=null;render.running=true
   if(!pane.hidden&&!stroke&&!drag)select(0,key)
  },
  live: frame => {render.live=frame;if(canvasView===key){draw();resizeStage()}},
  finish: () => {
   markGenerating(tabId,false)
   render.running=false;render.live=null
   if(canvasView===key)refresh()
  },
  source: image=>{render.source=image;render.live=null;render.frame=null;if(!pane.hidden)select(0,key)},
  preview: (image,label,index,count) => {
   render.carry=null;render.frame={image,label,index,count}
   if(canvasView===key)select(0,key)
  },
  download: file => saveOutputImage(file,file.name).catch(error=>fileError(error.message)),
  useBase: async file => {
   if(await slots[0].load(file))tab('generation')
  },
  base:async ()=> {
   const base=states[0]
   if(!base.data)return
   return new File([await png(base.data,base.w,base.h,base.recipe)],'inpaint-base.png',{type:'image/png'})
  },
  sendHires:async (file,settings,recipe)=>{
   const position={...camera}
   const hires=getCreation('hires')
   await hires.prepare()
   if(!await hires.setSource(file,recipe))return
   Object.assign(targetCameras.hires,position)
   tab('hires')
   for(const name of ['checkpoint','sampler','scheduler','steps']){
    if(hires.accepts(name,settings[name]))hires.set(name,settings[name])
   }
  },
 },key)
 mountRecipeCopy(pane.querySelector('[data-recipe-copy]'),key==='create'?'txt2img':key,recipeController)
 return render.controller
}
let launchingSelectedHires=false
async function runSelectedHires(){
 const creation=getCreation()
 const file=creation.selectedImage()&&creation.visibleFile()
 if(!file)throw Error('Select a completed Text to image result first.')
 if(launchingSelectedHires||$('tabs').querySelector('[data-generating]'))throw Error('Wait for the current Forge job or interrupt it first.')
 launchingSelectedHires=true
 try{
  if(!creation.runSingleHires())throw Error(creation.launchStatus()||'Check the Hires Fix settings in Text to image and try again.')
  return 'Started native Forge Hires Fix for the selected result. Use Interrupt in Text to image to stop it.'
 }finally{launchingSelectedHires=false}
}
$('runSelectedHires').onclick=()=>runSelectedHires().catch(error=>fileError(error.message))
function visibleImage(){
 if(isCreationView()){
  const render=creationViews[canvasView]
  if(render.running)return null
  return render.carry?.file??render.controller?.visibleFile()
 }
 if(canvasView==='live'||canvasView==='starting')return null
 if(canvasView==='output'&&output)return {data:output,w:mode?box.w:s.w,h:mode?box.h:s.h,recipe:mode?undefined:candidate?.recipe}
 if(!mode&&s.data)return s.file??{data:s.data,w:s.w,h:s.h,recipe:s.recipe}
 if(mode&&s.data)return s.file??{data:s.data,w:s.w,h:s.h,recipe:s.recipe}
 return null
}
async function imageFile(image){
 if(image instanceof File)return image
 return new File([await png(image.data,image.w,image.h,image.recipe)],'patchbrush-output.png',{type:'image/png'})
}
let handoffRevision=0
async function navigateWorkflow(id){
 if(stroke||drag)return
 const revision=++handoffRevision
 const from=canvasView
 const to=workflowViews[id]
 const picked=visibleImage()
 const recipe=to==='hires'&&isCreationView()&&!creationViews[from].carry?creationViews[from].controller?.visibleRecipe():undefined
 if(!picked||to===from||(!to&&(id!=='generation'||!isCreationView()))){
  tab(id)
  return
 }
 const position={...camera}
 try{
  const file=await imageFile(picked)
  if(revision!==handoffRevision)return
  if(!to){
   if(file!==states[0].file&&!await slots[0].load(file))return
   if(revision!==handoffRevision)return
   Object.assign(targetCameras.mask,position)
   tab(id)
   select(0)
   return
  }
  const controller=getCreation(to)
  if(to==='create'){
   const image=new Image()
   const url=URL.createObjectURL(file)
   try{image.src=url;await image.decode()}finally{URL.revokeObjectURL(url)}
   if(revision!==handoffRevision)return
   creationViews[to].carry={file,image}
   controller.deselect()
  }else{
   await controller.prepare()
   if(revision!==handoffRevision||!await controller.setSource(file,recipe))return
  }
  if(revision!==handoffRevision)return
  Object.assign(targetCameras[to],position)
  tab(id)
 }catch(error){fileError(error.message)}
}
const libraryDialog=$('imageLibraryDialog')
let imageLibrary
function getImageLibrary(){
 return imageLibrary??=connectImageLibrary(libraryDialog,{controller:recipeController,open:openLibraryImage,activeRecipeWorkflow,resume:resumeLibraryEdit,activate:mode=>tab(mode==='txt2img'?'creation':mode)})
}
async function importDroppedTextImage(file){
 const render=creationViews.create
 try{
  if(!await openLibraryImage(file,'txt2img'))return
  const controller=getCreation()
  const [recipeText]=await Promise.all([pngRecipe(file),controller.prepare()])
  if(canvasView!=='create'||render.carry?.file!==file)return
  const recipe=recipeText&&parseImageRecipe(recipeText)
  if(!recipe){
   render.archiveText=recipeText?'Image opened. Its recipe format cannot be loaded.':'Image opened. No Forge recipe was found.'
   draw()
   return
  }
  if(recipe.workflow==='txt2img'){
   recipe.settings.hiresEnabled=recipe.hires?'on':'off'
   if(recipe.hires)Object.assign(recipe.settings,{
    hiresWidth:recipe.settings.hiresWidth??'0',hiresHeight:recipe.settings.hiresHeight??'0',
    hiresSteps:recipe.settings.hiresSteps??'0',hiresPrompt:recipe.settings.hiresPrompt??'',
    hiresNegative:recipe.settings.hiresNegative??'',hiresSampler:recipe.settings.hiresSampler??'',
    hiresScheduler:recipe.settings.hiresScheduler??'',hiresCheckpoint:'',
   })
  }
  const {apply,skipped}=planRecipe(recipe,controller,'txt2img')
  const unavailable=[...new Set([...skipped,...recipe.unhandled])]
  if(!apply.length||!window.confirm('Use '+apply.length+' recorded settings from '+file.name+'?'+
    (unavailable.length?'\n\nUnavailable: '+unavailable.join(', ')+'.':'')+'\n\nThis will not start generation.')){
   render.archiveText=apply.length?'Image opened. Current settings kept.':'Image opened. No compatible settings were found.'
   draw()
   return
  }
  for(const [name,value] of apply)controller.set(name,value)
  render.archiveText='Loaded '+apply.length+' recorded settings.'+(unavailable.length?' Review unavailable fields: '+unavailable.join(', ')+'.':'')
  draw()
 }catch(error){fileError(error.message)}
}
async function resumeLibraryEdit(id,file,current){
 if(stroke||drag||generation.snapshot().generating)throw Error('Finish the current Inpaint job or canvas edit first.')
 const url='/api/edits/'+id
 const response=await fetch(url)
 if(!response.ok)throw Error((await response.json()).error)
 const edit=await response.json()
 const load=async part=>{
  const result=await fetch(url+'/'+part)
  if(!result.ok)throw Error('Could not load the original '+part+'.')
  return result.blob()
 }
 const [baseBlob,maskBlob,sketchBlob]=await Promise.all([
  load('base'),load('mask'),edit.parts.includes('sketch')?load('sketch'):null,generation.prepare(),
 ])
 if(!current())return false
 const decode=async blob=>decodePNG(await blob.arrayBuffer())
 const [base,mask,sketch,output,recipe]=await Promise.all([decode(baseBlob),decode(maskBlob),sketchBlob&&decode(sketchBlob),decode(file),pngRecipe(file).catch(()=>null)])
 if([base,mask,sketch,output].filter(Boolean).some(image=>image.w!==edit.width||image.h!==edit.height))
  throw Error('The base, mask and saved output must have matching dimensions.')
 if(!current()||!await slots[0].load(new File([baseBlob],'original-edit-base.png',{type:'image/png'})))return false
 const target=states[0]
 for(let i=0;i<target.mask.length;i++)target.mask[i]=Number(mask.data[i*4]===255)
 if(sketch){
  target.sketch=new Uint32Array(target.mask.length)
  for(let i=0;i<target.sketch.length;i++){
   const k=i*4
   target.sketch[i]=(sketch.data[k+3]<<24)|(sketch.data[k]<<16)|(sketch.data[k+1]<<8)|sketch.data[k+2]
  }
 }
 generation.restoreHistory(edit.settings,edit.model)
 setCandidate({...output,recipe,composited:true,maskMode:edit.settings.maskMode},file.name)
 tab('generation',false)
 select(0,'output')
 return true
}
function activeRecipeWorkflow(){
 if(!$('generationPane').hidden)return 'inpaint'
 const view=Object.entries(workflowViews).find(([tabId])=>!$(tabId+'Pane').hidden)?.[1]
 return view==='create'?'txt2img':view
}
async function openLibraryImage(file,mode){
 if(stroke||drag)return false
 if(mode==='inpaint'){
  if(file!==states[0].file&&!await slots[0].load(file))return false
  tab('generation')
  return true
 }
 if(mode==='txt2img'){
  if(creationViews.create.running)return false
  const image=new Image()
  const url=URL.createObjectURL(file)
  try{image.src=url;await image.decode()}finally{URL.revokeObjectURL(url)}
  getCreation().deselect()
  creationViews.create.carry={file,image}
  creationViews.create.archiveText=''
  tab('creation')
  return true
 }
 const controller=getCreation(mode)
 await controller.prepare()
 if(!await controller.setSource(file))return false
 tab(mode)
 return true
}
$('libraryButton').onclick=()=>getImageLibrary().open()
$('imageRecipeButton').onclick=async()=>{
 const image=visibleImage()
 const mode=canvasView==='create'?'txt2img':isCreationView()?canvasView:'inpaint'
 const recipe=canvasView==='live'?reviewFrame?.recipe:isCreationView()&&!creationViews[canvasView].carry?getCreation(canvasView).visibleRecipe():image?.recipe
 try{
  const file=image?await imageFile(image):null
  await getImageLibrary().recipe(file,recipe,mode)
 }catch(error){fileError(error.message)}
}
const extensionDialog=$('extendCanvasDialog')
const extensionForm=$('extendCanvasForm')
const extensionFields=['left','right','top','bottom','overlap']
const extensionValues=()=>Object.fromEntries(extensionFields.map(name=>[name,extensionForm.elements.namedItem(name).valueAsNumber]))
function extensionSource(){
 const target=states[0]
 return !mode&&canvasView==='output'&&output?{...target,data:output}:target
}
function updateExtensionPreview(){
 const source=extensionSource(),values=extensionValues()
 const plan=extensionGeometry(source,values)
 const diagram=$('extendCanvasDiagram')
 diagram.hidden=!plan
 $('commitCanvasExtension').disabled=!plan
 $('extendCanvasInfo').textContent=plan?source.w+' × '+source.h+' → '+plan.w+' × '+plan.h+' px':
  'Enter an extension on at least one side. The expanded image is limited to 16,384 px per side and 32 million pixels.'
 if(!plan)return
 const scale=Math.min(260/plan.w,112/plan.h)
 Object.assign(diagram.style,{width:plan.w*scale+'px',height:plan.h*scale+'px'})
 Object.assign(diagram.querySelector('i').style,{
  left:plan.left*scale+'px',top:plan.top*scale+'px',width:source.w*scale+'px',height:source.h*scale+'px',
 })
}
function replaceExtensionTarget(next,nextCandidate){
 const target=states[0]
 Object.assign(target,next)
 candidate=nextCandidate
 liveFrame=null;reviewFrame=null;liveRunning=false;startingFrame=null
 Object.assign(targetCameras,{mask:target.camera,sketch:target.camera,starting:{},live:{},output:{}})
 const base=slots[0].label
 base.querySelector('em').textContent='✓'
 base.querySelector('small').textContent=target.w+' × '+target.h+' · '+(target.file?.name??'Extended canvas')
 const edited=slots[2].label
 edited.querySelector('em').textContent=candidate?'✓':'+'
 edited.querySelector('small').textContent=candidate?(candidate.name??'Restored candidate'):'Choose or drop PNG'
 select(0)
 tab('generation',false)
}
function applyCanvasExtension(values){
 if(mode||stroke||drag||generation.snapshot().generating)throw Error('Switch to the target and finish the current canvas action or Inpaint job first.')
 const target=states[0]
 const expanded=extendCanvas(extensionSource(),values)
 const {maskMode,mode:inpaintMode}=generation.snapshot().settings
 lastExtension={target:{...target},candidate,extended:expanded.data,previous:lastExtension,
  settings:{maskMode,mode:inpaintMode}}
 replaceExtensionTarget({...expanded,file:undefined,dist:null,history:[],redo:[],camera:{},
  sketch:null,sketchHistory:[],sketchRedo:[],sketchRevision:0,erase:false},undefined)
 generation.set('maskMode','masked')
 generation.set('mode','standard')
}
$('extendCanvas').onclick=()=>{
 if(!states[0].data||mode)return
 extensionForm.reset()
 updateExtensionPreview()
 extensionDialog.showModal()
}
extensionForm.oninput=updateExtensionPreview
extensionForm.onsubmit=event=>{
 event.preventDefault()
 try{applyCanvasExtension(extensionValues());extensionDialog.close()}
 catch(error){$('extendCanvasInfo').textContent=error.message}
}
$('cancelCanvasExtension').onclick=()=>extensionDialog.close()
$('revertCanvas').onclick=()=>{
 const saved=lastExtension
 if(!saved||saved.extended!==states[0].data||stroke||drag||generation.snapshot().generating)return
 if(candidate&&!window.confirm('Revert the extension and return to the original canvas and candidate?'))return
 lastExtension=saved.previous
 replaceExtensionTarget(saved.target,saved.candidate)
 for(const field of ['maskMode','mode'])generation.set(field,saved.settings[field])
}
function stepCanvasCandidate(direction){
 if(isCreationView()){
  if(!creationViews[canvasView].carry)getCreation(canvasView).stepPreview(direction)
 }else generation.stepPreview(direction)
}
$('previewPrev').onclick=()=>stepCanvasCandidate(-1)
$('previewNext').onclick=()=>stepCanvasCandidate(1)

function assistantSnapshot(attach, gptImageMode = !$('gptImagesPane').hidden) {
 const images = []
 function image(label, state, pixels) {
  const source = document.createElement('canvas')
  show(source,pixels,state.w,state.h)
  attachImage(label,source,state.w,state.h)
 }
 function attachImage(label,source,width,height){
  const thumbnail = document.createElement('canvas')
  const scale = Math.min(1,1024/Math.max(width,height))
  thumbnail.width = Math.max(1,Math.round(width*scale))
  thumbnail.height = Math.max(1,Math.round(height*scale))
  thumbnail.getContext('2d').drawImage(source,0,0,thumbnail.width,thumbnail.height)
  images.push({label,url:thumbnail.toDataURL('image/jpeg',.85)})
 }
 function maskImage(label,state) {
  if (!state.mask?.includes(1)) return
  const pixels = new Uint8ClampedArray(state.mask.length*4)
  for(let i=0;i<state.mask.length;i++) {
   const k=i*4
   pixels[k]=pixels[k+1]=pixels[k+2]=state.mask[i]*255
   pixels[k+3]=255
  }
  image(label,state,pixels)
 }
 const [target,reference] = states
 if(attach&&!view.hidden&&view.width&&view.height)attachImage('Main canvas',view,view.width,view.height)
 if (attach && target.data && (!gptImageMode||gptIntent.value!=='create')) {
  if(gptImageMode&&gptIntent.value==='edit'&&gptScope.value==='crop'){
   const region=gptRegion(target)
   if(region){
    image('Edit crop',region,crop(target,region))
    image('Crop guide',region,crop({...target,data:overlay(target,false)},region))
   }
  }else{
   image('Base',target,target.data)
   if(!gptImageMode||gptIntent.value==='edit')maskImage('Target mask',target)
  }
  if (!gptImageMode&&candidate && target.mask.includes(1)) image('Output',target,blend(target,candidate))
 }
 if(attach&&gptImageMode){
  let number=1
  function attachReference(label,state){
   const box=state&&bounds(state)
   if(box)image(label,box,crop(state,box))
   else if(state)image(label,state,state.data)
   return Boolean(state)
  }
  if(primaryReference.data)attachReference('Reference '+number++,primaryReference)
  for(const extra of gptReferences.list()){
   const label='Reference '+number++
   if(!attachReference(label,extra.state))images.push({label,url:extra.url})
  }
 }else if (attach && reference.data) {
  image('Reference',reference,reference.data)
  maskImage('Reference mask',reference)
 }
 const created = isCreationView()&&!creationViews[canvasView].carry?getCreation(canvasView).selectedImage():null
 if (attach && !gptImageMode && created) image('Created candidate',created,created.data)
 if (attach && !gptImageMode && reviewFrame && canvasView==='live') image('Inpaint candidate',reviewFrame.image,reviewFrame.image.data)
 if (attach && !gptImageMode && startingFrame && canvasView==='starting') image('Starting image',startingFrame,startingFrame.data)
 const documents = states.map(state => state.data ?
  { width:state.w,height:state.h,brush:state.size,amount:state.amount,hasMask:state.mask.includes(1) } : null)
 return {
  images, base:target.data, reference:reference.data, candidate, createdBatch:getCreation().batch(),hiresBatch:getCreation('hires').batch(),hiresSource:getCreation('hires').source(),
  img2imgBatch:getCreation('img2img').batch(),img2imgSource:getCreation('img2img').source(),visible:visibleImage(),extensionSource:extensionSource().data,librarySelection:imageLibrary?.selection(),
  context: { target:documents[0],reference:documents[1],hasCandidate:Boolean(candidate),active:mode?'reference':'target',
   workflow:gptImageMode?'gpt-images':[['generation','generationPane'],['creation','creationPane'],['img2img','img2imgPane'],['hires','hiresPane'],['chat','chatPane']].find(([,pane])=>!$(pane).hidden)?.[0],
   view:canvasView,zoom:Math.round((camera.zoom||1)*100),uiSize:Number(uiSize.value),forge:generation.snapshot(),
   textToImage:getCreation().snapshot(),hiresFix:getCreation('hires').snapshot(),img2img:getCreation('img2img').snapshot(), sketchBrush:currentSketchBrush(),
   gptImages:gptImageMode?{intent:gptIntent.value,editScope:gptScope.value,contextPadding:gptPadding.valueAsNumber,sunburstPrompt:$('sunburstPrompt').value,sunburstQuality:qualitySelect.value,model:imageModel.value,outputSize:sizeValue(),matchInputSize:sizeSelect.value==='match',background:backgroundSelect.value,complexity:complexitySelect.disabled?'default':complexitySelect.value,referenceCount:Number(Boolean(primaryReference.data))+gptReferences.list().length}:null,
   library:imageLibrary?.selectionSummary(),layout:{canvasHeight:stage.clientHeight,sidebarWidth:$('sidebar').offsetWidth} },
 }
}

const assistantActions = {
 'open-logo-overlay':'logoOverlay',
 'extend-canvas-dialog':'extendCanvas','revert-canvas-extension':'revertCanvas','open-image-library':'libraryButton','open-image-recipe':'imageRecipeButton',target:'target',reference:'ref',mask:'maskView',sketch:'sketchView',starting:'startingView',live:'liveView',output:'outputView',
 generation:'generation','gpt-images':'gptImages',handoff:'chat','text-to-image':'creation','hires-fix':'hires',fit:'fit',actual:'actual','zoom-in':'plus','zoom-out':'minus',
 pan:'hand',paint:'qpaint',erase:'qerase',undo:'qundo',redo:'qredo',fullscreen:'full',
 'focus-mode':'focusMode','show-controls':'restore',
 save:'save','save-mask':'saveMask','save-guide':'guide','save-gpt-edit-image':'gptEditSource','reset-gpt-alignment':'gptAlignReset','apply-gpt-alignment':'gptAlignApply','cancel-gpt-alignment':'gptAlignCancel','save-reference':'referenceOut','load-mask':'loadMask',
}
const inpaintActions = {'load-inpaint-personal':'load-personal','save-inpaint-personal':'save-personal','apply-candidate':'apply','preview-candidate':'inspect','random-seed':'random-seed','reuse-seed':'reuse-seed','reconnect-forge':'check'}
const creationActions = {'create-image':'generate','interrupt-creation':'stop','create-defaults':'defaults','export-created':'download',
 'use-created-as-base':'use-base','random-created-seed':'random','reuse-created-seed':'seed','reconnect-creation':'reconnect','swap-text-size':'swap-size','swap-text-hires-size':'swap-hires',
 'load-text-personal':'load-personal','save-text-personal':'save-personal'}
const hiresActions={'run-hires':'generate','interrupt-hires':'stop','export-hires':'download',
 'send-hires-to-inpaint':'use-base','load-hires-source':'load-source','load-extras-batch':'load-batch','load-extras-folder':'load-folder','hires-defaults':'defaults',
 'reconnect-hires':'reconnect','use-base-for-hires':'use-source','fit-hires-output':'fit-hires','swap-hires-size':'swap-hires','load-hires-personal':'load-personal','save-hires-personal':'save-personal','random-hires-seed':'random','reuse-hires-seed':'seed'}
const img2imgActions={'run-img2img':'generate','interrupt-img2img':'stop','load-img2img-source':'load-source',
 'use-base-for-img2img':'use-source','size-img2img-from-source':'source-size','swap-img2img-size':'swap-size','load-img2img-personal':'load-personal','save-img2img-personal':'save-personal','export-img2img':'download',
 'img2img-defaults':'defaults','reconnect-img2img':'reconnect','random-img2img-seed':'random','reuse-img2img-seed':'seed'}
const libraryDraftActions={'library-regenerate-draft':'regenerate','library-variation-draft':'variation','library-open-inpaint':'inpaint','library-resume-edit':'resume-edit'}
const handoffActions={'send-visible-to-img2img':'img2img','send-visible-to-hires':'hires','send-visible-to-inpaint':'generation'}
const fileActions = {'load-base':0,'load-reference':1,'load-candidate':2}

function assistantApply(commands,snapshot) {
 if (!validCommands(commands) || stroke || drag) throw Error('Finish the canvas gesture before applying these changes.')
 if (commands.some(command => ['mask','sketch-stroke'].includes(command.type) || command.action === 'generate') &&
     (snapshot.base !== states[0].data || snapshot.reference !== states[1].data || snapshot.candidate !== candidate)) {
  throw Error('An image or candidate changed. Ask GPT for an updated proposal.')
 }
 if (commands.some(command => ['use-created-as-base','export-created','send-to-hires','run-selected-hires'].includes(command.action) ||
     command.field === 'created-candidate') && snapshot.createdBatch !== getCreation().batch()) {
  throw Error('The generated batch changed. Ask GPT for an updated proposal.')
 }
 if(commands.some(command=>command.action==='run-selected-hires')&&snapshot.context.textToImage.selected!==getCreation().snapshot().selected)
  throw Error('The selected Text to image result changed. Ask GPT for an updated proposal.')
 if(commands.some(command=>['export-hires','send-hires-to-inpaint'].includes(command.action)||command.field==='hires-candidate') &&
    snapshot.hiresBatch!==getCreation('hires').batch())throw Error('The Hires Fix batch changed. Ask GPT for an updated proposal.')
 if(commands.some(command=>command.action==='run-hires')&&snapshot.hiresSource!==getCreation('hires').source())
  throw Error('The Hires Fix source changed. Ask GPT for an updated proposal.')
 if(commands.some(command=>command.action==='run-img2img')&&snapshot.img2imgSource!==getCreation('img2img').source())
  throw Error('The Img2Img source changed. Ask GPT for an updated proposal.')
 if(commands.some(command=>command.action==='export-img2img'||command.field==='img2img-candidate')&&snapshot.img2imgBatch!==getCreation('img2img').batch())
  throw Error('The Img2Img batch changed. Ask GPT for an updated proposal.')
 if(commands.some(command=>Object.hasOwn(handoffActions,command.action))){
  const current=visibleImage()
  if(snapshot.visible!==current&&(!current?.data||snapshot.visible?.data!==current.data))
   throw Error('The visible image changed. Ask GPT for an updated proposal.')
 }
 if(commands.some(command=>Object.hasOwn(libraryDraftActions,command.action))&&(!snapshot.librarySelection||snapshot.librarySelection!==imageLibrary?.selection()))
  throw Error('Select the image in the library before applying this proposal.')
 const copies=new Map()
 const snapshotNames={txt2img:'textToImage',img2img:'img2img',inpaint:'forge',hires:'hiresFix'}
 for(const command of commands){
  if(command.type!=='copy-recipe')continue
  const from=recipeController(command.from),to=recipeController(command.to)
  const values=recipeValues(from,to,command.fields)
  const prior=snapshot.context[snapshotNames[command.from]].settings
  const priorDestination=snapshot.context[snapshotNames[command.to]].settings
  const currentDestination=to.snapshot().settings
  if(values.some(([field,value])=>prior[field]!==value||priorDestination[field]!==currentDestination[field]))
   throw Error('A workflow setting changed. Ask GPT for an updated proposal.')
  copies.set(command,{to,values})
 }
 const supportedSizes = Array.from(uiSize.options,option=>Number(option.value))
 const ranges = {zoom:[1,3200],brush:[1,500],feather:[0,256],'reference-padding':[0,256],
  'sketch-softness':[0,100],'sketch-opacity':[0,100],'canvas-height':[220,4000],'sidebar-width':[230,4000],
  'pan-x':[-4000,4000],'pan-y':[-4000,4000],'inpaint-candidate':[1,4],'created-candidate':[1,Number.MAX_SAFE_INTEGER],'hires-candidate':[1,Number.MAX_SAFE_INTEGER],'img2img-candidate':[1,Number.MAX_SAFE_INTEGER]}
 for (const command of commands) {
  const {type,field,value} = command
  if(type==='extend-canvas'&&(mode||snapshot.extensionSource!==extensionSource().data||!extensionGeometry(extensionSource(),command)||generation.snapshot().generating))
   throw Error('The canvas changed or the extension size is unavailable.')
  if (type === 'generation' && !generation.accepts(field,value)) throw Error('Unavailable Forge setting: '+commandLabel(command))
  if(type==='img2img'&&!getCreation('img2img').accepts(field,value))throw Error('Unavailable Img2Img setting: '+commandLabel(command))
  if (type==='hires' && !getCreation('hires').accepts(field,value))throw Error('Unavailable Hires Fix setting: '+commandLabel(command))
  if (type === 'creation' && !getCreation().accepts(field,value)) throw Error('Unavailable Text to Image setting: '+commandLabel(command))
  if (type === 'mask' && !states[Number(command.target==='reference')].data) throw Error('Open the image before applying its mask.')
  if (type === 'sketch-stroke' && !states[0].data) throw Error('Open a base image before drawing a sketch.')
  if (type === 'editor-text' && (field==='sketch-tool' && !['solid','spray','smudge'].includes(value) ||
     field==='sketch-color' && !/^#[a-f0-9]{6}$/i.test(value))) throw Error('Choose a supported sketch brush or color.')
  if (type === 'editor') {
   if (field === 'ui-size' ? !supportedSizes.includes(value) : value < ranges[field][0] || value > ranges[field][1]) {
    throw Error('Editor setting is out of range: '+commandLabel(command))
   }
  }
 }
 const launch=commands.find(startsGeneration)
 const controllers={generate:generation,'create-image':getCreation(),'run-img2img':getCreation('img2img'),'run-hires':getCreation('hires')}
 if(launch&&Object.values(controllers).some(controller=>controller.snapshot().generating)){
  throw Error('A local Forge job is already running. Use Interrupt to stop it.')
 }
 for (const command of commands) {
  if(startsGeneration(command))continue
  const {type,field,value} = command
  if (type === 'action') {
   if (command.action === 'clear-mask') clearMask()
   else if (command.action === 'clear-sketch') clearSketch()
   else if (command.action === 'interrupt') generation.interrupt()
   else if (command.action === 'inpaint-defaults') generation.defaults('inpaint')
   else if (command.action === 'txt2img-defaults') generation.defaults('generation')
   else if (Object.hasOwn(inpaintActions,command.action)) generation.action(inpaintActions[command.action])
   else if (Object.hasOwn(creationActions,command.action)) {
    getCreation().action(creationActions[command.action])
   } else if(command.action==='send-to-hires')getCreation().action('send-hires')
   else if(command.action==='img2img')tab('img2img')
   else if(Object.hasOwn(libraryDraftActions,command.action))getImageLibrary().action(libraryDraftActions[command.action])
   else if(Object.hasOwn(handoffActions,command.action))navigateWorkflow(handoffActions[command.action])
   else if(Object.hasOwn(img2imgActions,command.action)){
    getCreation('img2img').action(img2imgActions[command.action])
   }
   else if(Object.hasOwn(hiresActions,command.action)){
    getCreation('hires').action(hiresActions[command.action])
   } else if(command.action==='add-gpt-references'){tab('gptImages');gptReferences.open()}
   else if (Object.hasOwn(fileActions,command.action)) slots[fileActions[command.action]].input.click()
   else if (command.action==='previous-candidate'||command.action==='next-candidate') stepCanvasCandidate(command.action==='previous-candidate'?-1:1)
   else if (command.action==='reset-canvas-height')canvasResize.reset()
   else if (command.action==='reset-sidebar-width')sidebarResize.reset()
   else if(command.action==='discuss-gpt-image')assistant.open()
   else $(assistantActions[command.action]).click()
  } else if(type==='extend-canvas'){
   applyCanvasExtension(command)
  } else if(type==='library-visual-search'){
   getImageLibrary().searchVisual(value)
  } else if(type==='library-search'){
   getImageLibrary().search(value)
  } else if(type==='copy-recipe'){
   const {to,values}=copies.get(command)
   for(const [key,next] of values)to.set(key,next)
  } else if (type === 'generation') {
   generation.set(field,value)
  } else if(type==='creation'||type==='hires'||type==='img2img'){
   getCreation(type==='creation'?'create':type).set(field,value)
  } else if(type==='editor-text'||field==='sketch-softness'||field==='sketch-opacity'){
   const id={'sketch-tool':'sketchTool','sketch-color':'sketchColor','sketch-softness':'sketchSoftness','sketch-opacity':'sketchOpacity','gpt-image-intent':'gptImageIntent','gpt-edit-scope':'gptEditScope','gpt-context-padding':'gptPadding','gpt-align-x':'gptAlignX','gpt-align-y':'gptAlignY','gpt-align-scale':'gptAlignScale','gpt-mask-expansion':'gptMaskGrow','gpt-alpha-mode':'gptAlphaMode','gpt-fill-color':'gptFillColor','gpt-alignment-view':'gptAlignView','sunburst-prompt':'sunburstPrompt','sunburst-quality':'sunburstQuality','gpt-image-model':'imageModel','gpt-image-background':'imageBackground','gpt-image-complexity':'imageComplexity'}[field]
   if(field==='gpt-image-size'){setImageSize(value);continue}
   if(field==='gpt-image-background'&&backgroundSelect.disabled&&value!=='auto')throw Error('Restart Patchbrush to use an explicit background setting.')
   if(field==='sunburst-quality'&&!imageQualities(imageModel.value).includes(value))throw Error('This quality is unavailable for the selected image model.')
   if(field==='gpt-image-complexity'&&complexitySelect.disabled&&value!=='default')throw Error('This image model does not offer complexity control.')
   if((field.startsWith('gpt-align-')||['gpt-mask-expansion','gpt-alpha-mode','gpt-fill-color','gpt-alignment-view'].includes(field))&&!alignmentDialog.open)throw Error('Open candidate alignment first.')
   if(field==='sketch-pressure'){
    $('sketchPressure').checked=value==='on'
    $('sketchPressure').dispatchEvent(new Event('input',{bubbles:true}))
    continue
   }
   $(id).value=value
   $(id).dispatchEvent(new Event(['gpt-image-intent','gpt-edit-scope','gpt-image-model','gpt-alpha-mode','gpt-alignment-view'].includes(field)?'change':'input',{bubbles:true}))
  } else if(type==='sketch-stroke'){
   const target=states[0]
   if(!target.mask.includes(targetMaskMode==='unmasked'?0:1))throw Error('Leave an editable region before adding a sketch.')
   select(0,'sketch')
   recordSketch()
   const points=command.points.map(({x,y})=>({x:Math.round(x*(s.w-1)),y:Math.round(y*(s.h-1))}))
   const brush={...currentSketchBrush(),strokeCoverage:new Map()}
   const sketchState={...s,mask:inpaintMask(s.mask,targetMaskMode)}
   strokeSketch(sketchState,points[0],points[0],brush)
   for(let i=1;i<points.length;i++)strokeSketch(sketchState,points[i-1],points[i],brush)
   refresh()
  } else if (type === 'mask') {
   const index = Number(command.target === 'reference')
   const state = states[index]
   applyMask(state,polygonMask(state,command.points,command.operation))
   select(index)
  } else if (field === 'zoom') layout(1,0,0,value/100)
  else if (field==='canvas-height')canvasResize.set(value)
  else if (field==='sidebar-width')sidebarResize.set(value)
  else if (field==='inpaint-candidate')generation.chooseCandidate(value)
  else if(field==='img2img-candidate'){tab('img2img');getCreation('img2img').chooseCandidate(value)}
  else if(field==='hires-candidate'){tab('hires');getCreation('hires').chooseCandidate(value)}
  else if (field==='created-candidate') {tab('creation');getCreation().chooseCandidate(value)}
  else if (field==='pan-x'||field==='pan-y') {
   camera.autoFit=false
   camera[field==='pan-x'?'dx':'dy']+=value
   layout()
  }
  else if (field === 'brush') widthChange(value)
  else if (field === 'ui-size') {
   uiSize.value = value
   uiSize.onchange()
  } else {
   const index = Number(field === 'reference-padding')
   states[index].amount = Math.round(value)
   select(index)
  }
 }
 if(launch){
  if(launch.action==='run-selected-hires')return runSelectedHires()
  const tabs={generate:'generation','create-image':'creation','run-img2img':'img2img','run-hires':'hires'}
  const controller=controllers[launch.action]
  tab(tabs[launch.action],false)
  if(launch.action==='generate')controller.generate()
  else controller.action('generate')
  const result=controller.snapshot()
  if(!result.generating)return 'Forge job did not start. '+controller.launchStatus()
  const names={generate:'Inpaint','create-image':'Text to image','run-img2img':'Image to image','run-hires':'Extras'}
  return 'Started a local Forge '+names[launch.action]+' job. Use Interrupt in '+names[launch.action]+' to stop it.'
 }
 return 'Applied'
}

let localConfig
async function openLocalConfig(){
 const panel=$('appSettingsPane')
 try{
  if(!localConfig){
   const {connectLocalConfig}=await import('./local-config.js')
   localConfig=connectLocalConfig(panel,()=>Promise.all([assistant.refreshAccount(),checkSunburst()]))
  }
  await localConfig.open()
 }catch{
  panel.textContent='Settings could not load. Restart Patchbrush and refresh this page.'
 }
}
const assistant = connectAssistant(assistantDialog, {
 prepare:()=>Promise.all([generation.prepare(),getCreation().prepare(),getCreation('hires').prepare(),getCreation('img2img').prepare()]), snapshot:assistantSnapshot, apply:assistantApply,
 connection:source=>{chatService=source;updateServiceStatus()},
 imageWorkflow:()=>!$('gptImagesPane').hidden, toggleButton:$('assistantButton'),
})
$('assistantButton').onclick = () => assistantDialog.open ? assistantDialog.close() : assistant.open()

function rememberElementSize(element, key, axes) {
 const stored = savedLayout[key]
 for (const axis of axes) {
  const value = stored?.[axis]
  if (Number.isFinite(value) && value > 0 && value <= 4000) element.style[axis] = value + 'px'
 }
 new MutationObserver(() => {
  const sizes = {}
  for (const axis of axes) {
   const value = element.style[axis]
   if (/^\d+(?:\.\d+)?px$/.test(value)) sizes[axis] = parseFloat(value)
  }
  savedLayout[key] = sizes
  saveLayout()
 }).observe(element,{attributes:true,attributeFilter:['style']})
}
if (typeof MutationObserver !== 'undefined') {
 for (const [key,selector] of Object.entries({
  positive: '#generationPane textarea[name="prompt"]', negative: '#generationPane textarea[name="negative"]',
 })) rememberElementSize(document.querySelector(selector),key,['height'])
 if(!savedLayout.assistantResize&&Number.isFinite(savedLayout.assistantDock?.height))assistantResize.set(savedLayout.assistantDock.height)

}
refresh()
placeSectionActions($('generationPane'))
if(typeof assistantDialog.show==='function'){
 assistant.open(false)
 checkSunburst()
 window.addEventListener('focus',()=>{assistant.refreshAccount();checkSunburst()})
}
generation.check()
