import { localConfig, forgeOrigin } from '../local-config.mjs'
import { softInpaintingFields } from '../editor/commands.js'

import { hiresDimensions, standaloneLatentUpscaler, parseHiresModules } from '../editor/hires.js'

export { forgeOrigin }
const softScriptName = 'soft inpainting'

function batchLimit(name) {
 const raw = process.env[name] ?? '16'
 const value = Number(raw)
 if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(value)) throw Error(name+' must be a positive integer.')
 return value
}

export const textBatchLimits = {
 count:localConfig.batchCount??batchLimit('PATCHBRUSH_TXT2IMG_MAX_BATCH_COUNT'),
 batchSize:localConfig.batchSize??batchLimit('PATCHBRUSH_TXT2IMG_MAX_BATCH_SIZE'),
}

function validBatchValue(value,limit) {
 const number = Number(value)
 return typeof value === 'string' && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(number) && number <= limit
}

export function validTextBatch(settings) {
 const {count='1',batchSize='1'} = settings
 return validBatchValue(count,textBatchLimits.count) && validBatchValue(batchSize,textBatchLimits.batchSize) &&
  Number.isSafeInteger(Number(count)*Number(batchSize))
}

export const readForgeOptions = () => forge('options')

async function forge(path, payload, timeout = 5000) {
 const post = payload !== undefined
 const url = path === 'config' ? '/config' : '/sdapi/v1/' + path
 const response = await fetch(forgeOrigin + url, {
  method: post ? 'POST' : 'GET',
  headers: post ? { 'Content-Type': 'application/json' } : {},
  body: post ? JSON.stringify(payload) : undefined,
  redirect: 'error',
  signal: AbortSignal.timeout(timeout),
 })
 if (!response.ok) throw Error('Forge ' + path + ' returned HTTP ' + response.status + '.')
 return response.json()
}

const fillValues = ['fill', 'original', 'latent noise', 'latent nothing']

