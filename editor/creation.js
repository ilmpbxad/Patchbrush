import { starterPrompts, workflowSettings } from './settings.js'
import { creationFields, hiresOverrideFields, img2imgFields, extrasFields } from './commands.js'
import { requestForge, sortChoices, completedSamples, decodeSample, reportedSeed, sliderField } from './forge-client.js'
import { pngRecipe, parseImageRecipe } from './image-recipe.js'

import { extrasDimensions, fitHiresDimensions, hiresDimensions, standaloneLatentUpscaler, parseHiresModules } from './hires.js'
const maxPixels = 2_097_152
const sourceRecipeFields={prompt:'positive prompt',negative:'negative prompt',seed:'seed'}
const presets = {checkpoint:'',sampler:'Euler a',scheduler:'automatic',width:'832',height:'1216',steps:'30',cfg:'5',distilledCfg:'3',seed:'-1',count:'1',batchSize:'1',hiresEnabled:'off',hiresUpscaler:'',hiresScale:'1.75',hiresWidth:'0',hiresHeight:'0',hiresSteps:'0',hiresDenoise:'0.35',hiresCfg:'4',hiresDistilledCfg:'3',denoise:'0.35',resizeMode:'0',extrasOperation:'refine',extrasCrop:'on',extrasSecond:'None',extrasMix:'0'}
const sliderNames = ['width','height','steps','cfg','distilledCfg','count','batchSize','hiresScale','hiresWidth','hiresHeight','hiresSteps','hiresDenoise','hiresCfg','hiresDistilledCfg']
export function connectCreation(panel,editor,mode='create') {
 const standalone=mode==='hires', editing=mode==='img2img', imageBased=standalone||editing
 const fields=editing?img2imgFields:standalone?[...creationFields.filter(name=>!hiresOverrideFields.includes(name)),...extrasFields]:creationFields
 const title=editing?'Image to image':standalone?'Extras':'Text to image'
 const slider=(name,label,min,max,step,numberStep)=>
  sliderField(name,label,min,max,presets[name],step,numberStep,mode)
 const storageKey=editing?'patchbrush-img2img-settings-v1':standalone?'patchbrush-hires-settings-v1':'patchbrush-txt2img-settings-v1'
 let source, sourceLoad=0, batchFiles=[]
 panel.innerHTML = `
 <form class="generation-form">
  <div class="generation-actions">
   <div class="workflow-primary"><div class="workflow-run-buttons"><button type="submit" data-generate disabled>Generate</button><button type="button" data-stop disabled>Interrupt</button></div><small data-connection role="status">Forge not checked</small><button type="button" data-reconnect>Reconnect</button></div>
   ${imageBased?'':'<div class="workflow-tools"><button type="button" data-run-selected-hires aria-describedby="selected-hires-help" disabled>Run Hires fix on selected image</button><small id="selected-hires-help" data-selected-hires-help>Generate and select a Text to image result first.</small></div>'}
   <div class="workflow-tools" role="group" aria-label="Saved defaults"><button type="button" data-load-personal>Load Patchbrush defaults</button><button type="button" data-save-personal>Save current as defaults</button><button type="button" data-defaults disabled>Load Forge defaults</button></div>
   <small data-settings-status role="status"></small>
   ${imageBased?`<div class="workflow-tools" role="group" aria-label="Source image"><button type="button" data-load-source>Open source image</button><button type="button" data-use-source title="Load the original target image from Inpaint as this workflow’s source">Use target image</button><small data-source-name>No source image</small></div>
   <input type="file" data-source accept="image/png,image/jpeg,image/webp" hidden>`:''}
   ${standalone?`<small data-source-recipe role="status" hidden></small><div class="workflow-tools" data-extras-batch hidden><button type="button" data-load-batch>Open image batch</button><button type="button" data-load-folder>Open folder</button></div>
    <input type="file" data-batch-input accept="image/png,image/jpeg,image/webp" multiple hidden>
    <input type="file" data-folder-input webkitdirectory multiple hidden>`:''}
   <small data-blocker role="status" hidden></small>
   <small data-status role="status"></small>
   <progress data-progress max="1" aria-label="${title} progress" hidden></progress>
  </div>
  <div class="generation-options" tabindex="0" role="region" aria-label="${title} settings">
   <div class="section-toolbar" data-section-toolbar></div>
   ${standalone?'<label>Operation <select name="extrasOperation" aria-describedby="extras-operation-note"><option value="refine">Upscale and refine (image to image)</option><option value="upscale">Upscale only</option></select></label><small id="extras-operation-note" data-extras-operation-note></small>':''}
   <div data-recipe-copy data-refine-options></div>
   <div class="generation-preview" data-review hidden>
    <label><span data-count></span><select data-picker></select></label>
    <details open data-batch-summary hidden><summary>Batch grid</summary><div class="batch-grid" data-batch-grid role="group" aria-label="Batch candidates"></div></details>
    <small data-warnings></small>
   </div>
   <details class="settings-group" open data-refine-options><summary>Checkpoint and prompts</summary><fieldset>
   <label>Checkpoint <select name="checkpoint"></select></label>
   <label>Positive prompt <textarea name="prompt" rows="4" ${imageBased?'':'required'} maxlength="20000"></textarea></label>
   <label>Negative prompt <textarea name="negative" rows="3" maxlength="20000"></textarea></label>
   </fieldset></details>
   <details class="settings-group" open data-refine-options><summary>Sampling</summary><fieldset>
    <label>Sampling method <select name="sampler"></select></label>
    <label>Schedule type <select name="scheduler"></select></label>
    ${slider('steps','Sampling steps',1,150)}
   </fieldset></details>
   <details class="settings-group" open data-refine-options><summary>${standalone?'Batch':'Dimensions and batch'}</summary><fieldset>
    <div ${standalone?'hidden':''}>${slider('width','Width (px)',64,2048,8)}
    ${slider('height','Height (px)',64,2048,8)}
    <button type="button" data-swap-size>Swap width and height</button></div>
    ${editing?`<button type="button" data-source-size>Use source proportions</button>
     <label>Resize mode <select name="resizeMode"><option value="0">Just resize</option><option value="1">Crop and resize</option><option value="2">Resize and fill</option><option value="3">Just resize (latent upscale)</option></select></label>
     ${slider('denoise','Denoising strength',0,1,.01,'any')}`:''}
    ${slider('count','Batch count',1,16)}
    ${slider('batchSize','Batch size',1,16)}
    <small data-total></small>
   </fieldset></details>
   <details class="settings-group" open ${editing?'hidden':''}><summary>${standalone?'Upscale':'Hires fix'}</summary><fieldset>
    <label ${standalone?'hidden':''}>Run automatically with Generate <select name="hiresEnabled"><option value="off">Off</option><option value="on">On</option></select></label>
    ${imageBased?'':'<small>These settings also apply when you run Hires fix on a selected image.</small>'}
    <div data-hires-settings class="hires-settings">
     <div class="hires-field-row">
     <label>Upscaler <select name="hiresUpscaler"></select></label>
     ${imageBased?'':slider('hiresSteps','Hires steps (0 uses first pass)',0,150)}
     ${imageBased?'':slider('hiresDenoise','Denoising strength',0,1,.01,'any')}
     </div>
     <div class="hires-field-row">
     ${slider('hiresScale','Upscale by',1,standalone?8:4,.05,'any')}
     ${slider('hiresWidth','Resize width to',0,4096,8)}
     ${slider('hiresHeight','Resize height to',0,4096,8)}
     </div>
     <button type="button" data-swap-hires>Swap target width and height</button>
     ${standalone?`<div data-pixel-extras hidden>
      <label>Crop to target size <select name="extrasCrop"><option value="on">Yes</option><option value="off">No</option></select></label>
      <label>Secondary upscaler <select name="extrasSecond"></select></label>
      ${slider('extrasMix','Secondary upscaler visibility',0,1,.05,'any')}
     </div>`:''}
     <div data-refine-options>
     ${imageBased?slider('hiresSteps','Refinement steps (0 uses Sampling steps)',0,150):''}
     ${imageBased?slider('hiresDenoise','Denoising strength',0,1,.01,'any'):''}
     ${slider('hiresCfg','Hires CFG scale',0,30,.1,'any')}
     ${slider('hiresDistilledCfg','Hires distilled CFG',0,30,.1,'any')}
     ${imageBased?'':`<div class="hires-overrides">
      <label>Hires checkpoint <select name="hiresCheckpoint"></select></label>
      <div>
       <label>Hires VAE / Text Encoder <select data-hires-module-mode><option value="inherit">Use same choices</option><option value="builtin">Built-in</option><option value="custom">Choose installed modules</option></select></label>
       <select data-hires-module-list aria-label="Installed Hires VAE and text encoder modules" multiple size="4" hidden></select>
       <input name="hiresModules" type="hidden" value="">
      </div>
      <label>Hires sampling method <select name="hiresSampler"></select></label>
      <label>Hires schedule type <select name="hiresScheduler"></select></label>
      <label>Hires positive prompt <textarea name="hiresPrompt" rows="3" maxlength="20000" placeholder="Use first-pass prompt"></textarea></label>
      <label>Hires negative prompt <textarea name="hiresNegative" rows="3" maxlength="20000" placeholder="Use first-pass negative prompt"></textarea></label>
     </div>`}
     </div>
     <small data-hires-size role="status"></small>
     ${standalone?'<button type="button" data-fit-hires hidden>Fit output to size limit</button>':''}
     <small data-hires-aspect>Explicit dimensions can crop the image to the target aspect ratio.</small>
    </div>
   </fieldset></details>
   <details class="settings-group" open data-refine-options><summary>Guidance and seed</summary><fieldset>
    <div ${standalone?'hidden':''}>${slider('distilledCfg','Distilled CFG',0,30,.1,'any')}
    ${slider('cfg','CFG scale',0,30,.1)}</div>
    <label>Seed <input name="seed" type="number" min="-1" max="4294967295" required></label>
    <div class="row"><button type="button" data-random>Random seed</button><button type="button" data-seed disabled>Reuse selected seed</button></div>
   </fieldset></details>
  </div>
 </form>`
 const form = panel.querySelector('form')
 const field = name => form.elements.namedItem(name)
 const control = name => panel.querySelector('[data-'+name+']')
 const picker = control('picker')
 const status = control('status')
 const progress = control('progress')
 const selections = {checkpoint:'checkpoints',sampler:'samplers',scheduler:'schedulers'}
 const readSettings=()=>Object.fromEntries(fields.map(name=>[name,field(name).value]))
 const overrideChoices=imageBased?{}:{
  hiresCheckpoint:{source:'checkpoints',inherit:'Use same checkpoint'},
  hiresSampler:{source:'samplers',inherit:'Use same sampler'},
  hiresScheduler:{source:'schedulers',inherit:'Use same scheduler'},
 }
 const sliders=standalone?[...sliderNames,'extrasMix']:editing?[...sliderNames.filter(name=>!name.startsWith('hires')),'denoise']:sliderNames
 const range = name => control('slider-'+name.toLowerCase())
 const store=workflowSettings(imageBased?mode:'txt2img',message=>{control('settings-status').textContent=message})
 let personalDefaults={}
 let preferences = {}
 let capabilities, checking, active, results, selected
 try {
  const saved = JSON.parse(localStorage.getItem(storageKey))
  preferences = Object.fromEntries(fields.filter(name=>typeof saved?.[name]==='string').map(name=>[name,saved[name]]))
 } catch { /* Storage is optional. */ }

 function accepts(name,value) {
  const input = field(name)
  if (!input) return false
  if(name==='hiresModules'){
   const modules=parseHiresModules(value)
   return Boolean(modules && (value==='' || (Array.isArray(capabilities?.hiresModules)&&modules.every(module=>capabilities.hiresModules.includes(module)))))
  }
  if (input.tagName === 'SELECT') return Array.from(input.options).some(option=>!option.disabled&&option.value===value)
  const copy = input.cloneNode()
  copy.disabled = false
  copy.value = value
  return (copy.type!=='number'||copy.value!=='') && (name==='prompt'||copy.validity.valid) &&
   (input.maxLength < 0 || copy.value.length <= input.maxLength)
 }

 function populate(usePersonal=true) {
  const defaults = {...presets,...starterPrompts,...(editing?capabilities?.defaults?.img2img:capabilities?.defaults?.generation),...(usePersonal?{...starterPrompts,...personalDefaults}:{})}
  // Older running launchers only accept count 1–4 and size 1.
  const limits = capabilities ? capabilities.textBatchLimits ?? {count:4,batchSize:1} : {count:16,batchSize:16}
  for (const name of ['count','batchSize']) {
   field(name).max = range(name).max = String(limits[name])
  }
  for(const name of fields){
   const input = field(name)
   const saved = preferences[name]
   if(name==='hiresModules'){
    input.value=saved??defaults[name]??''
   }else if(name==='hiresUpscaler'){
    const upscalers=capabilities?.upscalers
    const names=standalone?[...(upscalers?.pixel??[]),...(upscalers?.standaloneLatent??[])]:upscalers?.native??[]
    const list=sortChoices(names.map(value=>({value,label:value})))
    input.replaceChildren(...list.map(({label,value})=>new Option(label,value)))
    const preferred=saved??(standalone?'Lanczos':defaults[name]||'Latent')
    if(names.includes(preferred))input.value=preferred
   }else if(name==='extrasSecond'){
    const names=['None',...(capabilities?.upscalers?.pixel??[])]
    input.replaceChildren(...sortChoices(names.map(value=>({value,label:value}))).map(({value,label})=>new Option(label,value)))
    input.value=names.includes(saved)?saved:'None'
   }else if(name==='resizeMode'){
    const value=String(saved??defaults[name])
    input.value=accepts(name,value)?value:presets[name]
   }
   else if(Object.hasOwn(selections,name)||Object.hasOwn(overrideChoices,name)){
    const override=overrideChoices[name]
    const list = sortChoices(capabilities?.[override?.source??selections[name]] ?? [])
    const choices=override?[{value:'',label:override.inherit},...list.filter(option=>option.value)]:list
    input.replaceChildren(...choices.map(({label,value})=>new Option(label,value)))
    const selection=saved??(override?defaults[name]??'':undefined)
    if(selection!==undefined && !choices.some(option=>option.value===selection)){
     const missing = new Option('Unavailable: '+(selection||'Current Forge checkpoint'),selection)
     missing.disabled=true
     input.append(missing)
    }
    if(selection!==undefined)input.value=selection
    else if(list.some(option=>option.value===defaults[name]))input.value=defaults[name]
   }else{
    const value = String(saved ?? defaults[name] ?? '')
    input.value = accepts(name,value) ? value : presets[name]??''
   }
  }
  if(standalone)field('hiresEnabled').value='on'
  syncSliders()
 }
 function showHiresModules(){
  const value=field('hiresModules').value
  const modules=parseHiresModules(value)??[]
  const mode=value===''?'inherit':value==='[]'?'builtin':'custom'
  const list=control('hires-module-list')
  control('hires-module-mode').value=mode
  list.hidden=mode!=='custom'
  const installed=capabilities?.hiresModules??[]
  const choices=sortChoices(installed.map(value=>({value,label:value})))
  for(const name of modules.filter(name=>name!=='Use same choices'&&!installed.includes(name)))choices.push({value:name,label:'Unavailable: '+name})
  if(list.options.length!==choices.length||choices.some(({value,label},index)=>list.options[index].value!==value||list.options[index].text!==label)){
   list.replaceChildren(...choices.map(({value,label})=>new Option(label,value)))
  }
  for(const option of list.options){
   option.disabled=!installed.includes(option.value)
   option.selected=modules.includes(option.value)
  }
 }
 if(!imageBased){
  control('hires-module-mode').onchange=event=>{
   field('hiresModules').value={inherit:'',builtin:'[]',custom:'null'}[event.target.value]
  }
  control('hires-module-list').onchange=event=>{
   const names=Array.from(event.target.selectedOptions,option=>option.value).filter(name=>capabilities?.hiresModules?.includes(name))
   field('hiresModules').value=names.length?JSON.stringify(names):'null'
  }
 }
 function syncSliders(){
  for(const name of sliders)if(field(name).validity.valid)range(name).value=field(name).value
  const count=field('count'),size=field('batchSize')
  const total=Number(count.value)*Number(size.value)
  control('total').textContent=count.validity.valid && size.validity.valid && Number.isSafeInteger(total)
   ? total+' '+(total===1?'image':'images')+' per run' : 'Enter a valid batch count and size.'
 }
 for(const name of sliders){
  range(name).oninput=event=>{
   const input=field(name)
   input.value=event.target.value
   input.dispatchEvent(new Event('input',{bubbles:true}))
  }
 }
 function persist() {
  const changed={}
  for(const name of fields){
   const input=field(name)
   if(accepts(name,input.value)&&preferences[name]!==input.value)changed[name]=preferences[name]=input.value
  }
  store.remember(changed)
  try {localStorage.setItem(storageKey,JSON.stringify(preferences))} catch { /* Storage is optional. */ }
 }
 const upscaleOnly=()=>standalone&&field('extrasOperation').value==='upscale'
 function applySourceRecipe(){
  if(!standalone||upscaleOnly()||!source||source.recipeApplied)return
  source.recipeApplied=true
  for(const name of Object.keys(sourceRecipeFields))field(name).value=source.recipeSettings[name]??(name==='seed'?'-1':'')
 }
 function update() {
  const pixelsOnly=upscaleOnly()
  for(const section of panel.querySelectorAll('[data-refine-options]'))section.hidden=pixelsOnly
  if(standalone)control('extras-operation-note').textContent=pixelsOnly
   ?'Upscales the source without a diffusion pass.'
   :'Loads the source image’s prompts and seed when available. You can edit them before refining. Higher denoising can redraw the image.'
  if(standalone){
   const note=control('source-recipe')
   note.hidden=pixelsOnly||!source
   const missing=source?Object.entries(sourceRecipeFields).filter(([name])=>!Object.hasOwn(source.recipeSettings,name)).map(([,label])=>label):[]
   note.textContent=missing.length?`Source recipe missing: ${missing.join(', ')}. Set the missing fields before refining, or leave prompts blank and use seed −1 for random.`:
    'Loaded positive prompt, negative prompt, and seed from the source image.'
  }
  if(standalone){
   control('pixel-extras').hidden=!pixelsOnly
   control('extras-batch').hidden=!pixelsOnly
   control('load-batch').disabled=control('load-folder').disabled=Boolean(active)
   const latentChoice=Array.from(field('hiresUpscaler').options).find(option=>option.value===standaloneLatentUpscaler)
   if(latentChoice){
    latentChoice.disabled=pixelsOnly
    if(pixelsOnly&&field('hiresUpscaler').value===standaloneLatentUpscaler)field('hiresUpscaler').value=capabilities?.upscalers?.pixel?.[0]??''
   }
  }
  if(editing)control('source-size').disabled=!source||Boolean(active)
 const hiresOn=standalone||!editing&&field('hiresEnabled').value==='on'
  const size=(pixelsOnly?extrasDimensions:hiresDimensions)(standalone?source?.width:Number(field('width').value),standalone?source?.height:Number(field('height').value),readSettings(),!imageBased)
  control('hires-settings').hidden=editing
  for(const input of control('hires-settings').querySelectorAll('input,select,textarea'))input.disabled=editing
  if(!imageBased)showHiresModules()
  const batch=pixelsOnly&&batchFiles.length>0
  if(imageBased)control('source-name').textContent=batch?batchFiles.length+' source images':source?source.name+' · '+source.width+' × '+source.height+' px':'No source image'
  const firstPassSize=imageBased?'':field('width').value+' × '+field('height').value+' → '
  control('hires-size').textContent=batch?'Output dimensions are checked separately for each image.':size?firstPassSize+size.width+' × '+size.height+' px':standalone&&!source?'Open a source image to calculate dimensions.':standalone?'Set both target dimensions or set both to 0. Keep the output within 8 MP.':'Keep the Hires Fix output within 8 MP.'
  control('hires-aspect').textContent=standalone&&field('hiresUpscaler').value===standaloneLatentUpscaler
   ? 'Latent resize stretches the source if you change its aspect ratio.'
   : standalone?'Explicit dimensions can crop the image to the target aspect ratio.':'Set both dimensions to 0 to use Upscale by. Set one dimension to preserve the aspect ratio, or both to set the output size.'
  const available=pixelsOnly?capabilities?.extras:editing?capabilities?.img2img:standalone||hiresOn?capabilities?.hiresFix:capabilities?.textToImage
  if(!imageBased)field('hiresNegative').readOnly=Number(field('hiresCfg').value)<=1
  const choices=hiresOn?[...Object.keys(selections),...Object.keys(overrideChoices)]:Object.keys(selections)
  const unavailable=choices.find(name=>!field(name).selectedOptions[0]||field(name).selectedOptions[0].disabled)
  const needsRestart=hiresOn&&!standalone&&!capabilities?.hiresOverrides&&hiresOverrideFields.some(name=>field(name).value)
  if(needsRestart)control('hires-size').textContent='Restart Patchbrush to use second-pass overrides.'
  const reason=active?'':checking?'Checking Forge…':!available?'Connect to Forge to generate.':
   imageBased&&!source&&!batch?'Open a source image, use the Inpaint base, or send a Text to Image result.':
   unavailable&&!pixelsOnly?'Choose an available '+(({checkpoint:'checkpoint',sampler:'sampler',scheduler:'scheduler',hiresCheckpoint:'Hires checkpoint',hiresSampler:'Hires sampler',hiresScheduler:'Hires scheduler'})[unavailable])+'.':
   needsRestart?'Restart Patchbrush to use second-pass overrides.':
   hiresOn&&!imageBased&&!accepts('hiresModules',field('hiresModules').value)?'Choose available Hires VAE / Text Encoder modules, Built-in, or Use same choices.':
   hiresOn&&!field('hiresUpscaler').value?'Select a Forge upscaler.':
   hiresOn&&!size&&!batch?'Set a smaller scale or valid target dimensions. Output limits are 4,096 px per side and 8,388,608 total pixels.':''
  control('blocker').textContent=reason
  control('blocker').hidden=!reason
  if(standalone){
   control('fit-hires').hidden=batch||!source||Boolean(size)
   control('fit-hires').disabled=!source||Boolean(size)||Boolean(active)
  }
  control('generate').disabled=Boolean(active||reason)
  if(!imageBased){
   const help=active?'Wait for the current job to finish.':!selected?'Generate and select a Text to image result first.':
    reportedSeed(selected.entry)==='Unknown'?'Forge must report a seed for the selected result.':
    !capabilities?.hiresFix?'Connect to Forge to run Hires fix.':''
   control('run-selected-hires').disabled=Boolean(help)
   control('selected-hires-help').textContent=help||'Uses the Hires fix settings below.'
  }
  control('stop').disabled = !active||active.stopping
  control('defaults').disabled = Boolean(active||checking||!capabilities?.textToImage)
  control('reconnect').disabled = Boolean(active||checking)
 }
 async function check() {
  if(active)return
  checking ??= (async()=>{
   control('connection').textContent='Checking Forge…'
   try{
    const file=await store.load()
    if(file){
     personalDefaults=file.defaults
     if(file.lastUsed)preferences=file.lastUsed
     else store.remember(preferences)
    }
    capabilities=await requestForge('capabilities')
    refreshForgeFields()
    control('connection').textContent=(editing?capabilities.img2img:standalone?capabilities.hiresFix:capabilities.textToImage)?'Forge connected':'Restart the Patchbrush launcher to enable '+title+'.'
   }catch(error){
    capabilities=null
    refreshForgeFields()
    control('connection').textContent=error.message
   }
  })().finally(()=>{checking=null;update()})
  update()
  return checking
 }
 function refreshForgeFields(){
  const names=Object.keys(sourceRecipeFields)
  const values=standalone&&source?.recipeApplied?names.map(name=>field(name).value):null
  populate()
  if(values)names.forEach((name,index)=>field(name).value=values[index])
 }
 function choose(index) {
  if(!results||index<0||index>=results.samples.length)return
  picker.selectedIndex=index
  const sample = results.samples[index]
  selected = {...sample,...decodeSample(sample.raw,sample.w??results.w,sample.h??results.h)}
  control('seed').disabled = typeof reportedSeed(sample.entry)!=='number'
  for(const [position,tile] of Array.from(control('batch-grid').children).entries())tile.setAttribute('aria-pressed',String(position===index))
  editor.preview(selected.image,title+' · '+sampleLabel(sample),index,results.samples.length)
  update()
 }
 function sampleLabel(sample){
  return 'Candidate '+sample.number+(sample.upscaled?' · Upscaled':'')+(sample.name?' · '+sample.name:' · Seed '+reportedSeed(sample.entry))
 }
 function updateBatchGrid(){
  const {samples}=results
  picker.replaceChildren(...samples.map(sample=>new Option(sampleLabel(sample),sample.number)))
  const grid=control('batch-grid')
  control('batch-summary').hidden=samples.length<2
  grid.replaceChildren(...(samples.length<2?[]:samples.map((sample,index)=>{
   const button=document.createElement('button'),image=document.createElement('img'),label=document.createElement('span')
   button.type='button';button.title=sampleLabel(sample);button.onclick=()=>choose(index)
   image.alt='';image.loading='lazy';image.decoding='async'
   image.src=sample.raw.startsWith('data:')?sample.raw:'data:image/png;base64,'+sample.raw
   label.textContent='#'+sample.number+(sample.upscaled?' · Upscaled':'')
   button.append(image,label)
   return button
  })))
 }
 if(!imageBased)control('run-selected-hires').onclick=async()=>{
  try{await editor.runSelectedHires()}catch(error){status.textContent=error.message}
 }
 async function poll(job) {
  if(active!==job||job.stopping)return
  try {
   const result = await requestForge('progress',{id:job.id})
   if(active!==job||job.stopping)return
   if(result.fraction>0)progress.value=result.fraction
   if(result.image&&result.image!==job.preview){
    job.preview=result.image
    const image=new Image()
    image.src=result.image
    await image.decode()
    if(active===job&&!job.stopping)editor.live(image)
   }
  } catch { /* A preview failure does not invalidate the job. */ }
  if(active===job&&!job.stopping)job.timer=setTimeout(()=>poll(job),650)
 }
 form.oninput = form.onchange = event => {
  if(event?.type==='input'&&!imageBased&&event.target.matches('[data-hires-module-mode],[data-hires-module-list]'))return
  if(event?.target===field('extrasOperation'))applySourceRecipe()
  syncSliders();if(!checking) persist();update()
 }
 form.addEventListener('invalid',event=>{
  for(let group=event.target.closest('details');group;group=group.parentElement?.closest('details'))group.open=true
  status.textContent=event.target.validationMessage
 },true)
 async function runUpscaleBatch(job,settings,files){
  const samples=[],warnings=[]
  let saved=0
  for(const [index,file] of files.entries()){
   if(job.stopping)break
   try{
    status.textContent='Upscaling '+(index+1)+' of '+files.length+' · '+file.name
    const input=await readSource(file)
    if(job.stopping)break
    const output=extrasDimensions(input.width,input.height,settings)
    if(!output)throw Error('Requested dimensions exceed the Extras size limit.')
    job.id=crypto.randomUUID()
    job.submitted=true
    const result=await requestForge('hires',{id:job.id,width:input.width,height:input.height,settings,image:input.image})
    if(result.cancelled)break
    const actual=decodeSample(result.image).image
    const finished=completedSamples(result,actual.w,actual.h)
    samples.push(...finished.samples.map(sample=>({...sample,number:index+1,name:file.name,w:actual.w,h:actual.h})))
    warnings.push(...finished.warnings,...(result.archive?.warnings??[]))
    saved+=result.archive?.files?.length??0
   }catch(error){warnings.push(file.name+': '+error.message)}
   finally{job.submitted=false;progress.value=(index+1)/files.length}
  }
  return {samples,warnings,saved}
 }
 form.noValidate=!imageBased
 form.onsubmit = event => submit(event)
 async function submit(event, firstPass=null) {
  event.preventDefault()
  if(!firstPass&&control('generate').disabled)return
  const settings=readSettings()
  if(firstPass)Object.assign(settings,{count:'1',batchSize:'1',hiresEnabled:'on',seed:String(firstPass.seed),variationSeed:firstPass.variationSeed})
  if(!imageBased){
   const invalid=Array.from(form.elements).find(input=>input.willValidate&&!input.validity.valid&&
    (settings.hiresEnabled==='on'||!input.closest('[data-hires-settings]')))
   if(invalid){invalid.reportValidity();status.textContent='Check the highlighted generation setting.';return}
  }
  const pixelsOnly=upscaleOnly()
  const files=pixelsOnly?batchFiles.slice():[]
  const batch=files.length>0
  const width=firstPass?.width??(standalone?source?.width:Number(settings.width)),height=firstPass?.height??(standalone?source?.height:Number(settings.height))
  const output=pixelsOnly?extrasDimensions(width,height,settings):standalone||settings.hiresEnabled==='on'?hiresDimensions(width,height,settings,!imageBased):{width,height}
  if(!output&&!batch)return
  const image=firstPass?.raw??(imageBased?source?.image:undefined)
  const total=pixelsOnly?files.length||1:Number(settings.count)*Number(settings.batchSize)
  if(!imageBased&&!settings.prompt.trim())return status.textContent='Enter a positive prompt.'
  if(!standalone&&width*height>maxPixels)return status.textContent='Choose dimensions at or below 2 megapixels.'
  if(!Number.isSafeInteger(total))return status.textContent='Reduce the batch count or size.'
  persist()
  const job=active={id:crypto.randomUUID(),batch}
  if(!firstPass){results=selected=null;control('review').hidden=true;control('seed').disabled=true}
  editor.start(Boolean(firstPass))
  status.textContent=batch?'Preparing '+total+' images…':'Generating '+total+' at '+output.width+' × '+output.height+'…'
  progress.hidden=false
  progress.removeAttribute('value')
  update()
  if(!batch)job.timer=setTimeout(()=>poll(job),350)
  try{
   let finished
   if(batch)finished=await runUpscaleBatch(job,settings,files)
   else{
    const result=await requestForge(editing?'img2img':standalone?'hires':'txt2img',{id:job.id,width,height,settings,image,selectedHires:firstPass?true:undefined})
    if(result.cancelled){status.textContent='Generation interrupted.';return}
    if(firstPass||pixelsOnly&&(!Number(settings.hiresWidth)||settings.extrasCrop==='off')){
     const actual=decodeSample(result.image).image
     output.width=actual.w;output.height=actual.h
    }
    finished=completedSamples(result,output.width,output.height)
    finished.warnings.push(...(result.archive?.warnings??[]))
    finished.saved=result.archive?.files?.length??0
   }
   const {samples,warnings,saved}=finished
   if(job.stopping&&!samples.length){status.textContent='Batch interrupted.';return}
   const summary=samples.length+' of '+total+' usable'
   if(!samples.length)throw Error([summary,...warnings].join('. '))
   if(firstPass){
    const sample=samples[0]
    results.samples[firstPass.index]={...sample,number:firstPass.number,upscaled:true,w:output.width,h:output.height}
   }else{
    results={samples,w:output?.width,h:output?.height}
    control('count').textContent='Completed samples · '+summary
   }
   updateBatchGrid()
   const warning=[samples.length<total?'Forge returned fewer usable samples than requested.':'',...warnings].filter(Boolean).join(' ')
   if(firstPass&&warning)control('warnings').textContent=[control('warnings').textContent,warning].filter(Boolean).join(' ')
   if(!firstPass)control('warnings').textContent=warning
   control('review').hidden=false
   control('review').parentElement.scrollTop=0
   choose(firstPass?.index??0)
   editor.archive(saved?(pixelsOnly?'Saved '+saved+' PNG/JPG '+(saved===1?'pair':'pairs')+' to outputs/upscale-only.':
    'Saved '+saved+' '+(saved===1?'image':'images')+' to outputs.'):'')
   status.textContent=job.stopping?'Batch interrupted. Finished outputs are saved.':saved?'Open the Image library to find the saved results.':'Select an image to inspect.'
  }catch(error){
   status.textContent=error.message
  }finally{
   clearTimeout(job.timer)
   active=null
   progress.hidden=true
   editor.finish()
   update()
  }
 }
 function swap(a,b){
  const first=field(a),second=field(b)
  const value=first.value
  first.value=second.value
  second.value=value
  form.onchange()
 }
 control('swap-size').onclick=()=>swap('width','height')
 control('swap-hires').onclick=()=>swap('hiresWidth','hiresHeight')
 control('load-personal').onclick=async()=>{
  const file=await store.load()
  if(!file)return
  personalDefaults=file.defaults
  preferences={}
  populate()
  persist()
  update()
 }
 control('save-personal').onclick=async()=>{
  if(!await store.load())return
  personalDefaults=Object.fromEntries(Object.entries(readSettings()).filter(([name,value])=>accepts(name,value)))
  if(await store.saveDefaults(personalDefaults))control('settings-status').textContent='Saved to Patchbrush.settings.json.'
 }
 control('reconnect').onclick=check
 control('defaults').onclick=()=>{
  preferences={}
  populate(false)
  persist()
  update()
 }
 control('stop').onclick=async()=>{
  if(!active||active.stopping)return
  const job=active
  job.stopping=true
  update()
  if(job.batch&&!job.submitted)return
  try{
   await requestForge('interrupt',{id:job.id})
   if(active===job)status.textContent='Waiting for Forge to stop…'
  }catch(error){
   if(active===job&&!job.batch){
    job.stopping=false
    clearTimeout(job.timer)
    job.timer=setTimeout(()=>poll(job),650)
    status.textContent=error.message
    update()
   }
  }
 }
 control('random').onclick=()=>{field('seed').value='-1';persist()}
 control('seed').onclick=()=>{
  const seed=reportedSeed(selected?.entry)
  if(typeof seed==='number'){field('seed').value=seed;persist()}
 }
 picker.onchange=()=>choose(picker.selectedIndex)
 const file = () => selected.file??=new File([selected.bytes],(editing?'patchbrush-img2img-':standalone?'patchbrush-hires-':'patchbrush-created-')+selected.number+'-'+crypto.randomUUID()+'.png',{type:'image/png'})
 async function readSource(file){
  const image=new Image()
  const url=URL.createObjectURL(file)
  try{
   image.src=url
   await image.decode()
   const width=image.naturalWidth,height=image.naturalHeight
   if(width>16384||height>16384||width*height>32_000_000)throw Error('Choose a smaller source image.')
   let data
   if(file.type==='image/png')data=await new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(reader.result.split(',')[1])
    reader.onerror=()=>reject(reader.error)
    reader.readAsDataURL(file)
   })
   else{
    const canvas=document.createElement('canvas')
    canvas.width=width
    canvas.height=height
    canvas.getContext('2d').drawImage(image,0,0)
    data=canvas.toDataURL('image/png').split(',')[1]
   }
   if(!data)throw Error('Could not encode the source image.')
   return {width,height,image:data,name:file.name,file,preview:image}
  }finally{URL.revokeObjectURL(url)}
 }
 async function setSource(file,knownRecipe){
  if(!file||!imageBased)return false
  if(active){status.textContent='Wait for the current job before loading another source.';return false}
  if(source?.file===file&&!selected&&!batchFiles.length)return true
  const revision=++sourceLoad
  try{
   const next=await readSource(file)
   if(standalone){
    const metadata=await pngRecipe(file).catch(()=>'')
    const recorded={...parseImageRecipe(knownRecipe??'')?.settings,...parseImageRecipe(metadata)?.settings}
    next.recipeSettings=Object.fromEntries(Object.keys(sourceRecipeFields).filter(name=>typeof recorded[name]==='string'&&accepts(name,recorded[name])).map(name=>[name,recorded[name]]))
   }
   if(revision!==sourceLoad||active)return false
   const {preview,...input}=next
   source=input
   applySourceRecipe()
   batchFiles=[]
   selected=null
   if(results)picker.selectedIndex=-1
   else control('review').hidden=true
   if(editing&&!preferences.width&&!preferences.height&&!personalDefaults.width&&!personalDefaults.height)setSourceDimensions()
   control('seed').disabled=true
   editor.source(preview)
   status.textContent=''
   update()
   return true
  }catch(error){status.textContent=error.message;return false}
 }
 function setSourceDimensions(){
  if(!source)return
  const scale=Math.min(1,2048/Math.max(source.width,source.height),Math.sqrt(maxPixels/(source.width*source.height)))
  field('width').value=Math.max(64,Math.floor(source.width*scale/8)*8)
  field('height').value=Math.max(64,Math.floor(source.height*scale/8)*8)
 }
 if(editing)control('source-size').onclick=()=>{setSourceDimensions();form.onchange()}
 if(standalone){
  async function selectBatch(event){
   const files=Array.from(event.target.files).filter(file=>/\.(png|jpe?g|webp)$/i.test(file.name))
   event.target.value=''
   if(active)return
   if(!files.length){status.textContent='No PNG, JPEG or WebP images selected.';return}
   await setSource(files[0])
   if(active)return
   batchFiles=files
   update()
  }
  control('load-batch').onclick=()=>control('batch-input').click()
  control('load-folder').onclick=()=>control('folder-input').click()
  control('batch-input').onchange=control('folder-input').onchange=selectBatch
  control('fit-hires').onclick=()=>{
   const size=fitHiresDimensions(source.width,source.height,Number(field('hiresScale').value)||1)
   field('hiresWidth').value=size.width
   field('hiresHeight').value=size.height
   form.onchange()
  }
 }
 if(imageBased){
  control('source').onchange=event=>{setSource(event.target.files[0]);event.target.value=''}
  control('load-source').onclick=()=>control('source').click()
  control('use-source').onclick=async ()=>{const file=await editor.base();if(file)setSource(file);else status.textContent='Open a target image in Inpaint first.'}
 }
 populate()
 update()
 return {
  check, accepts:(name,value)=>!(standalone&&['width','height','cfg','distilledCfg','hiresEnabled'].includes(name))&&accepts(name,value), setSource,
  source:()=>source,
  clearCanvas(){
   if(active)return false
   sourceLoad++
   source=results=selected=null
   batchFiles=[]
   control('review').hidden=true
   picker.replaceChildren()
   control('seed').disabled=true
   status.textContent=''
   update()
   return true
  },
  launchStatus:()=>status.textContent,
  runSingleHires(){
   if(imageBased||active||!selected||!capabilities?.hiresFix)return false
   const sample=results.samples.find(item=>item.number===selected.number)
   const seed=reportedSeed(sample?.entry)
   if(seed==='Unknown')throw Error('Forge did not report a seed for this result. Generate a new Text to image candidate first.')
   const settings=readSettings()
   const {w:width,h:height}=selected.image
   if(!settings.hiresUpscaler||!accepts('hiresModules',settings.hiresModules)||!hiresDimensions(width,height,settings,true))
    throw Error('Check the upscaler, dimensions, and module choices under Text to image → Hires fix.')
   const variationSeed=sample.entry.infotext?.match(/(?:^|, )Variation seed: (\d+)(?:,|$)/m)?.[1]
   submit({preventDefault(){}},{width,height,seed,variationSeed,index:picker.selectedIndex,number:sample.number,raw:sample.raw.replace(/^data:image\/png;base64,/,'')})
   return Boolean(active)
  },
  async prepare(){if(!capabilities)await check()},
  set(name,value){const input=field(name);input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}))},
  snapshot(){
   return {settings:Object.fromEntries(fields.map(name=>[name,field(name).value])),
    choices:{...Object.fromEntries([...Object.keys(selections),...Object.keys(overrideChoices),'hiresUpscaler',...(standalone?['extrasSecond','extrasOperation','extrasCrop']:[])].map(name=>
     [name,Array.from(field(name).options).filter(option=>!option.disabled).map(option=>option.value)])),hiresModules:capabilities?.hiresModules??[]},
    batchLimits:{count:Number(field('count').max),batchSize:Number(field('batchSize').max)},
    connected:Boolean(capabilities?.textToImage),generating:Boolean(active),
    candidates:results?.samples.map(sample=>({number:sample.number,seed:reportedSeed(sample.entry)}))??[],
    selected:selected?.number??null,
    source:source&&{name:source.name,width:source.width,height:source.height},
   }
  },
  visibleFile:()=>selected?file():source?.file,
  deselect(){selected=null;picker.selectedIndex=-1;control('seed').disabled=true;update()},
  visibleRecipe:()=>selected?.entry?.infotext,
  selectedImage:()=>selected?.image,
  batch:()=>results,
  stepPreview(direction){
   const count=results?.samples.length??0
   if(count>1&&picker.selectedIndex>=0)choose((picker.selectedIndex+direction+count)%count)
  },
  chooseCandidate(number){
   const index=results?.samples.findIndex(sample=>sample.number===number)??-1
   if(index<0)throw Error('That candidate is unavailable.')
   choose(index)
  },
  action(name){
   if(name==='download')return selected&&editor.download(file())
   if(name==='use-base')return selected&&editor.useBase(file())
   if(name==='send-hires')return selected&&editor.sendHires(file(),readSettings(),selected.entry?.infotext)
   return control(name).click()
  },
 }
}
