import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, statfs, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const version='0.40.22'
const asset='https://github.com/ollama/ollama/releases/download/v'+version+'/ollama-windows-amd64.zip'
const bytes=1770695005
const checksum='8c07d3b7cdc20d8d5a5e129b44f2001e1bd55a06623c448ddcfa91673103f0a8'
const root=fileURLToPath(new URL('../runtime/ollama/',import.meta.url))
const directory=join(root,version)
const executable=join(directory,'ollama.exe')
const readyFile=join(root,'ready-'+version)
const models=join(root,'models')
export const managedModel='moondream:1.8b'
const supported=process.platform==='win32'&&process.arch==='x64'
let installing=false, progress=null, error=''

export function managedStatus(){
 return {supported,installing,progress,error,ready:supported&&existsSync(executable)&&existsSync(readyFile)}
}

function availablePort(){
 return new Promise((resolve,reject)=>{
  const reservation=createServer()
  reservation.once('error',reject)
  reservation.listen(0,'127.0.0.1',()=>{
   const port=reservation.address().port
   reservation.close(error=>error?reject(error):resolve(port))
  })
 })
}
function subprocess(command,args,options){
 return new Promise((resolve,reject)=>{
  const child=spawn(command,args,{windowsHide:true,stdio:'ignore',...options})
  child.once('error',reject)
  child.once('exit',code=>code===0?resolve():reject(Error('A local setup command ended with code '+code+'.')))
 })
}

export async function useRuntime(run,signal){
 signal.throwIfAborted()
 const port=await availablePort()
 const host='127.0.0.1:'+port
 const endpoint='http://'+host+'/api/'
 const child=spawn(executable,['serve'],{
  cwd:directory,windowsHide:true,stdio:'ignore',
  env:{...process.env,OLLAMA_HOST:host,OLLAMA_MODELS:models,OLLAMA_NO_CLOUD:'1',OLLAMA_MAX_LOADED_MODELS:'1',OLLAMA_ORIGINS:'http://127.0.0.1'},
 })
 let processError
 child.once('error',error=>{processError=error})
 try{
  const deadline=Date.now()+30000
  let started=false
  while(Date.now()<deadline){
   signal.throwIfAborted()
   if(processError||child.exitCode!==null)throw Error('The portable Ollama service could not start.')
   try{
    const reply=await fetch(endpoint+'version',{signal:AbortSignal.any([signal,AbortSignal.timeout(1000)]),redirect:'error'})
    if(reply.ok&&(await reply.json()).version===version){started=true;break}
   }catch{}
   await delay(250,undefined,{signal})
  }
  if(!started)throw Error('The portable Ollama service did not respond.')
  return await run(endpoint)
 }finally{
  if(child.pid&&child.exitCode===null&&child.signalCode===null){
   await subprocess('taskkill.exe',['/PID',String(child.pid),'/T','/F']).catch(()=>child.kill())
  }
 }
}

async function downloadRuntime(){
 const free=await statfs(root)
 if(free.bavail*free.bsize<9_000_000_000)throw Error('Free at least 9 GB on the Patchbrush drive before setup.')
 const zip=join(root,'ollama-'+version+'.zip')
 const partial=zip+'.part'
 const staging=join(root,'.extract-'+randomUUID())
 try{
  if(!existsSync(zip)){
   progress={message:'Downloading the portable Ollama runtime',current:0,total:bytes}
   await unlink(partial).catch(ex=>{if(ex.code!=='ENOENT')throw ex})
   const response=await fetch(asset,{signal:AbortSignal.timeout(45*60*1000)})
   if(!response.ok||!response.body)throw Error('Ollama runtime download failed (HTTP '+response.status+').')
   const count=new Transform({
    transform(chunk,_encoding,callback){
     progress.current+=chunk.length
     callback(progress.current>bytes?Error('The Ollama archive is larger than expected.'):null,chunk)
    },
   })
   await pipeline(Readable.fromWeb(response.body),count,createWriteStream(partial,{flags:'wx'}))
   await rename(partial,zip)
  }
  progress={message:'Verifying the Ollama download'}
  const hash=createHash('sha256')
  for await(const chunk of createReadStream(zip))hash.update(chunk)
  if(hash.digest('hex')!==checksum){
   await unlink(zip)
   throw Error('Ollama download verification failed. Try setup again.')
  }
  progress={message:'Extracting the portable Ollama runtime'}
  await mkdir(staging)
  await subprocess('powershell.exe',['-NoProfile','-NonInteractive','-Command',
   'Expand-Archive -LiteralPath $env:PATCHBRUSH_OLLAMA_ZIP -DestinationPath $env:PATCHBRUSH_OLLAMA_STAGE -ErrorAction Stop'],{
   env:{...process.env,PATCHBRUSH_OLLAMA_ZIP:zip,PATCHBRUSH_OLLAMA_STAGE:staging},
  })
  if(!existsSync(join(staging,'ollama.exe')))throw Error('The archive did not contain the Ollama executable.')
  await rename(staging,directory)
  await unlink(zip)
 }finally{
  await unlink(partial).catch(()=>{})
  if(dirname(resolve(staging))===resolve(root))await rm(staging,{recursive:true,force:true}).catch(()=>{})
 }
}

async function pullModel(endpoint){
 progress={message:'Downloading the Moondream vision model'}
 const response=await fetch(endpoint+'pull',{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:managedModel,stream:true}),
  signal:AbortSignal.timeout(45*60*1000),redirect:'error',
 })
 if(!response.ok||!response.body)throw Error('The local Ollama model download failed (HTTP '+response.status+').')
 let partial='',finished=false
 const decoder=new TextDecoder()
 function update(line){
  if(!line.trim())return
  const item=JSON.parse(line)
  if(item.error)throw Error(item.error)
  if(item.status==='success')finished=true
  if(item.total&&Number.isFinite(item.completed)){
   progress={message:'Downloading Moondream model files',current:item.completed,total:item.total}
  }else if(!finished)progress={message:'Preparing the Moondream vision model'}
 }
 for await(const chunk of response.body){
  const lines=(partial+decoder.decode(chunk,{stream:true})).split('\n')
  partial=lines.pop()
  for(const line of lines)update(line)
 }
 update(partial+decoder.decode())
 if(!finished)throw Error('The model download ended before it completed.')
}

async function lockSetup(path){
 const create=()=>writeFile(path,String(process.pid),{flag:'wx'})
 try{await create()}
 catch(error){
  if(error.code!=='EEXIST')throw error
  const owner=Number(await readFile(path,'utf8'))
  let alive=true
  if(Number.isSafeInteger(owner)&&owner>0){
   try{process.kill(owner,0)}catch(error){alive=error.code!=='ESRCH'}
  }
  if(alive)throw Error('Another Patchbrush window is setting up visual search.')
  await unlink(path)
  await create()
 }
}
async function install(){
 await mkdir(models,{recursive:true})
 const lock=join(root,'setup.lock')
 await lockSetup(lock)
 try{
  if(!existsSync(executable))await downloadRuntime()
  await useRuntime(pullModel,new AbortController().signal)
  await writeFile(readyFile,managedModel)
 }finally{await unlink(lock).catch(()=>{})}
}

export function startManagedSetup(){
 if(!supported)throw Error('One-click Ollama setup requires Windows x64.')
 if(installing||managedStatus().ready)return
 installing=true
 error=''
 progress={message:'Preparing local Ollama setup'}
 install().catch(ex=>{error=ex.message}).finally(()=>{installing=false;progress=null})
}