function uiDefaults(config, samplers, schedulers, models) {
 const values = new Map(config.components.map(({ props }) => [props?.elem_id, props?.value]))
 const matchingChoice = (choices, saved) => choices.find(({ name, label }) =>
  [name, label].some(value => typeof value === 'string' && value.toLowerCase() === String(saved).toLowerCase()),
 )?.name
 function profile(prefix, inpaint = false) {
  const field = name => values.get(prefix + '_' + name)
  const settings = {
   prompt: field('prompt'),
   negative: field('neg_prompt'),
   steps: field('steps'),
   cfg: field('cfg_scale'),
   distilledCfg: field('distilled_cfg_scale'),
   seed: field('seed'),
   sampler: matchingChoice(samplers, field('sampling')),
   scheduler: matchingChoice(schedulers, field('scheduler')),
  }
  if(prefix==='img2img'){
   settings.denoise=field('denoising_strength')
   const resize=['Just resize','Crop and resize','Resize and fill','Just resize (latent upscale)'].indexOf(values.get('resize_mode'))
   if(resize>=0)settings.resizeMode=resize
  }
  if (inpaint) {
   const fill = fillValues.indexOf(field('inpainting_fill'))
   const area = field('inpaint_full_res')
   Object.assign(settings, {
    maskMode:field('mask_mode')==='Inpaint not masked'?'unmasked':'masked',
    denoise: field('denoising_strength'),
    blur: field('mask_blur'),
    padding: field('inpaint_full_res_padding'),
    count: validCandidateCount(String(field('batch_count'))) ? String(field('batch_count')) : undefined,
    fill: fill >= 0 ? fill : undefined,
    area: area === 'Only masked' ? 'masked' : area === 'Whole picture' ? 'whole' : undefined,
   })
  }
  return Object.fromEntries(Object.entries(settings).filter(([, value]) =>
   typeof value === 'string' || Number.isFinite(value),
  ))
 }
 const generation = profile('txt2img')
 for(const [name,id] of Object.entries({
  hiresEnabled:'hr-checkbox',hiresUpscaler:'hr_upscaler',hiresScale:'hr_scale',hiresWidth:'hr_resize_x',
  hiresHeight:'hr_resize_y',hiresSteps:'hr_second_pass_steps',hiresDenoise:'denoising_strength',hiresCfg:'hr_cfg',hiresDistilledCfg:'hr_distilled_cfg',
 })){
  const value=values.get('txt2img_'+id)
  if(typeof value==='boolean')generation[name]=value?'on':'off'
  else if(typeof value==='string'||Number.isFinite(value))generation[name]=value
 }
 const checkpoint=values.get('hr_checkpoint')
 const hiresModules=values.get('hr_vae_te')
 if(Array.isArray(hiresModules))generation.hiresModules=hiresModules.includes('Use same choices')?'':JSON.stringify(hiresModules)
 const matchingModels=models.filter(({title,model_name,hash})=>{
  const short=title.split(/[\\/]/).at(-1).replace(/\.[^.\s]+(?=\s\[[^\]]+\]$|$)/,'')
  return [title,model_name,short,hash].includes(checkpoint)
 })
 Object.assign(generation,{
  hiresCheckpoint:typeof checkpoint==='string'&&checkpoint!=='Use same checkpoint'?matchingModels.length===1?matchingModels[0].title:checkpoint:'',
  hiresSampler:matchingChoice(samplers,values.get('hr_sampler'))??'',
  hiresScheduler:matchingChoice(schedulers,values.get('hr_scheduler'))??'',
  hiresPrompt:values.get('hires_prompt')??'',
  hiresNegative:values.get('hires_neg_prompt')??'',
 })
 const width = values.get('txt2img_width'), height = values.get('txt2img_height')
 if (Number.isInteger(width)) generation.width = width
 if (Number.isInteger(height)) generation.height = height
 const count = String(values.get('txt2img_batch_count'))
 if (validBatchValue(count,textBatchLimits.count)) generation.count = count
 const batchSize = String(values.get('txt2img_batch_size'))
 if (validBatchValue(batchSize,textBatchLimits.batchSize)) generation.batchSize = batchSize
 return { generation, img2img:profile('img2img'), inpaint: profile('img2img', true) }
}

export async function capabilities() {
 const [models, samplers, schedulers, options, config, scripts, upscalers, latent, modules] = await Promise.all([
  ...['sd-models', 'samplers', 'schedulers', 'options'].map(path => forge(path)),
  forge('config').catch(() => null),
  forge('script-info').catch(() => null),
  forge('upscalers').catch(() => []),
  forge('latent-upscale-modes').catch(() => []),
  installedModules().catch(() => null),
 ])
 const soft = findSoftInpainting(scripts)
 const defaults = Array.isArray(config?.components) ? uiDefaults(config, samplers, schedulers, models) : null
 if (soft && defaults) {
  defaults.inpaint.softInpaint = 'off'
  for (const [index, field] of softInpaintingFields.entries()) {
   const value = soft.args[index+1].value
   defaults.inpaint[field.name] = Number.isFinite(value) && value >= field.min && value <= field.max ? value : field.value
  }
 }
 return {
  checkpoints: [
   { value: '', label: 'Current Forge checkpoint' },
   ...models.map(model => ({ value: model.title, label: model.title })),
  ],
  samplers: samplers.map(sampler => ({ value: sampler.name, label: sampler.name })),
  hiresModules:modules,
  schedulers: schedulers.map(scheduler => ({ value: scheduler.name, label: scheduler.label || scheduler.name })),
  upscalers:{
   pixel:upscalers.filter(item=>item.name!=='None').map(item=>item.name),
   standaloneLatent:[standaloneLatentUpscaler],
   native:[...new Set([...latent.map(item=>item.name??item),...upscalers.map(item=>item.name)])],
  },
  activeCheckpoint: options.sd_model_checkpoint,
  defaults,
  softInpainting: Boolean(soft),
 }
}

async function installedModules(){
 const modules=await forge('sd-modules')
 if(!Array.isArray(modules))throw Error('Forge did not return its VAE and text encoder inventory.')
 return [...new Set(modules.flatMap(item=>typeof item?.model_name==='string'&&item.model_name?[item.model_name]:[]))]
}

