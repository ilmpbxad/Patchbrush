import { readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generationFields, creationFields, img2imgFields, extrasFields } from './editor/commands.js'

const file=process.env.PATCHBRUSH_SETTINGS_FILE || fileURLToPath(new URL('./Patchbrush.settings.json',import.meta.url))
const fields={inpaint:generationFields,txt2img:creationFields,img2img:img2imgFields,hires:[...creationFields,...extrasFields]}
let writes=Promise.resolve()

async function read(){
 try{
  const data=JSON.parse(await readFile(file,'utf8'))
  if(data?.version!==1||!data.defaults||!data.lastUsed)throw Error('Invalid settings format.')
  return data
 }catch(error){
  if(error.code==='ENOENT')return null
  throw Error('Check Patchbrush.settings.json. The existing file was left intact.',{cause:error})
 }
}
async function write(data){
 const temporary=join(dirname(file),'.patchbrush-settings-'+randomUUID()+'.tmp')
 try{
  await writeFile(temporary,JSON.stringify(data,null,2)+'\n',{flag:'wx'})
  await rename(temporary,file)
 }finally{
  await unlink(temporary).catch(()=>{})
 }
}
function serialize(task){
 const result=writes.then(task)
 writes=result.catch(()=>{})
 return result
}
const blank=()=>({version:1,defaults:{inpaint:{},txt2img:{},img2img:{},hires:{}},lastUsed:{}})
export function readSettingsFile(){
 return serialize(async()=>{
  const data=await read()
  if(data)return data
  const initial=blank()
  await write(initial)
  return initial
 })
}
export async function updateSettingsFile(update){
 const {mode,section,values}=update??{}
 if(!Object.hasOwn(fields,mode)||!['defaults','lastUsed'].includes(section)||!values||typeof values!=='object'||Array.isArray(values))return false
 if(!Object.entries(values).every(([key,value])=>fields[mode].includes(key)&&typeof value==='string'&&value.length<=20000))return false
 await serialize(async()=>{
  const data=await read()??blank()
  data[section][mode]=section==='defaults'?values:{...data[section][mode],...values}
  await write(data)
 })
 return true
}
