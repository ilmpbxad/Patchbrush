import { setTimeout as delay } from 'node:timers/promises'

import { managedModel, managedStatus, useRuntime } from './managed-ollama.mjs'

const externalEndpoint='http://127.0.0.1:11434/api/'
const externalModel=process.env.PATCHBRUSH_VISION_MODEL?.trim()||''
const limit=8
export function status(){
 const setup=managedStatus()
 return {model:externalModel||(setup.ready?managedModel:''),limit,setup:externalModel?null:setup}
}
export function validBatch(images){
 return Array.isArray(images)&&images.length>0&&images.length<=limit&&images.every(image=>
  typeof image==='string'&&image.length<=160_000&&/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(image))
}

async function call(endpoint,path,payload,signal,timeout=45000){
 const options=payload===undefined?{}:{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),
 }
 let response
 try{response=await fetch(endpoint+path,{...options,signal:AbortSignal.any([signal,AbortSignal.timeout(timeout)]),redirect:'error'})}
 catch(error){
  if(signal.aborted)throw error
  throw Error('The local Ollama runtime did not respond.')
 }
 if(!response.ok)throw Error('Local Ollama '+path+' returned HTTP '+response.status+'.')
 return response.json()
}

export async function waitForIdle(patchbrushBusy,forgeProgress,signal){
 const expires=Date.now()+120000
 while(Date.now()<expires){
  signal.throwIfAborted()
  if(!patchbrushBusy()){
   let state
   try{state=await forgeProgress()}
   catch(error){if(error.cause?.code!=='ECONNREFUSED')throw error}
   signal.throwIfAborted()
   if(!patchbrushBusy()&&!(state?.state?.job_count>0))return
  }
  await delay(900,undefined,{signal})
 }
 throw Error('Forge is still running. Retry visual search when the job finishes.')
}

export async function describe(images,signal){
 if(externalModel)return describeWith(externalEndpoint,externalModel,images,signal)
 if(!managedStatus().ready)throw Error('Set up visual search first.')
 return useRuntime(endpoint=>describeWith(endpoint,managedModel,images,signal),signal)
}
async function describeWith(endpoint,model,images,signal){
 const tags=await call(endpoint,'tags',undefined,signal)
 const installed=tags.models?.find(item=>item.name===model||item.model===model)
 if(!installed||!(installed.size>10_000_000)||/(?:^|[:-])cloud(?:$|[:-])/i.test(model))
  throw Error('Configure an installed local Ollama vision model.')
 const info=await call(endpoint,'show',{model},signal)
 if(!info.capabilities?.includes('vision')||info.remote_host||info.remote_model)
  throw Error('The configured Ollama model must support local vision.')
 const results=[]
 try{
  for(const image of images){
   signal.throwIfAborted()
   const result=await call(endpoint,'generate',{
    model,images:[image],stream:false,keep_alive:'1m',
    prompt:'Describe this image.',
    options:{temperature:0,num_predict:80},
   },signal)
   if(typeof result.response!=='string')throw Error('The local model returned no description field.')
   results.push(result.response.trim().slice(0,420))
  }
  return results
 }finally{
  const cleanup=new AbortController()
  await call(endpoint,'generate',{model,keep_alive:0,stream:false},cleanup.signal,5000).catch(()=>{})
 }
}