function findSoftInpainting(scripts) {
 if (!Array.isArray(scripts)) return null
 const script = scripts.find(item => item?.name?.toLowerCase() === softScriptName &&
  item.is_img2img && item.is_alwayson)
 if (!Array.isArray(script?.args) || script.args.length !== softInpaintingFields.length+1 ||
     script.args[0]?.label?.toLowerCase() !== softScriptName ||
     typeof script.args[0]?.value !== 'boolean') return null
 return softInpaintingFields.every(({label,min,max},index) => {
  const arg = script.args[index+1]
  return arg?.label === label && arg.minimum === min && arg.maximum === max
 }) ? script : null
}

export async function generate(job) {
 return (await generateResult(job)).image
}

export function validCandidateCount(value = '1') {
 return typeof value === 'string' && /^[1-4]$/.test(value)
}

export async function generateResult({ width, height, image, mask, settings }) {
 if (!validCandidateCount(settings.count)) throw Error('Choose 1 to 4 candidates.')
 let soft
 if (settings.softInpaint === 'on') {
  if (!findSoftInpainting(await forge('script-info'))) throw Error('Forge does not expose the supported Soft Inpainting controls.')
  soft = {
   alwayson_scripts: { [softScriptName]: { args: [true,...softInpaintingFields.map(({name})=>Number(settings[name]))] } },
  }
 }
 return runGeneration('img2img',{width,height,settings},{
  init_images: [image],
  mask,
  denoising_strength: Number(settings.denoise),
  mask_blur: Number(settings.blur),
  resize_mode: 0,
  inpaint_full_res: false,
  inpainting_fill: ['original-noise','original-sketch'].includes(settings.fill) ? 1 : Number(settings.fill),
  inpainting_mask_invert: 0,
  include_init_images: false,
  ...soft,
 })
}

export async function createResult(job) {
 if (!validTextBatch(job.settings)) throw Error('Text to Image batch count or size exceeds its configured limit.')
 const settings=job.settings
 const extra={enable_hr:settings.hiresEnabled==='on'}
 if(extra.enable_hr){
  const output=hiresDimensions(job.width,job.height,settings,true)
  if(!output)throw Error('Invalid Hires Fix dimensions.')
  const modules=parseHiresModules(settings.hiresModules)
  if(!modules)throw Error('Invalid Hires VAE / Text Encoder choices.')
  if(modules.length&&modules[0]!=='Use same choices'){
   const available=await installedModules()
   if(modules.some(name=>!available.includes(name)))throw Error('A selected Hires VAE / Text Encoder is unavailable in Forge.')
  }
  Object.assign(extra,{
   // Forge Neo checks membership in this list during the second pass.
   hr_additional_modules:modules,
   hr_checkpoint_name:settings.hiresCheckpoint||undefined,
   hr_sampler_name:settings.hiresSampler||undefined,
   hr_scheduler:settings.hiresScheduler||undefined,
   hr_prompt:settings.hiresPrompt??'',hr_negative_prompt:settings.hiresNegative??'',
   hr_upscaler:settings.hiresUpscaler,hr_resize_x:output.width,hr_resize_y:output.height,
   hr_second_pass_steps:Number(settings.hiresSteps),denoising_strength:Number(settings.hiresDenoise),
   hr_cfg:Number(settings.hiresCfg),hr_distilled_cfg:Number(settings.hiresDistilledCfg),
  })
 }
 return runGeneration('txt2img',job,extra,Number(settings.batchSize ?? 1))
}

export function img2imgResult({width,height,image,settings}) {
 if(!validTextBatch(settings))throw Error('Img2Img batch count or size exceeds its configured limit.')
 return runGeneration('img2img',{width,height,settings},{
  init_images:[image],resize_mode:Number(settings.resizeMode),denoising_strength:Number(settings.denoise),include_init_images:false,
 },Number(settings.batchSize??1))
}

