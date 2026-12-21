import { randomUUID } from 'node:crypto'
import { configurationSummary, saveLocalConfig, sdxlFields } from './local-config.mjs'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { readSettingsFile, updateSettingsFile } from './settings.mjs'
import * as forge from './providers/forge.mjs'
import { startManagedSetup } from './providers/managed-ollama.mjs'
import * as vision from './providers/vision.mjs'
import * as sunburst from './providers/sunburst.mjs'
import * as plan from './providers/chatgpt-plan.mjs'
import * as assistant from './providers/assistant.mjs'
import { PROCESSING_BUDGET, MIN_PROCESSING_PERCENT, MAX_PROCESSING_PERCENT, MAX_INPAINT_EDGE } from './editor/pixels.js'
import { generationFields, softInpaintingFields } from './editor/commands.js'

import { archiveDate, finishEdit, listOutputs, matchOutputPath, readEdit, saveEditPart, saveForgeResults, saveOutput, serveOutput } from './outputs.mjs'
import { extrasDimensions, hiresDimensions, standaloneLatentUpscaler, parseHiresModules } from './editor/hires.js'

const host = '127.0.0.1'
const port = Number(process.env.PATCHBRUSH_PORT || 7870)
const origin = 'http://' + host + ':' + port
const localHost = host + ':' + port
const assets = new Map([
 ['/', ['index.html', 'text/html']],
 ['/Patchbrush.ico', ['Patchbrush.ico', 'image/vnd.microsoft.icon']],
 ['/editor/editor.css', ['editor/editor.css', 'text/css']],
 ...['ui', 'upng', 'png', 'pixels', 'generation', 'creation', 'forge-client', 'assistant', 'commands', 'hires', 'settings', 'recipe-copy', 'image-recipe', 'image-library', 'gpt-images', 'local-config', 'logo-overlay'].map(name => {
  const file = 'editor/' + name + '.js'
  return ['/' + file, [file, 'text/javascript']]
 }),
])
let sunburstRunning=false,stopping=false
let active, visionWaiting=false, visionRunning=false
const inpaintArchives=new Map()

function reply(response, status, body, type = 'application/json') {
 response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
 response.end(type === 'application/json' ? JSON.stringify(body) : body)
}

async function readBody(request,maxBytes=96*1024*1024) {
 const chunks = []
 let length = 0
 for await (const chunk of request.iterator({ destroyOnReturn: false })) {
  length += chunk.length
  if (length > maxBytes) {
   request.resume()
   break
  }
  chunks.push(chunk)
 }
 if (length > maxBytes) throw Error('Generation request is too large.')
 return Buffer.concat(chunks)
}

async function readJSON(request){
 const bytes=await readBody(request)
 try {
  return JSON.parse(bytes)
 } catch {
  throw Error('Invalid JSON request.')
 }
}

const sharedNumbers = [['steps',1,150,true], ['cfg',0,30], ['distilledCfg',0,30], ['seed',-1,4294967295,true]]

function validNumbers(settings, fields) {
 return fields.every(([key,min,max,integer]) => {
  const raw = settings[key]
  const value = Number(raw)
  return typeof raw === 'string' && raw.trim() !== '' && value >= min && value <= max && (!integer || Number.isInteger(value))
 })
}

