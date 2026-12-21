import {decodePNG} from './png.js'

export function connectLogoOverlay(dialog, saveImage){
 const control=id=>dialog.querySelector('#'+id)
 const preview=control('logoPreview'),context=preview.getContext('2d')
 const width=control('logoWidth'),x=control('logoX'),y=control('logoY'),opacity=control('logoOpacity')
 const save=control('saveLogo'),apply=control('applyLogo'),status=control('logoStatus'),input=control('logoFile')
 let base,logo,logoName='',drag,revision=0,loading=0,saving=false,applyImage,recipe
 const canvas=()=>document.createElement('canvas')
 const geometry=()=>{
  const w=base.width*(width.valueAsNumber||20)/100
  return {x:x.valueAsNumber||0,y:y.valueAsNumber||0,w,h:w*logo.height/logo.width}
 }
 function draw(target,scale){
  const {canvas}=target
  target.globalAlpha=1
  target.clearRect(0,0,canvas.width,canvas.height)
  target.drawImage(base,0,0,canvas.width,canvas.height)
  if(!logo)return
  const bounds=geometry()
  target.globalAlpha=opacity.valueAsNumber/100
  target.drawImage(logo,bounds.x*scale,bounds.y*scale,bounds.w*scale,bounds.h*scale)
  target.globalAlpha=1
 }
 function refresh(){
  control('logoOpacityValue').textContent=opacity.value+'%'
  save.disabled=!base||!logo||saving||!width.validity.valid
  apply.disabled=save.disabled||!applyImage
  control('chooseLogo').disabled=saving
  if(base)draw(context,preview.width/base.width)
 }
 function placeLogo(){
  if(!logo||!base)return
  const {w,h}=geometry(),margin=Math.round(Math.min(base.width,base.height)*.03)
  x.value=Math.max(0,Math.round(base.width-w-margin))
  y.value=Math.max(0,Math.round(base.height-h-margin))
 }
 async function loadLogo(file){
  if(!file)return
  const token=++loading
  try{
   const image=await createImageBitmap(file)
   if(token!==loading){image.close();return}
   logo?.close()
   logo=image;logoName=file.name
   status.textContent=logoName
   placeLogo();refresh()
  }catch{if(token===loading)status.textContent='Could not open that logo. Choose a PNG image.'}
 }
 control('chooseLogo').onclick=async()=>{
  if(typeof window.showOpenFilePicker!=='function'){input.click();return}
  try{
   const [handle]=await window.showOpenFilePicker({id:'patchbrush-logo',types:[{description:'PNG logo',accept:{'image/png':['.png']}}]})
   await loadLogo(await handle.getFile())
  }catch(error){if(error.name!=='AbortError')status.textContent=error.message}
 }
 input.onchange=()=>{void loadLogo(input.files[0]);input.value=''}
 for(const field of [width,x,y,opacity])field.oninput=refresh
 const position=event=>{
  const rect=preview.getBoundingClientRect()
  return {x:(event.clientX-rect.left)*base.width/rect.width,y:(event.clientY-rect.top)*base.height/rect.height}
 }
 preview.onpointerdown=event=>{
  if(!base||!logo||event.button!==0)return
  const point=position(event),bounds=geometry()
  if(point.x<bounds.x||point.x>bounds.x+bounds.w||point.y<bounds.y||point.y>bounds.y+bounds.h)return
  preview.setPointerCapture(event.pointerId)
  drag={id:event.pointerId,x:point.x-bounds.x,y:point.y-bounds.y}
 }
 preview.onpointermove=event=>{
  if(drag?.id!==event.pointerId)return
  const point=position(event)
  x.value=Math.round(point.x-drag.x);y.value=Math.round(point.y-drag.y)
  refresh()
 }
 preview.onlostpointercapture=()=>{drag=null}
 function composite(){
  const output=canvas()
  output.width=base.width;output.height=base.height
  const ctx=output.getContext('2d')
  draw(ctx,1)
  return {w:output.width,h:output.height,data:ctx.getImageData(0,0,output.width,output.height).data,recipe}
 }
 apply.onclick=async()=>{
  if(apply.disabled)return
  saving=true;refresh()
  try{
   await applyImage(composite())
   dialog.close()
  }catch(error){status.textContent=error.message}
  finally{saving=false;refresh()}
 }
 save.onclick=async()=>{
  if(save.disabled)return
  saving=true;refresh()
  try{
   const didSave=await saveImage(composite,'patchbrush-logo-overlay')
   if(didSave)status.textContent='Saved full-resolution PNG.'
  }catch(error){status.textContent=error.message}
  finally{saving=false;refresh()}
 }
 dialog.addEventListener('close',()=>{revision++;drag=null;base=null;preview.width=1;preview.height=1})
 return async (source,onApply,recordedRecipe)=>{
  const token=++revision
  if(!dialog.open)dialog.showModal()
  status.textContent='Loading image…'
  base=null;applyImage=onApply;recipe=recordedRecipe;refresh()
  try{
   let image=typeof source==='function'?source():source
   if(image instanceof File)image=decodePNG(await image.arrayBuffer())
   if(token!==revision)return
   recipe??=image.recipe
   base=canvas();base.width=image.w;base.height=image.h
   base.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(image.data),image.w,image.h),0,0)
   const scale=Math.min(1,1000/Math.max(image.w,image.h))
   preview.width=Math.max(1,Math.round(image.w*scale));preview.height=Math.max(1,Math.round(image.h*scale))
   placeLogo();refresh()
   status.textContent=logoName||'Choose a logo to place over the image.'
  }catch(error){if(token===revision)status.textContent=error.message}
 }
}