export async function refineSelectedResult({id,width,height,image,settings},cancelled) {
 const config=await forge('config')
 const action=config.dependencies?.find(item=>item.api_name==='txt2img_upscale'&&item.js==='submit_txt2img_upscale')
 const components=new Map(config.components.map(component=>[component.id,component]))
 const inputs=action?.inputs.map(key=>components.get(key)?.props)
 if(inputs?.[1]?.elem_id!=='txt2img_gallery'||inputs[3]?.elem_id!=='generation_info_txt2img'||
    !inputs.some(props=>props?.elem_id==='hr_vae_te'))throw Error('Forge does not expose the supported native selected-image Hires Fix action.')
 const modules=parseHiresModules(settings.hiresModules)
 if(!modules||modules[0]!=='Use same choices'&&modules.length&&
    modules.some(name=>!inputs.find(props=>props?.elem_id==='hr_vae_te').choices?.some(choice=>(Array.isArray(choice)?choice[1]:choice)===name)))
  throw Error('Choose available Hires VAE / Text Encoder modules.')
 const overrides={
  txt2img_prompt:settings.prompt,txt2img_neg_prompt:settings.negative,txt2img_styles:[],
  txt2img_batch_count:1,txt2img_batch_size:1,txt2img_cfg_scale:+settings.cfg,txt2img_distilled_cfg_scale:+settings.distilledCfg,
  txt2img_width:width,txt2img_height:height,'txt2img_hr-checkbox':true,txt2img_denoising_strength:+settings.hiresDenoise,
  txt2img_hr_scale:+settings.hiresScale,txt2img_hr_upscaler:settings.hiresUpscaler,txt2img_hires_steps:+settings.hiresSteps,
  txt2img_hr_resize_x:+settings.hiresWidth,txt2img_hr_resize_y:+settings.hiresHeight,
  hr_checkpoint:settings.hiresCheckpoint||'Use same checkpoint',hr_vae_te:modules,
  hr_sampler:settings.hiresSampler||'Use same sampler',hr_scheduler:settings.hiresScheduler||'Use same scheduler',
  hires_prompt:settings.hiresPrompt??'',hires_neg_prompt:settings.hiresNegative??'',
  txt2img_hr_cfg:+settings.hiresCfg,txt2img_hr_distilled_cfg:+settings.hiresDistilledCfg,
  txt2img_override_settings:settings.checkpoint?['Model hash: '+settings.checkpoint]:[],script_list:'None',
  txt2img_steps:+settings.steps,txt2img_sampling:settings.sampler,txt2img_scheduler:settings.scheduler,
 }
 const upload=new FormData()
 upload.append('files',new Blob([Buffer.from(image,'base64')],{type:'image/png'}),'patchbrush-hires-source.png')
 const uploaded=await fetch(forgeOrigin+'/upload',{method:'POST',body:upload,redirect:'error',signal:AbortSignal.timeout(30_000)})
 if(!uploaded.ok)throw Error('Forge could not load the selected image for Hires Fix.')
 const [path]=await uploaded.json()
 if(typeof path!=='string'||!path)throw Error('Forge did not return a source image path.')
 if(cancelled())return
 const data=inputs.map(props=>Object.hasOwn(overrides,props?.elem_id)?overrides[props.elem_id]:props?.value??null)
 data[0]='task('+id+')'
 data[1]=[{image:{path,meta:{_type:'gradio.FileData'}},caption:null}]
 data[2]=0
 const variationSeed=/^\d{1,10}$/.test(settings.variationSeed??'')&&Number(settings.variationSeed)<=4294967295?Number(settings.variationSeed):-1
 data[3]=JSON.stringify({index_of_first_image:0,infotexts:[`Seed: ${settings.seed}, Variation seed: ${variationSeed}, Size: ${width}x${height}`]})
 const run=await fetch(forgeOrigin+'/run/txt2img_upscale',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({data,fn_index:action.id}),redirect:'error',signal:AbortSignal.timeout(30*60_000)})
 if(!run.ok)throw Error('Forge native Hires Fix returned HTTP '+run.status+'.')
 const [gallery,generationInfo]= (await run.json()).data??[]
 const output=gallery?.value?.at(-1)?.image??(Array.isArray(gallery)?gallery.at(-1)?.image:null)
 if(!output?.path||output.path===path)throw Error('Forge native Hires Fix returned no new image. Check the Forge console for details.')
 const file=await fetch(forgeOrigin+'/file='+encodeURIComponent(output.path),{redirect:'error',signal:AbortSignal.timeout(30_000)})
 if(!file.ok)throw Error('Could not retrieve the native Hires Fix result from Forge.')
 const raw=Buffer.from(await file.arrayBuffer()).toString('base64')
 const infotext=JSON.parse(generationInfo||'{}').infotexts?.at(-1)
 const response={images:[raw],info:{index_of_first_image:0,all_seeds:[+settings.seed],infotexts:[infotext]}}
 return {image:raw,response,...provenance(response,1)}
}