function validJob(body, creating, refining, editing) {
 const { width, height, image, mask, settings } = body || {}
 if(refining&&settings?.extrasOperation==='upscale'){
  return [width,height].every(value=>Number.isInteger(value)&&value>=1&&value<=16384) &&
   typeof image==='string'&&image.startsWith('iVBORw0KGgo')&&Boolean(extrasDimensions(width,height,settings))&&
   validNumbers(settings,[['extrasMix',0,1]])&&['on','off'].includes(settings.extrasCrop)&&
   typeof settings.hiresUpscaler==='string'&&settings.hiresUpscaler.length>0&&settings.hiresUpscaler.length<=1024&&
   settings.hiresUpscaler!==standaloneLatentUpscaler&&settings.hiresUpscaler!=='None'&&typeof settings.extrasSecond==='string'&&settings.extrasSecond.length<=1024
 }
 if (!settings || !(creating ? forge.validTextBatch(settings) : forge.validCandidateCount(settings.count)) ||
     ![width,height].every(value => Number.isInteger(value) && value >= (refining?1:64) && value <= (refining?16384:MAX_INPAINT_EDGE) && (refining||value % 8 === 0)) ||
     typeof settings.checkpoint !== 'string' || settings.checkpoint.length > 1024 ||
     !['sampler','scheduler'].every(key => typeof settings[key] === 'string' && settings[key].length > 0 && settings[key].length <= 1024) ||
     !['prompt','negative'].every(key => typeof settings[key] === 'string' && settings[key].length <= 20000) ||
     !validNumbers(settings,sharedNumbers)) return false
 if(editing)return width*height<=2_097_152 && typeof image==='string' && image.startsWith('iVBORw0KGgo') &&
  validNumbers(settings,[['denoise',0,1],['resizeMode',0,3,true]])
 if (creating) {
  if(refining && (typeof image!=='string'||!image.startsWith('iVBORw0KGgo')))return false
  if(!refining&&(width*height>2_097_152||!settings.prompt.trim()||![undefined,'on','off'].includes(settings.hiresEnabled)))return false
  if(body.selectedHires!==undefined&&(!body.selectedHires||refining||settings.hiresEnabled!=='on'||
   settings.count!=='1'||settings.batchSize!=='1'||Number(settings.seed)<0||typeof image!=='string'||!image.startsWith('iVBORw0KGgo')))return false
  if(!refining&&settings.hiresEnabled!=='on')return true
  return (refining || [['hiresCheckpoint',1024],['hiresSampler',1024],['hiresScheduler',1024],['hiresPrompt',20000],['hiresNegative',20000]].every(([key,max])=>
   settings[key]===undefined || typeof settings[key]==='string' && settings[key].length<=max)) &&
   (refining||parseHiresModules(settings.hiresModules)!==null) &&
   Boolean(hiresDimensions(width,height,settings,!refining)) &&
   typeof settings.hiresUpscaler==='string' && settings.hiresUpscaler.length>0 && settings.hiresUpscaler.length<=1024 &&
   validNumbers(settings,[['hiresSteps',0,150,true],['hiresDenoise',0,1],['hiresCfg',0,30],['hiresDistilledCfg',0,30]])
 }
 const percent = Number(settings?.processingPercent ?? '100')
 if (!Number.isInteger(percent) || percent < MIN_PROCESSING_PERCENT || percent > MAX_PROCESSING_PERCENT) return false
 if (width * height > Math.floor(PROCESSING_BUDGET * percent / 100) ||
     ![image, mask].every(value => typeof value === 'string' && value.startsWith('iVBORw0KGgo'))) return false
 if(body.archiveWidth!==undefined||body.archiveHeight!==undefined){
  if(![body.archiveWidth,body.archiveHeight].every(value=>Number.isInteger(value)&&value>=1&&value<=16384)||
     body.archiveWidth*body.archiveHeight>32_000_000)return false
 }
 if (typeof settings.fill !== 'string'||![undefined,'masked','unmasked'].includes(settings.maskMode)) return false
 const contentFields = {
  'original-noise': [['noiseAmount',0,100,true],['noiseOpacity',0,100,true]],
  'original-sketch': [['sketchOpacity',0,100,true]],
 }
 const content = settings.startingContent ?? settings.fill
 if (settings.startingContent !== undefined && (settings.fill !== '1' ||
     typeof content !== 'string' || !Object.hasOwn(contentFields,content))) return false
 const fill = Object.hasOwn(contentFields,content) ? contentFields[content] : [['fill',0,3,true]]
 const soft = settings.softInpaint ?? 'off'
 if (soft !== 'off' && soft !== 'on') return false
 const softFields = soft === 'on' ? softInpaintingFields.map(({name,min,max})=>[name,min,max]) : []
 return validNumbers(settings,[['denoise',0,1], ['blur',0,128,true], ...fill, ...softFields])
}

