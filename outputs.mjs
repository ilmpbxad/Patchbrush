import { link, lstat, mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { validateCompletedPNG } from './editor/png.js'
import { encodeJpeg } from './providers/jpeg.mjs'

const folder=process.env.PATCHBRUSH_OUTPUTS_DIR||fileURLToPath(new URL('./outputs',import.meta.url))
const modes=['inpaint','txt2img','img2img','extras','sunburst']
const editIdPattern=/^[0-9a-f-]{36}$/
const editParts=['base','mask','sketch']
const dayPattern=/^\d{4}-\d{2}-\d{2}$/
const namePattern=/^\d{6}-[0-9a-f-]{36}-\d+\.png$/
const upscaleMode='upscale-only'
const upscaleName=/^([1-9]\d*)\.(png|jpe?g)$/i
const format=new Intl.DateTimeFormat('sv-SE',{dateStyle:'short',timeStyle:'medium',timeZone:process.env.PATCHBRUSH_OUTPUT_TIME_ZONE})
export function archiveDate(date=new Date()){
 const [day,time]=format.format(date).split(' ')
 return {day,time:time.replaceAll(':','')}
}

async function directory(path,create=false){
 if(create)try{await mkdir(path)}catch(error){if(error.code!=='EEXIST')throw error}
 const info=await lstat(path)
 if(!info.isDirectory()||info.isSymbolicLink())throw Error('The Patchbrush outputs directory must be a local folder.')
 return path
}
async function editFolder(id,create=false){
 if(!editIdPattern.test(id))throw Error('Invalid edit identifier.')
 await directory(folder,create)
 await directory(join(folder,'.edits'),create)
 return directory(join(folder,'.edits',id),create)
}
async function atomicWrite(file,bytes,exclusive=false){
 const partial=file+'.'+randomUUID()+'.tmp'
 let handle
 try{
  handle=await open(partial,'wx')
  await handle.writeFile(bytes)
  await handle.close()
  handle=undefined
  if(exclusive)await link(partial,file)
  else await rename(partial,file)
 }finally{
  await handle?.close().catch(()=>{})
  await unlink(partial).catch(()=>{})
 }
}
async function upscaleDirectory(create=false){
 await directory(folder,create)
 return directory(join(folder,upscaleMode),create)
}
async function saveUpscalePair(bytes,width,height){
 const size=validateCompletedPNG(bytes,width,height)
 if(size.w*size.h>32_000_000)throw Error('The output dimensions exceed the supported PNG size.')
 const jpeg=await encodeJpeg(bytes)
 const dir=await upscaleDirectory(true)
 let next=1n
 for(const name of await readdir(dir)){
  const match=upscaleName.exec(name)
  if(match&&BigInt(match[1])>=next)next=BigInt(match[1])+1n
 }
 for(;;next++){
  const path=join(dir,next+'.png')
  try{await atomicWrite(path,bytes,true)}catch(error){if(error.code==='EEXIST')continue;throw error}
  try{await atomicWrite(join(dir,next+'.jpg'),jpeg,true)}catch(error){
   await unlink(path)
   if(error.code==='EEXIST')continue
   throw error
  }
  return {path:upscaleMode+'/'+next+'.png',jpg:upscaleMode+'/'+next+'.jpg'}
 }
}
export async function saveEditPart(id,part,bytes,width,height){
 if(!editParts.includes(part))throw Error('Invalid edit attachment.')
 validateCompletedPNG(bytes,width,height)
 await atomicWrite(join(await editFolder(id,true),part+'.png'),bytes)
}
export async function finishEdit(id,edit){
 await atomicWrite(join(await editFolder(id),'edit.json'),JSON.stringify(edit,null,2)+'\n')
}
export async function readEdit(id,part){
 if(part&&!editParts.includes(part))return null
 try{
  const path=join(await editFolder(id),part?part+'.png':'edit.json')
  const stat=await lstat(path)
  if(!stat.isFile()||stat.isSymbolicLink())return null
  const bytes=await readFile(path)
  return part?bytes:JSON.parse(bytes)
 }catch(error){if(error.code==='ENOENT')return null;throw error}
}
async function destination(mode,day,create){
 if(!modes.includes(mode)||!dayPattern.test(day))throw Error('Invalid output location.')
 await directory(folder,create)
 await directory(join(folder,mode),create)
 return directory(join(folder,mode,day),create)
}

export async function saveOutput(mode,stamp,id,number,bytes,width,height){
 if(!/^[0-9a-f-]{36}$/.test(id)||!Number.isInteger(number)||number<1)throw Error('Invalid output identifier.')
 const size=validateCompletedPNG(bytes,width,height)
 if(!size.w||!size.h||size.w*size.h>32_000_000)throw Error('The output dimensions exceed the supported PNG size.')
 const dir=await destination(mode,stamp.day,true)
 const name=stamp.time+'-'+id+'-'+number+'.png'
 await atomicWrite(join(dir,name),bytes)
 return mode+'/'+stamp.day+'/'+name
}

export async function saveForgeResults(result,mode,stamp,id,width,height){
 const files=[],warnings=[]
 for(const entry of result.candidates??[]){
  if(entry.kind!=='sample')continue
  const number=entry.sampleIndex+1
  try{
   const raw=result.response.images[entry.imageIndex].replace(/^data:image\/png;base64,/,'')
   const bytes=Buffer.from(raw,'base64')
   files.push(mode===upscaleMode?{number,...await saveUpscalePair(bytes,width,height)}:
    {number,path:await saveOutput(mode,stamp,id,number,bytes,width,height)})
  }catch(error){warnings.push('Could not save candidate '+number+': '+(error.code||error.message))}
 }
 return {files,warnings}
}
export async function listOutputs(){
 await directory(folder,true)
 const files=[],editCache=new Map()
 try{
  const dir=await upscaleDirectory()
  for(const entry of await readdir(dir,{withFileTypes:true})){
   if(!entry.isFile()||!upscaleName.test(entry.name)||!entry.name.endsWith('.png'))continue
   const stat=await lstat(join(dir,entry.name)).catch(error=>{if(error.code!=='ENOENT')throw error})
   if(stat?.isFile()&&!stat.isSymbolicLink())files.push({path:upscaleMode+'/'+entry.name,name:entry.name,size:stat.size,lastModified:stat.mtimeMs})
  }
 }catch(error){if(error.code!=='ENOENT')throw error}
 for(const mode of modes){
  let days
  try{days=await readdir(await directory(join(folder,mode)),{withFileTypes:true})}
  catch(error){if(error.code==='ENOENT')continue;throw error}
  for(const day of days){
   if(!day.isDirectory()||!dayPattern.test(day.name))continue
   const path=await destination(mode,day.name)
   for(const entry of await readdir(path,{withFileTypes:true})){
    if(!entry.isFile()||!namePattern.test(entry.name))continue
    const stat=await lstat(join(path,entry.name)).catch(error=>{if(error.code!=='ENOENT')throw error})
    if(!stat?.isFile()||stat.isSymbolicLink())continue
    const file={path:mode+'/'+day.name+'/'+entry.name,name:entry.name,size:stat.size,lastModified:stat.mtimeMs}
    if(mode==='inpaint'){
     const id=entry.name.slice(7,43)
     if(!editCache.has(id))editCache.set(id,await readEdit(id).catch(()=>null))
     const history=editCache.get(id)
     if(history?.outputs?.includes(file.path))file.editId=id
    }
    files.push(file)
   }
  }
 }
 return {files}
}
export function matchOutputPath(path){
 const upscale=/^\/api\/outputs\/upscale-only\/([1-9]\d*\.png)$/.exec(path)
 if(upscale)return [upscaleMode,null,upscale[1]]
 const match=/^\/api\/outputs\/([a-z0-9]+)\/([^/]+)\/([^/]+)$/.exec(path)
 if(!match)return null
 const [,mode,day,name]=match
 return modes.includes(mode)&&dayPattern.test(day)&&namePattern.test(name)?[mode,day,name]:null
}
export async function serveOutput(response,mode,day,name,range){
 const upscale=mode===upscaleMode
 if(upscale?!/^[1-9]\d*\.png$/.test(name):!namePattern.test(name))return false
 let handle
 try{
  const path=join(await (upscale?upscaleDirectory():destination(mode,day)),name)
  const stat=await lstat(path)
  if(!stat.isFile()||stat.isSymbolicLink())return false
  handle=await open(path,'r')
  const {size}=await handle.stat()
  let start=0,end=size-1
  if(range){
   const selected=/^bytes=(\d+)-(\d+)$/.exec(range)
   start=Number(selected?.[1]);end=Math.min(Number(selected?.[2]),size-1)
   if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end){
    await handle.close()
    response.writeHead(416,{'Content-Range':'bytes */'+size}).end()
    return true
   }
  }
  const headers={'Content-Type':'image/png','Content-Length':end-start+1,'Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff','Cache-Control':'private, max-age=600'}
  if(range)headers['Content-Range']='bytes '+start+'-'+end+'/'+size
  response.writeHead(range?206:200,headers)
  const stream=handle.createReadStream({start,end})
  stream.on('error',()=>response.destroy())
  response.on('close',()=>stream.destroy())
  stream.pipe(response)
  return true
 }catch(error){
  await handle?.close().catch(()=>{})
  if(error.code==='ENOENT')return false
  throw error
 }
}