export async function upscaleResult({image,settings}){
 const width=Number(settings.hiresWidth),height=Number(settings.hiresHeight)
 const result=await forge('extra-single-image',{
  image,resize_mode:width?1:0,upscaling_resize:Number(settings.hiresScale),
  upscaling_resize_w:width||512,upscaling_resize_h:height||512,upscaling_crop:settings.extrasCrop==='on',
  upscaler_1:settings.hiresUpscaler,upscaler_2:settings.extrasSecond||'None',extras_upscaler_2_visibility:Number(settings.extrasMix),
 },30*60*1000)
 if(typeof result.image!=='string'||!result.image)throw Error('Forge did not return an upscaled image.')
 return {image:result.image,response:{...result,images:[result.image]},candidates:[{kind:'sample',sampleIndex:0,imageIndex:0}],warnings:[]}
}

export async function refineResult(job,cancelled) {
 const {settings,image}=job
 const output=hiresDimensions(job.width,job.height,settings)
 if(!output)throw Error('Invalid Hires Fix dimensions.')
 const latent=settings.hiresUpscaler===standaloneLatentUpscaler
 let source=image
 if(!latent){
  const upscale=await forge('extra-single-image',{
   image,resize_mode:1,upscaler_1:settings.hiresUpscaler,upscaling_crop:true,
   upscaling_resize_w:output.width,upscaling_resize_h:output.height,
  },30*60*1000)
  source=upscale.image
  if(typeof source!=='string'||!source)throw Error('Forge did not return the upscaled source.')
 }
 if(cancelled())return
 return runGeneration('img2img',{...output,settings:{
  ...settings,steps:Number(settings.hiresSteps)?settings.hiresSteps:settings.steps,
  cfg:settings.hiresCfg,distilledCfg:settings.hiresDistilledCfg,
 }},{
  init_images:[source],resize_mode:latent?3:0,denoising_strength:Number(settings.hiresDenoise),include_init_images:false,
 },Number(settings.batchSize??1))
}

async function runGeneration(path, {width,height,settings}, extra, batchSize = 1) {
 const count = Number(settings.count ?? 1)
 const expected = count*batchSize
 const result = await forge(path, {
  width,
  height,
  prompt: settings.prompt,
  negative_prompt: settings.negative,
  sampler_name: settings.sampler,
  scheduler: settings.scheduler,
  steps: Number(settings.steps),
  cfg_scale: Number(settings.cfg),
  distilled_cfg_scale: Number(settings.distilledCfg),
  seed: Number(settings.seed),
  override_settings: {...localConfig.sdxl,...(settings.checkpoint ? {sd_model_checkpoint:settings.checkpoint} : {})},
  override_settings_restore_afterwards: true,
  batch_size: batchSize,
  n_iter: count,
  send_images: true,
  save_images: false,
  do_not_save_samples: true,
  do_not_save_grid: true,
  ...extra,
 }, 30 * 60 * 1000)
 const images = result?.images
 if (!Array.isArray(images) || !images.some(image => typeof image === 'string' && image.trim())) {
  throw Error('Forge returned no candidate image. Received 0 of ' + expected + '.')
 }
 // Keep the original response (including extension fields) separate from
 // editor control fields and reference its images by index.
 return {
  image: images[0],
  requested: { width, height, settings },
  response: result,
  ...provenance(result, path === 'img2img' && settings.count === undefined ? Infinity : expected),
 }
}

