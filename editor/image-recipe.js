import { UPNG } from './upng.js'

const textLimit=262_144
const utf8=new TextDecoder('utf-8',{fatal:true})
const latin=bytes=>Array.from(bytes,b=>String.fromCharCode(b)).join('')

async function decompress(bytes){
 const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
 const chunks=[]
 let length=0
 try{
  for(;;){
   const {done,value}=await reader.read()
   if(done)break
   length+=value.length
   if(length>textLimit)throw Error('PNG recipe is too large.')
   chunks.push(value)
  }
 }finally{await reader.cancel().catch(()=>{})}
 return new Uint8Array(await new Blob(chunks).arrayBuffer())
}

export async function pngRecipe(file){
 const header=new Uint8Array(await file.slice(0,65536).arrayBuffer())
 if(header.length<8||header.subarray(0,8).join()!=='137,80,78,71,13,10,26,10')return ''
 const range=async(start,end)=>end<=header.length?header.subarray(start,end):new Uint8Array(await file.slice(start,end).arrayBuffer())
 for(let cursor=8;cursor+12<=file.size;){
  const prefix=await range(cursor,cursor+8)
  const length=new DataView(prefix.buffer,prefix.byteOffset).getUint32(0)
  const end=cursor+12+length
  if(end>file.size)throw Error('The PNG is incomplete.')
  const kind=latin(prefix.subarray(4))
  if(kind==='IEND')break
  if(['tEXt','iTXt','zTXt'].includes(kind)&&length>=11){
   const key=await range(cursor+8,cursor+19)
   if(key[10]===0&&latin(key.subarray(0,10))==='parameters'){
    if(length>textLimit)throw Error('PNG recipe is too large.')
    const chunk=await range(cursor,cursor+12+length)
    const payload=chunk.subarray(8,-4)
    const keyEnd=10
    if((UPNG.crc.crc(chunk,4,length+4)>>>0)!==new DataView(chunk.buffer,chunk.byteOffset).getUint32(length+8))throw Error('The PNG recipe is damaged.')
    const offset=keyEnd+1
    if(kind==='tEXt'){
     try{return utf8.decode(payload.subarray(offset))}catch{return latin(payload.subarray(offset))}
    }
    if(kind==='zTXt'&&payload[offset]===0)return latin(await decompress(payload.subarray(offset+1)))
    if(kind==='iTXt'&&[0,1].includes(payload[offset])&&payload[offset+1]===0){
     const language=payload.indexOf(0,offset+2)
     const translated=language<0?-1:payload.indexOf(0,language+1)
     if(translated>=0){
      const content=payload.subarray(translated+1)
      return utf8.decode(payload[offset]===1?await decompress(content):content)
     }
    }
   }
  }
  cursor=end
 }
 return ''
}

export function parseImageRecipe(text){
 const lines=text.replaceAll('\r\n','\n').replace(/\n+$/,'').split('\n')
 const tail=lines.at(-1)??''
 const entries=Array.from(tail.matchAll(/(?:^|,)\s*([\w][\w /-]*):\s*("(?:\\.|[^"\\])*"|[^,]*)(?=,|$)/g),([,key,value])=>{
  if(value.startsWith('"')){try{return [key,JSON.parse(value)]}catch{}}
  return [key,value.trim()]
 })
 const meta=Object.fromEntries(entries)
 if(!Object.hasOwn(meta,'Steps')||entries.length<3)return null
 lines.pop()
 const negative=lines.findIndex(line=>line.startsWith('Negative prompt:'))
 const settings={prompt:lines.slice(0,negative<0?undefined:negative).join('\n')}
 if(negative>=0)settings.negative=[lines[negative].slice(16).replace(/^ /,''),...lines.slice(negative+1)].join('\n')
 const hires=Object.keys(meta).some(key=>key.startsWith('Hires '))
 const workflow=hires||!Object.hasOwn(meta,'Denoising strength')?'txt2img':
  Object.keys(meta).some(key=>key.startsWith('Mask ')||key.startsWith('Inpaint'))?'inpaint':'img2img'
 const fields={Steps:'steps',Sampler:'sampler','Schedule type':'scheduler','CFG scale':'cfg','Distilled CFG Scale':'distilledCfg',
  'Denoising strength':hires?'hiresDenoise':'denoise','Hires upscale':'hiresScale','Hires upscaler':'hiresUpscaler',
  'Hires steps':'hiresSteps','Hires CFG Scale':'hiresCfg','Hires Distilled CFG Scale':'hiresDistilledCfg',
  'Hires prompt':'hiresPrompt','Hires negative prompt':'hiresNegative','Hires sampler':'hiresSampler','Hires schedule type':'hiresScheduler'}
 for(const [name,key] of Object.entries(fields))if(typeof meta[name]==='string'&&meta[name])settings[key]=meta[name]
 if(/^\d+$/.test(meta.Seed)&&Number(meta.Seed)<=4294967295)settings.seed=meta.Seed
 const size=/^(\d+)x(\d+)$/i.exec(meta.Size??'')
 if(size)[,settings.width,settings.height]=size
 const hiresSize=/^(\d+)x(\d+)$/i.exec(meta['Hires resize']??'')
 if(hiresSize)[,settings.hiresWidth,settings.hiresHeight]=hiresSize
 const moduleFields=Object.keys(meta).filter(key=>/^Hires Module \d+$/i.test(key)).sort((a,b)=>Number(a.split(' ').at(-1))-Number(b.split(' ').at(-1)))
 const hiresModules=moduleFields.map(key=>meta[key])
 const unhandled=Object.keys(meta).filter(key=>/^(VAE|Refiner|ControlNet|Hires checkpoint|Variation seed|Variation seed strength)/i.test(key))
 return {settings,workflow,hires,hiresModules,unhandled,model:meta.Model??'',hash:meta['Model hash']??'',seed:settings.seed??null}
}