function validChat(body) {
 const { messages, context, images, model, source } = body || {}
 return (source===undefined||source==='api'||source==='plan') &&
  (model===undefined||model===''||(source==='plan'?typeof model==='string'&&model.length<=128:assistant.chatModels.some(choice=>choice.value===model))) && Array.isArray(messages) && messages.length > 0 && messages.length <= 20 &&
  messages.at(-1)?.role === 'user' && messages.every(message => message &&
   ['user','assistant'].includes(message.role) && typeof message.text === 'string' && message.text.length <= 12000) &&
  context && typeof context === 'object' && JSON.stringify(context).length <= 100000 &&
  Array.isArray(images) && images.length <= 9 && images.every(image => image &&
   (['Main canvas','Base','Reference','Edit crop','Crop guide','Target mask','Reference mask','Output','Created candidate','Inpaint candidate','Starting image'].includes(image.label)||/^Reference [1-6]$/.test(image.label)) &&
   typeof image.url === 'string' && image.url.length <= 2_500_000 && /^data:image\/jpeg;base64,\/9j\//.test(image.url))
}

function parseInfo(value){try{return JSON.parse(value)}catch{return null}}

const server = createServer(async (request, response) => {
 if (request.headers.host !== localHost || (request.headers.origin && request.headers.origin !== origin)) {
  return reply(response, 403, { error: 'Open Patchbrush at ' + origin + '.' })
 }
 const path = request.url
 if(path==='/api/shutdown'&&request.method==='POST'){
  if(request.headers.origin!==origin)return reply(response,403,{error:'Stop Patchbrush from its local Settings tab.'})
  if(active||sunburstRunning||visionWaiting||visionRunning)return reply(response,409,{error:'Wait for the current generation or visual search to finish before stopping Patchbrush.'})
  stopping=true
  response.setHeader('Connection','close')
  reply(response,200,{stopping:true})
  server.close()
  return
 }
 if(stopping)return reply(response,503,{error:'Patchbrush is stopping.'})
 if(request.method==='GET'&&path.split('?')[0]==='/auth/chatgpt/callback'){
  try{
   await plan.finish(new URL(path,origin).searchParams)
   return reply(response,200,'ChatGPT connected. Close this tab and return to Patchbrush.','text/plain; charset=utf-8')
  }catch(error){return reply(response,400,error.message,'text/plain; charset=utf-8')}
 }
 const asset = assets.get(path)
 try {
  if (request.method === 'GET' && asset) {
   return reply(response, 200, await readFile(new URL(asset[0], import.meta.url)), asset[1])
  }
  if(path==='/api/outputs'&&request.method==='GET')return reply(response,200,await listOutputs())
  const download=matchOutputPath(path)
  if(download&&request.method==='GET'){
   if(await serveOutput(response,...download,request.headers.range))return
   return reply(response,404,{error:'Output no longer exists.'})
  }
  const edit=/^\/api\/edits\/([0-9a-f-]{36})(?:\/(base|mask|sketch|finish))?$/.exec(path)
  if(edit){
   const [,id,part]=edit
   if(request.method==='GET'&&part!=='finish'){
    const history=await readEdit(id)
    const data=part&&history?.parts.includes(part)?await readEdit(id,part):part?null:history
    return data?reply(response,200,data,part?'image/png':'application/json'):reply(response,404,{error:'Edit history is unavailable.'})
   }
   if(request.method==='POST'&&request.headers.origin===origin&&part){
    const pending=inpaintArchives.get(id)
    if(!pending||pending.expires<Date.now()||!pending.width||!pending.height)
     return reply(response,404,{error:'The edit history slot expired.'})
    if(part==='finish'&&request.headers['content-type']==='application/json'){
     const body=await readJSON(request)
     const settings=body?.settings
     if(!settings||typeof settings!=='object'||Array.isArray(settings)||!Object.entries(settings).every(([key,value])=>
       generationFields.includes(key)&&typeof value==='string'&&value.length<=20000)||
       !pending.parts.has('base')||!pending.parts.has('mask')||!pending.saved.size)
      return reply(response,400,{error:'Edit history needs the base, mask, settings and at least one output.'})
     await finishEdit(id,{version:1,width:pending.width,height:pending.height,settings,model:pending.model,
      parts:Array.from(pending.parts),outputs:Array.from(pending.saved.values())})
     return reply(response,200,{saved:true})
    }
    if(part!=='finish'&&request.headers['content-type']==='image/png'){
     await saveEditPart(id,part,await readBody(request,132*1024*1024),pending.width,pending.height)
     pending.parts.add(part)
     return reply(response,200,{saved:true})
    }
   }
   return reply(response,403,{error:'Use Patchbrush to save edit history.'})
  }
  const upload=/^\/api\/outputs\/inpaint\/([0-9a-f-]{36})\/(\d+)$/.exec(path)
  if(upload&&request.method==='POST'){
   if(request.headers.origin!==origin||request.headers['content-type']!=='image/png')
    return reply(response,403,{error:'Use Patchbrush to archive an inpaint result.'})
   const pending=inpaintArchives.get(upload[1]),number=Number(upload[2])
   if(!pending||pending.expires<Date.now()||!pending.candidates.has(number))return reply(response,404,{error:'The inpaint archive slot expired.'})
   if(pending.saved.has(number))return reply(response,200,{path:pending.saved.get(number)})
   const bytes=await readBody(request,132*1024*1024)
   const saved=await saveOutput('inpaint',pending.stamp,upload[1],number,bytes,pending.width,pending.height)
   pending.saved.set(number,saved)
   return reply(response,200,{path:saved})
  }
  if(path==='/api/settings'){
   if(request.method==='GET')return reply(response,200,await readSettingsFile())
   if(request.method==='POST'&&request.headers.origin===origin&&request.headers['content-type']==='application/json'){
    const saved=await updateSettingsFile(await readJSON(request))
    return reply(response,saved?200:400,saved?{saved:true}:{error:'Invalid settings update.'})
   }
   return reply(response,403,{error:'Use the Patchbrush editor to update settings.'})
  }
  if (request.method === 'GET' && path === '/api/forge/capabilities') {
   return reply(response, 200, {
    ...await forge.capabilities(), maxProcessingPercent: MAX_PROCESSING_PERCENT, textToImage:true, hiresFix:true, hiresOverrides:true, img2img:true, extras:true,
    textBatchLimits:forge.textBatchLimits,
   })
  }
  if(request.method==='GET'&&path==='/api/vision/status')return reply(response,200,vision.status())
  if(path==='/api/vision/setup'&&request.method==='POST'){
   if(request.headers.origin!==origin||request.headers['content-type']!=='application/json')return reply(response,403,{error:'Use Patchbrush to set up visual search.'})
   if(!vision.status().setup)return reply(response,409,{error:'Patchbrush is configured to use a separate Ollama runtime.'})
   await readJSON(request)
   startManagedSetup()
   return reply(response,202,vision.status())
  }
  if(path==='/api/vision/describe'&&request.method==='POST'){
   if(request.headers.origin!==origin||request.headers['content-type']!=='application/json')return reply(response,403,{error:'Use Patchbrush to search images.'})
   if(!vision.status().model)return reply(response,503,{error:'Local visual search is not configured.'})
   const body=await readJSON(request)
   if(!vision.validBatch(body?.images))return reply(response,400,{error:'Choose up to eight small JPEG previews.'})
   if(visionWaiting||visionRunning)return reply(response,409,{error:'Local visual search is already queued or running.'})
   const controller=new AbortController()
   response.once('close',()=>controller.abort())
   visionWaiting=true
   try{
    await vision.waitForIdle(()=>Boolean(active),forge.progress,controller.signal)
    visionRunning=true
    const descriptions=await vision.describe(body.images,controller.signal)
    return reply(response,200,{descriptions})
   }finally{visionWaiting=false;visionRunning=false}
  }
  if (request.method === 'GET' && path === '/api/assistant/status') {
   const account=await plan.status()
   if(account.connected){
    try{return reply(response,200,{configured:true,source:'plan',models:await plan.models(),apiConfigured:assistant.configured(),mainCanvasAttachment:true})}
    catch{return reply(response,200,{configured:false,source:'plan',models:[],apiConfigured:assistant.configured(),error:'ChatGPT models are unavailable. Reconnect your account in Settings or check ChatGPT usage.'})}
   }
   return reply(response,200,{configured:assistant.configured(),source:'api',models:assistant.chatModels,apiConfigured:assistant.configured(),mainCanvasAttachment:true})
  }
  if(path==='/api/local-config'&&request.method==='GET'){
   return reply(response,200,configurationSummary(forge.textBatchLimits))
  }
  if(path==='/api/local-config/forge'&&request.method==='GET'){
   const options=await forge.readForgeOptions()
   const keys=['sd_model_checkpoint','forge_preset','forge_checkpoint_xl','forge_unet_storage_dtype_xl','forge_additional_modules_xl',
    'sd_vae','sd_vae_encode_method','sd_vae_decode_method','CLIP_stop_at_last_layers','randn_source',
    'live_previews_enable','show_progress_type','live_preview_refresh_period',...Object.keys(sdxlFields)]
   const current=Object.fromEntries(keys.filter(key=>Object.hasOwn(options,key)).map(key=>[key,options[key]]))
   return reply(response,200,{current})
  }
  if (request.method === 'GET' && path === '/api/sunburst/status') {
   return reply(response,200,{configured:sunburst.configured(),imageOptions:true,imageBackground:true})
  }
  if(request.method==='GET'&&path==='/api/chatgpt-plan')return reply(response,200,await plan.status())
  const planRequest=['/api/chatgpt-plan/connect','/api/chatgpt-plan/disconnect'].includes(path)
  const localConfigRequest=path==='/api/local-config'
  const imageRequest=path==='/api/sunburst/image'
  const chatRequest = ['/api/assistant/chat','/api/assistant/transcribe'].includes(path)
  const refining = path === '/api/forge/hires'
  const editing = path === '/api/forge/img2img'
  const creating = refining || editing || path === '/api/forge/txt2img'
  if (request.method !== 'POST' || (!planRequest && !localConfigRequest && !imageRequest && !chatRequest && !creating && !['/api/forge/generate', '/api/forge/interrupt', '/api/forge/progress'].includes(path))) {
   return reply(response, 404, { error: 'Route not found.' })
  }
  if (request.headers.origin !== origin || request.headers['content-type'] !== 'application/json') {
   return reply(response, 403, { error: 'Use the Patchbrush editor to submit requests.' })
  }
  let body
  try {
   body = await readJSON(request)
  } catch (error) {
   return reply(response, 400, { error: error.message })
  }
  if(planRequest){
   if(path.endsWith('/connect'))return reply(response,200,await plan.start(origin,body?.client))
   return reply(response,200,await plan.disconnect())
  }
  if(localConfigRequest){
   try{return reply(response,200,await saveLocalConfig(body,forge.textBatchLimits))}
   catch(error){return reply(response,400,{error:error.message})}
  }
  if(imageRequest){
   if(!sunburst.configured())return reply(response,503,{error:'Set PATCHBRUSH_IMAGE_API_KEY or OPENAI_API_KEY for the launcher.'})
   if(!sunburst.validRequest(body))return reply(response,400,{error:'Invalid image model, output size, settings, or inputs.'})
   if(sunburstRunning)return reply(response,409,{error:'A Sunburst request is already running.'})
   sunburstRunning=true
   try{
    const result=await sunburst.generate(body)
    try{
     result.path=await saveOutput('sunburst',archiveDate(),randomUUID(),1,Buffer.from(result.png,'base64'))
    }catch{
     result.warning='Output archive could not be saved. Download the returned PNG to keep it.'
    }
    return reply(response,200,result)
   }finally{sunburstRunning=false}
  }
  if (chatRequest) {
   if ((path.endsWith('/transcribe')||body?.source!=='plan')&&!assistant.configured()) return reply(response,503,{error:'Connect ChatGPT for chat or configure an API key in Settings.'})
   if (path.endsWith('/transcribe')) return reply(response, 200, await assistant.transcribe(body || {}))
   if(path.endsWith('/chat')&&body?.source!=='plan'&&(await plan.status()).connected){
    return reply(response,409,{error:'ChatGPT plan connected. Reopen chat to refresh its connection.'})
   }
   if (!validChat(body)) return reply(response, 400, { error:'Invalid assistant request.' })
   return reply(response, 200, await assistant.chat(body))
  }
  if (typeof body?.id !== 'string' || !/^[0-9a-f-]{36}$/.test(body.id)) {
   return reply(response, 400, { error: 'Invalid job identifier.' })
  }
  if (path === '/api/forge/progress') {
   const job = active
   if (!job || job.id !== body.id || !job.started || job.cancelled) return reply(response, 200, {})
   const preview = await forge.preview()
   return reply(response, 200, active === job && !job.cancelled ? preview : {})
  }
  if (path === '/api/forge/interrupt') {
   const job = active
   if (!job || job.id !== body.id || !job.started) {
    return reply(response, 409, { error: 'No matching Forge job is ready to interrupt.' })
   }
   job.cancelled = true
   job.interruption ??= forge.interrupt()
   try {
    await job.interruption
   } catch (error) {
    job.interruption = null
    throw error
   }
   return reply(response, 200, { cancelled: true })
  }
  if (!validJob(body,creating,refining,editing)) return reply(response, 400, { error: editing ? 'Check the source image, Img2Img dimensions, and batch settings.' : refining ? 'Check the source image, Hires Fix dimensions, and batch settings.' : creating
   ? 'Check the prompt, dimensions, and batch settings. The configured batch limits are ' +
     forge.textBatchLimits.count + ' for count and ' + forge.textBatchLimits.batchSize + ' for size.'
   : 'Invalid Forge inputs or processing area exceeds the selected budget.' })
  if(visionRunning)return reply(response,409,{error:'Local visual search is using the GPU. Try generation again when it finishes.'})
  if (active) return reply(response, 409, { error: 'Patchbrush already has a Forge job running.' })
  const job = active = { id: body.id }
  try {
   const state = await forge.progress()
   if (state.state?.job_count > 0) return reply(response, 409, { error: 'Forge is busy. Try again after its current job finishes.' })
   job.started = true
   let result
   try {
    result = await (editing ? forge.img2imgResult(body) : refining ? body.settings.extrasOperation==='upscale'?forge.upscaleResult(body):forge.refineResult(body,()=>job.cancelled) : creating ? body.selectedHires?forge.refineSelectedResult(body,()=>job.cancelled):forge.createResult(body) : forge.generateResult(body))
   } catch (error) {
    if (!job.cancelled) throw error
   }
   await job.interruption?.catch(() => {})
   if(job.cancelled)return reply(response,200,{cancelled:true})
   const stamp=archiveDate()
   if(creating){
    const mode=editing?'img2img':refining?(body.settings.extrasOperation==='upscale'?'upscale-only':'extras'):'txt2img'
    const expected=body.selectedHires?{}:refining&&body.settings.extrasOperation==='upscale'?
     (Number(body.settings.hiresWidth)&&body.settings.extrasCrop==='on'?extrasDimensions(body.width,body.height,body.settings):{}):
     refining||body.settings.hiresEnabled==='on'?hiresDimensions(body.width,body.height,body.settings,!refining):body
    result.archive=await saveForgeResults(result,mode,stamp,job.id,expected?.width,expected?.height)
   }else{
    for(const [id,pending] of inpaintArchives)if(pending.expires<Date.now())inpaintArchives.delete(id)
    const numbers=(result.candidates??[]).filter(entry=>entry.kind==='sample').map(entry=>entry.sampleIndex+1)
    if(numbers.length){
     const info=typeof result.response?.info==='string'?parseInfo(result.response.info):result.response?.info
     inpaintArchives.set(job.id,{stamp,expires:Date.now()+30*60*1000,candidates:new Set(numbers),saved:new Map(),parts:new Set(),
      width:body.archiveWidth,height:body.archiveHeight,model:{name:info?.sd_model_name??'',hash:info?.sd_model_hash??''}})
     result.archive={id:job.id}
    }
   }
   return reply(response,200,result)
  } finally {
   active = null
  }
 } catch (error) {
  if(response.destroyed)return
  const message = error.cause?.code === 'ECONNREFUSED' ? 'Start Forge at '+forge.forgeOrigin+' and reconnect.' : error.message
  reply(response, 502, { error: message })
 }
})
server.on('error', error => {
 if(error.code!=='EADDRINUSE')throw error
 console.error('Patchbrush could not start because '+origin+' is already in use. If Patchbrush is already open, use that instance. To restart, close its original launcher window first.')
 process.exitCode=1
})
server.listen(port, host, () => console.log('Patchbrush is ready at ' + origin))
