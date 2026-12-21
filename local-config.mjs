import {readFileSync} from 'node:fs'
import {writeFile,rename,unlink} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'

const file=process.env.PATCHBRUSH_LOCAL_CONFIG_FILE||fileURLToPath(new URL('./Patchbrush.local.json',import.meta.url))
function readConfig(){
 try{
  const saved=JSON.parse(readFileSync(file,'utf8'))
  if(saved?.version!==1||
     ['forgePort','batchCount','batchSize'].some(name=>saved[name]!==undefined&&!validNumber(name,saved[name]))||
     (saved.forgeHost!==undefined&&!validForgeHost(saved.forgeHost))||
     (saved.sdxl!==undefined&&!validSdxl(saved.sdxl)))throw Error('Invalid configuration.')
  return saved
 }catch(error){
  if(error.code==='ENOENT')return {version:1}
  throw Error('Check Patchbrush.local.json. The file was left intact.')
 }
}
export const sdxlFields={
 sdxl_crop_top:{label:'Crop top',min:0,max:1024,step:1},
 sdxl_crop_left:{label:'Crop left',min:0,max:1024,step:1},
 sdxl_refiner_low_aesthetic_score:{label:'Refiner low aesthetic score',min:0,max:10,step:.1},
 sdxl_refiner_high_aesthetic_score:{label:'Refiner high aesthetic score',min:0,max:10,step:.1},
 sdxl_zero_neg:{label:'Zero conditioning for an empty negative prompt'},
}
function validForgeHost(value){
 if(typeof value!=='string')return false
 if(value==='localhost'||value==='::1')return true
 const octets=value.split('.')
 return octets.length===4&&octets[0]==='127'&&octets.every(part=>/^(0|[1-9]\d{0,2})$/.test(part)&&Number(part)<=255)
}
function validNumber(name,value){
 return Number.isSafeInteger(value)&&value>=1&&(name!=='forgePort'||value<=65535)
}
function validSdxl(values){
 if(!values||typeof values!=='object'||Array.isArray(values))return false
 return Object.entries(values).every(([name,value])=>{
  if(!Object.hasOwn(sdxlFields,name))return false
  const {min,max,step}=sdxlFields[name]
  if(!step)return typeof value==='boolean'
  return typeof value==='number'&&value>=min&&value<=max&&Math.abs(value/step-Math.round(value/step))<1e-8
 })
}
export const localConfig=readConfig()
const forgeHost=localConfig.forgeHost??'127.0.0.1'
export const forgeOrigin='http://'+(forgeHost==='::1'?'[::1]':forgeHost)+':'+(localConfig.forgePort??7866)
export const chatKey=()=>localConfig.chatKey||process.env.OPENAI_API_KEY?.trim()
export const imageKey=()=>localConfig.imageKey||process.env.PATCHBRUSH_IMAGE_API_KEY?.trim()||chatKey()
export function configurationSummary(limits,saved=readConfig()){
 return {
  forgeHost:saved.forgeHost??'127.0.0.1',forgePort:saved.forgePort??7866,batchCount:saved.batchCount??limits.count,batchSize:saved.batchSize??limits.batchSize,
  activeOrigin:forgeOrigin,activePort:localConfig.forgePort??7866,sdxl:saved.sdxl??{},sdxlFields,
  chatKeySaved:Boolean(saved.chatKey),imageKeySaved:Boolean(saved.imageKey),
  chatConfigured:Boolean(chatKey()),imageConfigured:Boolean(imageKey()),
 }
}
let writes=Promise.resolve()
async function writeConfig(saved){
 const temporary=join(dirname(file),'.patchbrush-local-'+randomUUID()+'.tmp')
 try{
  await writeFile(temporary,JSON.stringify(saved,null,2)+'\n',{flag:'wx',mode:0o600})
  await rename(temporary,file)
 }catch{throw Error('Could not save Patchbrush.local.json.')}
 finally{await unlink(temporary).catch(()=>{})}
}
export function saveForgeLauncher(launcher){
 const task=writes.then(()=>writeConfig({...readConfig(),forgeLauncher:launcher}))
 writes=task.catch(()=>{})
 return task
}
export function saveLocalConfig(body,limits){
 const task=writes.then(async()=>{
  const saved=readConfig()
  for(const field of ['forgePort','batchCount','batchSize']){
   const value=body?.[field]
   if(!validNumber(field,value)){
    throw Error('Enter a valid localhost port and positive batch limits.')
   }
   saved[field]=value
  }
  if(body?.forgeHost!==undefined){
   if(!validForgeHost(body.forgeHost))throw Error('Forge host must be localhost, ::1, or a 127.x.x.x loopback address.')
   saved.forgeHost=body.forgeHost
  }
  const values=body.sdxl
  if(!validSdxl(values))throw Error('Invalid SDXL override.')
  saved.sdxl=values
  for(const field of ['chatKey','imageKey']){
   if(!Object.hasOwn(body,field))continue
   const value=body[field]
   if(value===null){delete saved[field];continue}
   if(typeof value!=='string'||!value.trim()||value.length>512||!/^[^\s]+$/.test(value))throw Error('Enter an API key without whitespace.')
   saved[field]=value
  }
  await writeConfig(saved)
  localConfig.chatKey=saved.chatKey
  localConfig.imageKey=saved.imageKey
  return configurationSummary(limits,saved)
 })
 writes=task.catch(()=>{})
 return task
}
