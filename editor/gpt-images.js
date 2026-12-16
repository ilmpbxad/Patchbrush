import { bounds } from './pixels.js'

export const defaultImageModel='gpt-image-2.5-sunburst'
export const imageModels=Object.freeze({
 'gpt-image-2.6-sunburst':{label:'GPT Image 2.6 Sunburst',advanced:true},
 'gpt-image-2.6-flare':{label:'GPT Image 2.6 Flare',advanced:true},
 'gpt-image-2.5-sunburst':{label:'GPT Image 2.5 Sunburst',advanced:true,experimentalLarge:true},
 'gpt-image-2.5-flare':{label:'GPT Image 2.5 Flare',advanced:true,experimentalLarge:true},
 'gpt-image-2':{label:'GPT Image 2',advanced:false},
})
export const baseImageQualities=['auto','low','medium','high']
export const imageBackgrounds=['auto','opaque','transparent']
export const imageComplexities=['default','low','medium','high']
export function imageQualities(model){
 return imageModels[model]?.advanced?[...baseImageQualities,'xhigh','max']:baseImageQualities
}
export const imageSizeRules='Use edges divisible by 16, up to 3840 px, a ratio no wider than 3:1 in either orientation, and 655,360–8,294,400 total pixels.'
export function validImageSize(size){
 if(size==='auto')return true
 if(typeof size!=='string'||!/^\d{1,4}x\d{1,4}$/.test(size))return false
 const [width,height]=size.split('x').map(Number)
 const pixels=width*height
 return width<=3840&&height<=3840&&width%16===0&&height%16===0&&
  Math.max(width,height)<=3*Math.min(width,height)&&pixels>=655360&&pixels<=8294400
}

// Standard Images API rates in USD per million tokens, December 2026.
const imageRates={textInput:5,imageInput:8,imageOutput:30}
const squareOutputTokens={
 'gpt-image-2':{low:272,medium:1056,high:4160},
 '2.5':{low:196,medium:439,high:1756,xhigh:3122,max:7024},
 '2.6':{low:824,medium:1449,high:1756,xhigh:3122,max:7024},
}
const dollars=(tokens,rate)=>tokens*rate/1_000_000
export function imageOutputEstimate(model,size,quality){
 if(!validImageSize(size)||!Object.hasOwn(imageModels,model))return null
 const tiers=squareOutputTokens[model==='gpt-image-2'?model:model.split('-')[2]]
 const counts=quality==='auto'?[tiers.low,tiers.max??tiers.high]:[tiers[quality]]
 if(counts.some(count=>!Number.isFinite(count)))return null
 return {tokens:counts,usd:counts.map(count=>dollars(count,imageRates.imageOutput)),example:size!=='1024x1024'}
}
export function imageUsageEstimate(usage){
 const text=usage?.input_tokens_details?.text_tokens
 const images=usage?.input_tokens_details?.image_tokens
 const output=usage?.output_tokens_details?.image_tokens??usage?.output_tokens
 const total=usage?.total_tokens
 const valid=value=>Number.isSafeInteger(value)&&value>=0
 if(![text,images,output,total].some(valid))return null
 const usd=[text,images,output].every(valid)?dollars(text,imageRates.textInput)+dollars(images,imageRates.imageInput)+dollars(output,imageRates.imageOutput):null
 return {text,images,output,total,usd}
}

export function imageEditRecipe(current,commands){
 const fields={
  'gpt-image-intent':'intent','gpt-image-model':'model','sunburst-quality':'sunburstQuality',
  'gpt-image-size':'outputSize','gpt-image-background':'background','gpt-image-complexity':'complexity',
  'gpt-edit-scope':'editScope','gpt-context-padding':'contextPadding',
 }
 const recipe={...current}
 for(const command of commands){
  if(command.type==='editor-text'&&Object.hasOwn(fields,command.field))recipe[fields[command.field]]=command.value
 }
 const {intent,model,editScope,outputSize}=recipe
 const quality={auto:'Automatic',low:'Low',medium:'Medium',high:'High',xhigh:'Extra high',max:'Maximum'}
 const mode={create:'Create image','whole-edit':'Edit whole image',edit:'Inpaint target'}
 const title=value=>value.charAt(0).toUpperCase()+value.slice(1)
 const dimensions=outputSize==='auto'?'Automatic':outputSize.replace('x',' × ')+' px'
 const matching=current.matchInputSize&&!commands.some(command=>command.field==='gpt-image-size')&&intent!=='create'
 return [
  ['Mode',mode[intent]],['Image model',imageModels[model]?.label??model],
  ['Quality',quality[recipe.sunburstQuality]],['Complexity',!imageModels[model]?.advanced?'Unavailable':recipe.complexity==='default'?'Model default':title(recipe.complexity)],
  ['Output background',recipe.background==='auto'?'Automatic':title(recipe.background)],
  ['Output size',matching?'Match input · '+dimensions:dimensions],
  ...(intent==='edit'?[['Send to GPT',editScope==='crop'?'Mask crop with context':'Full image'],...(editScope==='crop'?[['Context padding',recipe.contextPadding+' px']]:[])]:[]),
  ['References',String(recipe.referenceCount)],
 ]
}