function checkpointName(value){
 return value.split(/[\\/]/).at(-1).replace(/\s*\[[0-9a-f]+\]$/i,'').replace(/\.(safetensors|ckpt)$/i,'').toLowerCase()
}

export function planRecipe(recipe,controller,mode){
 const destination=controller.snapshot()
 const values={...recipe.settings}
 const skipped=[]
 if(recipe.hiresModules?.length){
  const recorded=recipe.hiresModules
  if(mode==='txt2img'&&recorded.length===1&&recorded[0]==='Use same choices')values.hiresModules=''
  else if(mode==='txt2img'&&recorded.length===1&&recorded[0]==='Built-in')values.hiresModules='[]'
  else if(mode==='txt2img'){
   const modules=recorded.map(name=>(destination.choices.hiresModules??[]).filter(module=>module===name||module.replace(/\.[^.]+$/,'')===name))
   if(modules.every(matches=>matches.length===1))values.hiresModules=JSON.stringify(modules.map(([name])=>name))
   else skipped.push(...recorded.filter((_,index)=>modules[index].length!==1).map(name=>'Hires module '+name))
  }else skipped.push('Hires VAE / Text Encoder')
 }
 if(recipe.model||recipe.hash){
  const matching=(destination.choices.checkpoint??[]).filter(value=>{
   const hash=/\[([0-9a-f]+)\]$/i.exec(value)?.[1]?.toLowerCase()
   const expected=recipe.hash.toLowerCase()
   return value&& (expected?hash&&(hash.startsWith(expected)||expected.startsWith(hash)):checkpointName(value)===checkpointName(recipe.model))
  })
  if(matching.length===1)values.checkpoint=matching[0]
  else skipped.push('checkpoint')
 }
 const normalized=value=>value.toLowerCase().replace(/[\s_-]+/g,'')
 for(const name of ['scheduler','hiresScheduler']){
  if(values[name])values[name]=(destination.choices[name]??[]).find(value=>normalized(value)===normalized(values[name]))??values[name]
 }
 if(mode==='hires'&&values.denoise!==undefined){values.hiresDenoise=values.denoise;delete values.denoise}
 const apply=[]
 for(const [field,value] of Object.entries(values)){
  if(Object.hasOwn(destination.settings,field)&&controller.accepts(field,value))apply.push([field,value])
  else skipped.push(field)
 }
 return {apply,skipped}
}

export function planLibraryDraft(recipe,controller,action){
 const mode=recipe.workflow==='txt2img'?'txt2img':'img2img'
 const settings={...recipe.settings,count:'1',batchSize:'1'}
 if(action==='variation')settings.seed='-1'
 if(mode==='txt2img'){
  Object.assign(settings,{
   hiresEnabled:recipe.hires?'on':'off',hiresPrompt:settings.hiresPrompt??'',hiresNegative:settings.hiresNegative??'',
   hiresSampler:settings.hiresSampler??'',hiresScheduler:settings.hiresScheduler??'',hiresCheckpoint:'',
  })
  if(recipe.hires){
   settings.hiresSteps??='0'
   settings.hiresWidth??='0'
   settings.hiresHeight??='0'
  }
 }
 const {apply,skipped}=planRecipe({...recipe,settings},controller,mode)
 const present=new Set(apply.map(([key])=>key))
 const missing=['prompt','negative','steps','sampler','scheduler','width','height','checkpoint'].filter(key=>!present.has(key))
 if(!present.has('seed'))missing.push('seed')
 if(recipe.hires&&!present.has('hiresUpscaler'))missing.push('hiresUpscaler')
 const warnings=[...new Set([...missing,...skipped,...recipe.unhandled])]
 const blocked=action==='regenerate'&&(mode!=='txt2img'||!present.has('seed')||
  Boolean((recipe.model||recipe.hash)&&!present.has('checkpoint'))||
  recipe.hires&&(!present.has('hiresUpscaler')||recipe.unhandled.includes('Hires checkpoint')||
   Boolean(recipe.hiresModules?.length&&!present.has('hiresModules'))))
 return {mode,apply,warnings,blocked}
}