function provenance({ images, info }, limit) {
 const warnings = []
 if (typeof info === 'string') {
  try { info = JSON.parse(info) } catch { info = null }
 }
 if (!info || typeof info !== 'object' || Array.isArray(info)) {
  warnings.push('Missing or invalid Forge info')
  info = {}
 }
 const offset = info.index_of_first_image
 const first = Number.isInteger(offset) && offset >= 0 && offset < images.length
  ? offset : offset === undefined && images.length === 1 ? 0 : null
 if (first === null) warnings.push('Ambiguous grid/sample mapping: missing or invalid index_of_first_image')
 const count = first === null ? null : Math.min(limit, images.length - first)
 if (first !== null && images.length - first > limit) warnings.push('Extra Forge images excluded from the completed samples')
 // Sample arrays exclude grids. Infotexts may instead include a grid entry.
 function column(key, valid) {
  const values = info[key]
  if (values === undefined) return () => null
  if (!Array.isArray(values)) {
   warnings.push('Invalid ' + key)
   return () => null
  }
  const byImage = key === 'infotexts' && values.length === images.length
  if (!byImage && values.length !== (count ?? images.length)) {
   warnings.push('Ambiguous ' + key + ' count: ' + values.length)
   return () => null
  }
  if (values.some(value => !valid(value))) warnings.push('Invalid value in ' + key)
  return index => {
   if (!byImage && (first === null || index < first)) return null
   const value = values[byImage ? index : index - first]
   return valid(value) ? value : null
  }
 }
 const seed = value => Number.isInteger(value) && value >= 0 && value <= 4294967295
 const string = value => typeof value === 'string'
 const seeds = column('all_seeds', seed)
 const subseeds = column('all_subseeds', seed)
 const prompts = column('all_prompts', string)
 const negatives = column('all_negative_prompts', string)
 const texts = column('infotexts', string)
 const candidates = images.map((image, index) => {
  const sampleIndex = first === null || index < first || index - first >= count ? null : index - first
  if (typeof image !== 'string' || !image.trim()) warnings.push('Invalid image at index ' + index)
  // Scalar info describes the first sample only. Never substitute request
  // parameters or extrapolate subsequent seeds.
  function reported(key, arrayKey, lookup, valid) {
   return sampleIndex === 0 && info[arrayKey] === undefined && valid(info[key])
    ? info[key] : lookup(index)
  }
  return {
   imageIndex: index, sampleIndex,
   kind: first === null ? 'unknown' : index < first ? 'grid' : sampleIndex === null ? 'extra' : 'sample',
   infotext: texts(index),
   effective: {
    seed: reported('seed', 'all_seeds', seeds, seed),
    subseed: reported('subseed', 'all_subseeds', subseeds, seed),
    prompt: reported('prompt', 'all_prompts', prompts, string),
    negativePrompt: reported('negative_prompt', 'all_negative_prompts', negatives, string),
   },
  }
 })
 return { candidates, warnings }
}

export function progress(includeImage = false) {
 return forge('progress?skip_current_image=' + !includeImage)
}

export async function preview() {
 const { progress: fraction, state, current_image: image } = await progress(true)
 if (!state?.job_count) return { fraction: 0, image: null }
 const raw = typeof image === 'string' ? image.replace(/^data:image\/(?:png|jpeg|webp);base64,/, '') : ''
 const type = raw.startsWith('/9j/') ? 'jpeg' : raw.startsWith('iVBORw0KGgo') ? 'png' :
  raw.startsWith('UklGR') ? 'webp' : null
 return {
  fraction: Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0,
  image: type && state.sampling_step > 0 ? 'data:image/' + type + ';base64,' + raw : null,
 }
}

export function interrupt() {
 return forge('interrupt', {})
}