const maxExtraReferences=5
const accepted=/\.(png|jpe?g|webp)$/i

async function imagePreview(file){
 const bitmap=await createImageBitmap(file)
 try{
  const ratio=Math.min(1,1024/Math.max(bitmap.width,bitmap.height))
  const canvas=document.createElement('canvas')
  canvas.width=Math.max(1,Math.round(bitmap.width*ratio))
  canvas.height=Math.max(1,Math.round(bitmap.height*ratio))
  const context=canvas.getContext('2d')
  context.fillStyle='#fff'
  context.fillRect(0,0,canvas.width,canvas.height)
  context.drawImage(bitmap,0,0,canvas.width,canvas.height)
  return {url:canvas.toDataURL('image/jpeg',.85),w:bitmap.width,h:bitmap.height}
 }finally{bitmap.close()}
}

export function connectImageReferences(panel,{edit,remove,openPrimary,replacePrimary}){
 panel.innerHTML=`
 <div class="row"><button type="button" data-add>Add reference images</button><small data-count></small></div>
 <input type="file" accept="image/png,image/jpeg,image/webp" multiple hidden>
 <ol aria-label="References in attachment order"></ol>
 <small data-message role="status"></small>`
 const input=panel.querySelector('input'),list=panel.querySelector('ol')
 const add=panel.querySelector('[data-add]'),message=panel.querySelector('[data-message]')
 let references=[], adding=false, primary
 function action(label,handler,disabled=false){
  const button=document.createElement('button')
  button.type='button';button.textContent=label;button.onclick=handler;button.disabled=disabled
  return button
 }
 function render(){
  add.disabled=adding||references.length>=maxExtraReferences
  panel.querySelector('[data-count]').textContent=references.length+' of '+maxExtraReferences+' additional references'
  const cards=references.map((reference,index)=>{
   const item=document.createElement('li'),row=document.createElement('div')
   const image=document.createElement('img'),name=document.createElement('small')
   image.src=reference.url;image.alt=''
   name.textContent=reference.name
   const move=step=>{
    const next=references.slice()
    const other=next[index+step]
    next[index+step]=next[index]
    next[index]=other
    references=next
    render()
   }
   const scope=document.createElement('small')
   scope.dataset.referenceScope=String(index)
   row.append(image,name,scope,action('Mask reference',()=>edit(reference)),action('Move earlier',()=>move(-1),index===0),
    action('Move later',()=>move(1),index===references.length-1),
    action('Remove',()=>{references=references.filter(item=>item!==reference);remove(reference);render()}))
   item.append(row)
   return item
  })
  if(primary){
   const item=document.createElement('li'),row=document.createElement('div')
   item.setAttribute('data-primary-reference','')
   const open=action('',openPrimary)
   open.className='gpt-primary-reference'
   const image=document.createElement('img'),name=document.createElement('span'),scope=document.createElement('small')
   image.src=primary.url;image.alt=''
   name.textContent='Primary reference · '+primary.name
   scope.setAttribute('data-primary-scope','')
   open.append(image,name)
   row.append(open,scope,action('Replace image',replacePrimary))
   item.append(row)
   cards.unshift(item)
  }
  list.replaceChildren(...cards)
  refreshMasks()
 }
 function referenceDimensions(state,original){
  const crop=state&&bounds(state)
  const {w,h}=crop??original
  return (crop?'Masked crop':'Whole image')+' · '+w+' × '+h+' px'
 }
 function refreshMasks(){
  const primaryScope=list.querySelector('[data-primary-scope]')
  if(primaryScope&&primary)primaryScope.textContent=referenceDimensions(primary.state,primary.state)
  for(const [index,reference] of references.entries()){
   const label=list.querySelector('[data-reference-scope="'+index+'"]')
   if(label)label.textContent=referenceDimensions(reference.state,reference)
  }
 }
 add.onclick=()=>input.click()
 async function addFiles(files){
  if(adding)return 0
  const rejected=[]
  let added=0
  adding=true;render()
  for(const file of files){
   if(references.length>=maxExtraReferences){rejected.push('Additional reference limit reached.');break}
   if(!accepted.test(file.name)){rejected.push('Skipped '+file.name+'. Choose a PNG, JPEG or WebP.');continue}
   try{
    references=[...references,{file,name:file.name,...await imagePreview(file)}]
    added++
   }catch{rejected.push('Could not read '+file.name+'.')}
  }
  adding=false;render()
  message.textContent=[added?'Added '+added+' '+(added===1?'reference.':'references.'):'',...rejected].join(' ')
  return added
 }
 input.onchange=()=>{const files=Array.from(input.files);input.value='';return addFiles(files)}
 render()
 return {list:()=>references,open:()=>add.click(),addFiles,refreshMasks,setPrimary(file,state){
  if(primary)URL.revokeObjectURL(primary.url)
  primary={name:file.name,url:URL.createObjectURL(file),state}
  render()
 }}
}
