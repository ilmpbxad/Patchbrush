import { starterPrompts, workflowSettings } from './settings.js'
import { png } from './png.js'
import { requestForge as request, sortChoices, reportedSeed, decodeSample, completedSamples, sliderField } from './forge-client.js'
import { blend, inpaintGeometry, prepareRegion, mergeRegion, MIN_PROCESSING_PERCENT, MAX_PROCESSING_PERCENT, PROCESSING_BUDGET, MAX_INPAINT_EDGE } from './pixels.js'
import { generationFields, softInpaintingFields } from './commands.js'

const presets = { standard: 0.75, refine: 0.25, seam: 0.2 }
const settingsKey = 'patchbrush-inpaint-settings-v1'
const forgeChoices = ['checkpoint', 'sampler', 'scheduler']
const sliderFields = ['processingPercent','noiseAmount','noiseOpacity','distilledCfg','cfg','denoise','padding','blur','steps',
 ...softInpaintingFields.map(({name})=>name)]
const guideFill = {
 'original-noise':'Original + Noise',
 'original-sketch':'Original + Sketch',
 'original-sketch-noise':'Original + Sketch + Noise',
}
const includesSketch = fill => fill === 'original-sketch' || fill === 'original-sketch-noise'
const includesNoise = fill => fill === 'original-noise' || fill === 'original-sketch-noise'
function readSettings() {
 try {
  const values = JSON.parse(localStorage.getItem(settingsKey))
  return Object.fromEntries(generationFields.filter(name => typeof values?.[name] === 'string')
   .map(name => [name, values[name]]))
 } catch {
  return {}
 }
}

function assertCurrent(editor, snapshot, expected, expectedBase = snapshot.data) {
 const { target, candidate, painting, maskMode } = editor.read()
 if ((maskMode??'masked')!==snapshot.maskMode || painting || candidate !== expected || target.data !== expectedBase ||
     target.w !== snapshot.w || target.h !== snapshot.h || target.amount !== snapshot.amount ||
     (snapshot.usesSketch && target.sketchRevision !== snapshot.sketchRevision) ||
     target.mask.length !== snapshot.mask.length || target.mask.some((v, i) => v !== snapshot.mask[i])) {
  throw Error('Target, mask, feather or candidate changed. Generate again for the current edit.')
 }
}

async function encode(data, width, height) {
 const blob = await png(data, width, height)
 return new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result.split(',', 2)[1])
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
 })
}

async function saveHistory(id,snapshot,settings){
 const put=async(part,data,type='image/png')=>{
  const response=await fetch('/api/edits/'+id+'/'+part,{method:'POST',headers:{'Content-Type':type},body:data})
  if(!response.ok)throw Error((await response.json()).error)
 }
 const {w,h}=snapshot
 await put('base',await png(snapshot.data,w,h))
 const rgba=new Uint8ClampedArray(w*h*4)
 for(let i=0;i<snapshot.mask.length;i++){
  const offset=i*4
  rgba[offset]=rgba[offset+1]=rgba[offset+2]=snapshot.mask[i]?255:0
  rgba[offset+3]=255
 }
 await put('mask',await png(rgba,w,h))
 if(snapshot.sketch){
  for(let i=0;i<snapshot.sketch.length;i++){
   const ink=snapshot.sketch[i],offset=i*4
   rgba[offset]=(ink>>>16)&255
   rgba[offset+1]=(ink>>>8)&255
   rgba[offset+2]=ink&255
   rgba[offset+3]=ink>>>24
  }
  await put('sketch',await png(rgba,w,h))
 }
 await put('finish',JSON.stringify({settings}),'application/json')
}

export function connectGeneration(panel, editor) {
 panel.innerHTML = `
  <form class="generation-form">
   <div class="generation-actions">
   <div class="workflow-primary"><div class="workflow-run-buttons"><button type="submit" data-generate disabled>Generate</button><button type="button" data-interrupt disabled>Interrupt</button></div><small data-connection role="status">Forge not checked</small><button type="button" data-check>Reconnect</button></div>
   <div class="workflow-tools" role="group" aria-label="Saved defaults">
    <button type="button" data-load-personal>Load Patchbrush defaults</button><button type="button" data-save-personal>Save current as defaults</button>
    <button type="button" data-inpaint disabled>Load inpaint defaults</button>
    <button type="button" data-generation disabled title="Load the shared settings from Forge’s text-to-image tab">Load text to image defaults</button>
   </div>
   <small data-settings-status role="status"></small>
   <small data-settings-warning hidden>Choose an available checkpoint, sampler, and schedule before generating.</small>
   <small data-restart-warning role="status" hidden>The running backend supports up to 100%. Close the old Patchbrush launcher and reopen it, or use 100% or lower.</small>
   <small data-job role="status"></small>
   <div class="generation-preview" data-monitor hidden>
    <progress data-progress max="1" aria-label="Forge generation progress"></progress>
   </div>
   </div>
   <div class="generation-options" data-options tabindex="0" role="region" aria-label="Generation settings">
   <div class="section-toolbar" data-section-toolbar></div>
   <div data-recipe-copy></div>
   <div class="generation-preview" data-review hidden>
    <label><span data-count>Forge results</span><select data-picker></select></label>
    <small data-reported></small>
    <small data-warnings></small>
    <button type="button" data-inspect disabled>Inspect in preview</button>
    <button type="button" data-apply disabled>Apply candidate</button>
   </div>
   <button type="button" data-view-result hidden>View output</button>
   <label>Mode <select name="mode">
    <option value="standard">Masked inpainting</option><option value="refine">Low-denoise refinement</option><option value="seam">Seam repair</option>
   </select></label>
   <label>Checkpoint <select name="checkpoint"></select></label>
   <details class="settings-group" open><summary>Prompts</summary><fieldset>
   <label>Positive prompt <textarea name="prompt" rows="3">${starterPrompts.prompt}</textarea></label>
   <label>Negative prompt <textarea name="negative" rows="2">${starterPrompts.negative}</textarea></label>
   </fieldset></details>
   <details class="settings-group" open><summary>Inpaint</summary><fieldset>
    ${sliderField('blur','Mask blur (px)',0,64,4)}
    <label>Mask mode <select name="maskMode"><option value="masked">Inpaint masked</option><option value="unmasked">Inpaint unmasked</option></select></label>
    <small data-mask-mode-help hidden>Paint the pixels to protect. Forge edits outside the painted mask.</small>
    <label>Masked content <select name="fill">
     <option value="0">Fill</option><option value="1" selected>Original</option>
     <option value="2">Latent noise</option><option value="3">Latent nothing</option>
     <option value="original-noise">Original + Noise</option>
     <option value="original-sketch">Original + Sketch</option>
     <option value="original-sketch-noise">Original + Sketch + Noise</option>
    </select></label>
    <div class="generation-guide" data-noise hidden>
     ${sliderField('noiseAmount','Gaussian noise amount (%)',0,100,35)}
     ${sliderField('noiseOpacity','Noise opacity (%)',0,100,50)}
    </div>
    <div class="generation-grid" data-sketch hidden>
     <label>Sketch opacity (%) <input name="sketchOpacity" type="number" min="0" max="100" value="75" required></label>
     <button type="button" data-edit-sketch>Draw sketch</button>
    </div>
    <button type="button" data-preview-starting hidden>Preview starting image</button>
    <label>Inpaint area <select name="area"><option value="masked">Only masked</option><option value="whole">Whole picture</option></select></label>
    <div data-padding>${sliderField('padding','Padding (px)',0,1024,40)}</div>
    <label data-seam hidden>Seam width (px) <input name="seamWidth" type="number" min="1" max="512" value="16" required></label>
   </fieldset></details>
   <details class="settings-group" open><summary>Soft Inpainting</summary><fieldset>
    <label>Forge extension <select name="softInpaint"><option value="off">Off</option><option value="on">On</option></select></label>
    <small data-soft-unavailable hidden>Soft Inpainting is unavailable. Reconnect to a Forge instance with the extension, or turn it off to generate.</small>
    <div class="generation-guide" data-soft-settings hidden>
     ${softInpaintingFields.map(({name,label,min,max,value,step})=>sliderField(name,label,min,max,value,step)).join('')}
    </div>
   </fieldset></details>
   <details class="settings-group" open><summary>Sampling</summary><fieldset>
    <label>Sampling method <select name="sampler"></select></label>
    <label>Schedule type <select name="scheduler"></select></label>
    ${sliderField('steps','Sampling steps',1,150,24)}
   </fieldset></details>
   <details class="settings-group" open><summary>Dimensions and batch</summary><fieldset>
    ${sliderField('processingPercent','Processing budget (% of 1.15 MP)',MIN_PROCESSING_PERCENT,MAX_PROCESSING_PERCENT,100)}
    <small data-size>Paint a target mask to see processing dimensions. Export uses the original size.</small>
    <div class="generation-grid">
     <label>Batch count <select name="count"><option>1</option><option>2</option><option>3</option><option>4</option></select></label>
     <label>Batch size <input value="1" readonly></label>
    </div>
   </fieldset></details>
   <details class="settings-group" open><summary>Guidance and seed</summary><fieldset>
    ${sliderField('distilledCfg','Distilled CFG',0,30,3.5,.1,'any')}
    ${sliderField('cfg','CFG scale',0,30,5,.1)}
    ${sliderField('denoise','Denoising strength',0,1,.75,.01)}
    <label>Seed <input name="seed" type="number" min="-1" max="4294967295" value="-1" required></label>
    <div class="row"><button type="button" data-random-seed>Random seed</button><button type="button" data-reuse-seed disabled>Reuse selected seed</button></div>
   </fieldset></details>
   </div>
  </form>`
 const form = panel.querySelector('form')
 const field = name => form.elements.namedItem(name)
 const control = name => panel.querySelector('[data-' + name + ']')
 const status = control('job')
 const progress = control('progress')
 let remembered = readSettings()
 const store=workflowSettings('inpaint',message=>{control('settings-status').textContent=message})
 let selectedSeed
 let previewTimer, randomNoiseSeed
 let connected = false, checking = false, job, defaults, initialized = false, connection
 let backendMaxPercent = MAX_PROCESSING_PERCENT
 let softAvailable = false

 function remember(names) {
  const changed={}
  for (const name of names) {
   const input = field(name)
   if (input.validity?.valid === false || input.selectedOptions?.[0]?.disabled ||
       (input.tagName === 'SELECT' && input.selectedIndex === -1)) continue
   changed[name]=remembered[name]=input.value
  }
  store.remember(changed)
  try { localStorage.setItem(settingsKey, JSON.stringify(remembered)) } catch { /* Storage is optional. */ }
 }

 function restore(name, value) {
  const input = field(name)
  const previous = input.value
  input.value = value
  if (input.validity?.valid === false || (input.tagName === 'SELECT' && input.selectedIndex === -1)) {
   input.value = previous
  }
  syncSlider(name)
 }

 function syncSlider(name) {
  if (sliderFields.includes(name) && field(name).validity?.valid !== false) {
   control('slider-' + name.toLowerCase()).value = field(name).value
  }
 }

 for (const name of sliderFields) {
  control('slider-' + name.toLowerCase()).oninput = event => {
   const input = field(name)
   input.value = event.target.value
   input.dispatchEvent(new Event('input',{bubbles:true}))
  }
 }

 function prepare(target,candidate,settings) {
  let startingContent
  if (includesSketch(settings.fill)) {
   startingContent = {kind:'sketch',opacity:Number(settings.sketchOpacity)/100}
  }
  if (includesNoise(settings.fill)) {
   const seed = settings.seed === '-1'
    ? (randomNoiseSeed ??= crypto.getRandomValues(new Uint32Array(1))[0])
    : Number(settings.seed)
   startingContent = {
    kind:includesSketch(settings.fill)?'sketch-noise':'noise', sketchOpacity:Number(settings.sketchOpacity)/100,
    amount:Number(settings.noiseAmount)/100, opacity:Number(settings.noiseOpacity)/100, seed,
   }
  }
  const previous = settings.mode === 'standard' ? null : candidate
  const source = previous ? blend(target,previous) : target.data
  const region = prepareRegion(target,source,settings.mode,Number(settings.padding || 0),Number(settings.seamWidth),
   settings.area,startingContent,Number(settings.processingPercent ?? 100),settings.maskMode)
  return { previous, region, startingContent }
 }

 function previewStarting() {
  clearTimeout(previewTimer)
  const { target, candidate, painting } = editor.read()
  try {
   if (!target.data || painting) throw Error('Load a base image and finish painting its mask first.')
   const settings = Object.fromEntries(new FormData(form))
   if (!Object.hasOwn(guideFill,settings.fill)) throw Error('Choose an Original + Noise or Sketch option to preview.')
   const invalid = generationFields.find(name => !field(name).disabled && field(name).type === 'number' && !field(name).validity.valid)
   if (invalid) throw Error('Check the numeric settings before previewing the starting image.')
   const { region } = prepare({ ...target },candidate,settings)
   editor.startingPreview({ data:region.image,w:region.width,h:region.height },guideFill[settings.fill])
   status.textContent = 'Starting image · ' + region.width + ' × ' + region.height
  } catch (error) {
   editor.startingPreview(null,error.message)
   status.textContent = error.message
  }
 }

 function refreshStartingPreview() {
  clearTimeout(previewTimer)
  if (editor.viewingStarting()) {
   previewTimer = setTimeout(() => {
    if (editor.viewingStarting()) previewStarting()
   },150)
  }
 }

 async function pollPreview(active) {
  if (job !== active || active.cancelled) return
  try {
   const update = await request('progress', { id: active.id })
   if (job !== active || active.cancelled) return
   if (update.fraction > 0) progress.value = update.fraction
   if (update.image && update.image !== active.previewSource) {
    active.previewSource = update.image
    const frame = new Image()
    frame.src = update.image
    await frame.decode()
    if (job === active && !active.cancelled) editor.preview(frame, active.base)
   }
  } catch {
   // Keep the last good frame if a poll or image decode fails.
  }
  if (job === active && !active.cancelled) {
   active.previewTimer = setTimeout(() => pollPreview(active), 600)
  }
 }

 control('view-result').onclick = () => editor.view()

 const picker = control('picker'), apply = control('apply'), inspect = control('inspect')
 let stepReview
 function clearReview() {
  control('review').hidden = true
  picker.onchange = apply.onclick = inspect.onclick = null
  stepReview = null
  picker.replaceChildren()
  apply.disabled = true
  inspect.disabled = true
  selectedSeed = undefined
  control('reuse-seed').disabled = true
 }

 function review(result, snapshot, expected, previous, processing, requestedCount) {
  const {width,height} = processing
  const {samples,warnings} = completedSamples(result,width,height)
  const summary = (samples.length < requestedCount ? 'Shortfall: ' : '') + samples.length + ' of ' + requestedCount + ' usable'
  if (!samples.length) throw Error([summary,...warnings].join('. '))
  control('count').textContent = 'Completed samples · ' + summary
  picker.replaceChildren(...samples.map(({entry,number}) =>
   new Option(`${number} · Seed ${reportedSeed(entry)}`, number)))
  picker.selectedIndex = 0
  control('warnings').textContent = [...warnings,...(result.archive?.warnings??[])].join(' ')
  control('review').hidden = false
  control('options').scrollTop = 0
  let decoded
  let label
  let expectedBase=snapshot.data
  function showSelection(open) {
   const { entry, raw, number } = samples[picker.selectedIndex]
   selectedSeed = reportedSeed(entry)
   label = 'Forge candidate ' + number + ' · Seed ' + selectedSeed
   control('reuse-seed').disabled = typeof selectedSeed !== 'number'
   control('reported').textContent = 'Reported seed: ' + selectedSeed +
    ' · Requested seed: ' + (result.requested?.settings?.seed ?? 'Unknown')
   apply.disabled = true
   inspect.disabled = true
   decoded = null
   try {
    assertCurrent(editor, snapshot, expected, expectedBase)
    decoded = decodeSample(raw,width,height).image
    const image=decoded
    editor.review(image,label,expectedBase,open,picker.selectedIndex,samples.length,entry.infotext,()=>mergeRegion(snapshot,previous,processing,image))
    apply.disabled = false
    inspect.disabled = false
    status.textContent = result.archive?.files?.length?'Saved '+result.archive.files.length+' full-resolution outputs. Apply the selected candidate to keep editing.':'Review the processing crop. Apply to update output.'
   } catch (error) {
    status.textContent = 'Candidate unavailable. ' + error.message
   }
  }
  picker.onchange = () => showSelection(true)
  stepReview = direction => {
   const next = picker.selectedIndex + direction
   if (next < 0 || next >= samples.length) return
   picker.selectedIndex = next
   showSelection(true)
  }
  inspect.onclick = () => {
   try {
    assertCurrent(editor,snapshot,expected,expectedBase)
    if(decoded){
     const image=decoded
     editor.review(image,label,expectedBase,true,picker.selectedIndex,samples.length,samples[picker.selectedIndex].entry.infotext,()=>mergeRegion(snapshot,previous,processing,image))
    }
   } catch (error) {
    status.textContent = error.message
   }
  }
  apply.onclick = () => {
   if (!decoded || apply.disabled) return
   try {
    assertCurrent(editor, snapshot, expected, expectedBase)
    const image = mergeRegion(snapshot, previous, processing, decoded)
    image.recipe=samples[picker.selectedIndex].entry.infotext
    const name = 'Forge candidate ' + samples[picker.selectedIndex].number
    editor.load(image, name)
    expected = image
    expectedBase=image.data
    status.textContent = name + ' applied as the target.'
    control('view-result').hidden = false
   } catch (error) {
    status.textContent = error.message
   }
   apply.disabled = true
  }
  showSelection(false)
 }

 function updateButtons() {
  const unavailable = forgeChoices.some(name => field(name).selectedOptions?.[0]?.disabled)
  const overBudget = connected && Number(field('processingPercent').value) > backendMaxPercent
  const missingSoft = field('softInpaint').value === 'on' && !softAvailable
  control('generate').disabled = checking || !connected || Boolean(job) || unavailable || overBudget || missingSoft
  control('settings-warning').hidden = !unavailable || !connected
  control('restart-warning').hidden = !overBudget
  control('interrupt').disabled = !job?.submitted || job.cancelled || job.interrupting
  for (const name of ['inpaint', 'generation']) {
   control(name).disabled = checking || Boolean(job) || !Object.keys(defaults?.[name] || {}).length
  }
 }

 function choices(name, entries, fallback) {
  const select = field(name)
  const previous = select.value
  select.replaceChildren(...sortChoices(entries).map(({ value, label }) => new Option(label, value)))
  if (Object.hasOwn(remembered, name) && !entries.some(item => item.value === remembered[name])) {
   const saved = new Option('Unavailable: ' + (remembered[name] || 'Current Forge checkpoint'), remembered[name])
   saved.disabled = true
   select.append(saved)
   select.value = remembered[name]
  } else if (Object.hasOwn(remembered, name)) select.value = remembered[name]
  else if (entries.some(item => item.value === previous)) select.value = previous
  else if (entries.some(item => item.value === fallback)) select.value = fallback
 }

 function updateArea() {
  control('mask-mode-help').hidden=field('maskMode').value!=='unmasked'
  control('padding').hidden = field('area').value === 'whole'
  field('padding').disabled = control('slider-padding').disabled = control('padding').hidden
 }

 function updateSoft() {
  const enabled = field('softInpaint').value === 'on'
  field('softInpaint').disabled = !softAvailable && !enabled
  control('soft-settings').hidden = !enabled || !softAvailable
  control('soft-unavailable').hidden = softAvailable || (!connected && !enabled)
  for (const {name} of softInpaintingFields) {
   field(name).disabled = control('slider-' + name.toLowerCase()).disabled = !enabled || !softAvailable
  }
 }

 function showProcessingSize({width,height},target,percent){
  const mp=pixels=>(pixels/1_000_000).toFixed(2)+' MP'
  const cap=Math.max(width,height)===MAX_INPAINT_EDGE?' · '+MAX_INPAINT_EDGE+' px edge limit reached':''
  control('size').textContent=width+' × '+height+' processing ('+mp(width*height)+' of '+mp(PROCESSING_BUDGET*percent/100)+' budget) · '+target.w+' × '+target.h+' export'+cap
 }
 function updateSize() {
  if (panel.hidden || job) return
  const { target } = editor.read()
  const { value:percent, validity } = field('processingPercent')
  if(!target.data){control('size').textContent='Load a target and paint a mask to see processing dimensions.';return}
  if(!validity?.valid){control('size').textContent='Enter a valid processing budget.';return}
  if(!target.mask.includes(1)){
   control('size').textContent='Paint a target mask to see processing dimensions. Export uses the original size.'
   return
  }
  const geometry = inpaintGeometry(target,field('mode').value,Number(field('padding').value)||0,
   Number(field('seamWidth').value)||16,field('area').value,Number(percent),field('maskMode').value)
  if(geometry){showProcessingSize(geometry,target,Number(percent));return}
  control('size').textContent=field('maskMode').value==='unmasked'?'Leave some pixels outside the protected mask.':'Paint a target mask to see processing dimensions. Export uses the original size.'
 }

 function updateStartingContent() {
  const fill = field('fill').value
  control('preview-starting').hidden = !Object.hasOwn(guideFill,fill)
  control('noise').hidden = !includesNoise(fill)
  field('noiseAmount').disabled = field('noiseOpacity').disabled = control('noise').hidden
  control('slider-noiseamount').disabled = control('slider-noiseopacity').disabled = control('noise').hidden
  control('sketch').hidden = !includesSketch(fill)
  field('sketchOpacity').disabled = control('sketch').hidden
  editor.sketchOpacity(Number(field('sketchOpacity').value)/100)
 }

 function loadDefaults(name, values=defaults?.[name]??{}) {
  for (const [key, value] of Object.entries(values)) {
   if (generationFields.includes(key)) restore(key, value)
  }
  if (name === 'inpaint') {
   restore('checkpoint','')
   remember(['checkpoint'])
  }
  updateArea()
  updateSoft()
  updateStartingContent()
  updateSize()
  refreshStartingPreview()
  remember(Object.keys(values).filter(key => generationFields.includes(key)))
  updateButtons()
  editor.maskModeChanged?.(field('maskMode').value)
  status.textContent = name==='personal'?'Loaded Patchbrush defaults.':name === 'inpaint' ? 'Loaded Forge Inpaint defaults.' : 'Loaded shared Forge Txt2img settings.'
 }

 function check() {
  if (job) return
  connection ??= refreshConnection().finally(() => { connection = null })
  return connection
 }

 async function refreshConnection() {
  checking = true
  control('check').disabled = true
  control('connection').textContent = 'Checking Forge…'
  updateButtons()
  try {
   const file=await store.load()
   if(file){
    if(file.lastUsed)remembered=file.lastUsed
    else store.remember(remembered)
    for(const [name,value] of Object.entries({...file.defaults,...remembered})){
     if(generationFields.includes(name)&&!forgeChoices.includes(name))restore(name,value)
    }
   }
   const capabilities = await request('capabilities')
   backendMaxPercent = capabilities.maxProcessingPercent ?? 100
   softAvailable = capabilities.softInpainting === true
   const { checkpoints, samplers, schedulers, activeCheckpoint } = capabilities
   choices('checkpoint', checkpoints, '')
   choices('sampler', samplers, 'DPM++ 2M')
   choices('scheduler', schedulers, 'automatic')
   defaults = capabilities.defaults
   if (!initialized || file) {
    for (const [name, value] of Object.entries({...defaults?.inpaint,...starterPrompts,...file?.defaults,...remembered})) {
     if (generationFields.includes(name)) restore(name,value)
    }
    updateArea()
    updateStartingContent()
    updateSize()
    initialized = true
    editor.maskModeChanged?.(field('maskMode').value)
   }
   connected = true
   control('connection').textContent = defaults ? 'Forge connected' : 'Forge connected. Saved defaults unavailable.'
   control('connection').title = activeCheckpoint || ''
  } catch (error) {
   connected = false
   softAvailable = false
   defaults = null
   control('connection').textContent = 'Forge unavailable. ' + error.message
   control('connection').title = ''
  } finally {
   checking = false
   control('check').disabled = false
   updateSoft()
   updateButtons()
  }
 }

 field('mode').onchange = () => {
  const mode = field('mode').value
  const saved = defaults?.inpaint?.denoise
  field('denoise').value = mode === 'standard' && Number.isFinite(saved) ? saved : presets[mode]
  syncSlider('denoise')
  control('seam').hidden = field('mode').value !== 'seam'
  remember(['mode','denoise'])
 }
 field('area').onchange = updateArea
 field('softInpaint').onchange = updateSoft
 field('fill').onchange = updateStartingContent
 control('edit-sketch').onclick = () => editor.editSketch()
 control('preview-starting').onclick = previewStarting
 for (const [name,value] of Object.entries(remembered)) {
  if (forgeChoices.includes(name)) {
   const option = new Option(value || 'Current Forge checkpoint',value)
   option.disabled = true
   field(name).append(option)
   field(name).value = value
  } else restore(name,value)
 }
 updateArea()
 updateSoft()
 updateStartingContent()
 control('seam').hidden = field('mode').value !== 'seam'
 form.oninput = form.onchange = event => {
  const name = event.target.name
  if (generationFields.includes(name)) {
   remember([name])
   syncSlider(name)
   if (name === 'sketchOpacity' && event.target.validity.valid) updateStartingContent()
   if (['mode','maskMode','area','padding','seamWidth','processingPercent'].includes(name)) updateSize()
   if(name==='maskMode'){updateArea();editor.maskModeChanged?.(field('maskMode').value)}
   if (['mode','maskMode','area','padding','seamWidth','processingPercent','fill','noiseAmount','noiseOpacity','sketchOpacity','seed'].includes(name)) {
    refreshStartingPreview()
   }
   updateButtons()
  }
 }
 control('load-personal').onclick=async()=>{
  const file=await store.load()
  if(file)loadDefaults('personal',{...defaults?.inpaint,...starterPrompts,...file.defaults})
 }
 control('save-personal').onclick=async()=>{
  if(!await store.load())return
  const values=Object.fromEntries(generationFields.filter(name=>field(name).validity.valid&&!field(name).selectedOptions?.[0]?.disabled).map(name=>[name,field(name).value]))
  if(await store.saveDefaults(values))control('settings-status').textContent='Saved to Patchbrush.settings.json.'
 }
 control('random-seed').onclick = () => {
  field('seed').value = '-1'
  randomNoiseSeed = undefined
  remember(['seed'])
  refreshStartingPreview()
 }
 control('reuse-seed').onclick = () => {
  if (typeof selectedSeed !== 'number') return
  field('seed').value = String(selectedSeed)
  remember(['seed'])
  refreshStartingPreview()
 }
 for (const name of ['inpaint', 'generation']) control(name).onclick = () => loadDefaults(name)
 control('check').onclick = check
 control('interrupt').onclick = async () => {
  const active = job
  active.interrupting = true
  updateButtons()
  try {
   await request('interrupt', { id: active.id })
   active.cancelled = true
   if (job === active) status.textContent = 'Interrupt requested. Waiting for Forge…'
  } catch (error) {
   if (job === active) status.textContent = error.message
  } finally {
   active.interrupting = false
   updateButtons()
  }
 }

 form.addEventListener('invalid', event => {
  for(let group=event.target.closest('details');group;group=group.parentElement?.closest('details'))group.open=true
  const name = event.target.labels?.[0]?.textContent.trim()
  status.textContent = 'Check ' + (name || 'the generation settings') + '. ' + event.target.validationMessage
 }, true)

 form.onsubmit = async event => {
  event.preventDefault()
  if (control('generate').disabled) return
  const { target, candidate, painting } = editor.read()
  if (!target.data || painting || !target.mask.includes(1)) {
   status.textContent = field('maskMode').value==='unmasked'?'Paint the region you want to protect before generating.':'Finish painting a target mask before generating.'
   return
  }
  const active = job = { id: crypto.randomUUID(), base: target.data }
  editor.busy?.(true)
  clearReview()
  control('view-result').hidden = true
  updateButtons()
  status.textContent = 'Preparing pixels…'
  try {
   const settings = Object.fromEntries(new FormData(form))
   remember(generationFields)
   const historySettings=Object.fromEntries(generationFields.map(name=>[name,field(name).value]))
   const snapshot = { ...target, mask: target.mask.slice(), sketch:target.sketch?.slice(), maskMode:settings.maskMode??'masked', usesSketch: includesSketch(settings.fill) }
   const { previous, region, startingContent } = prepare(snapshot,candidate,settings)
   const { width, height } = region
   showProcessingSize(region,snapshot,Number(settings.processingPercent??100))
   const [image, mask] = await Promise.all([encode(region.image, width, height), encode(region.guide, width, height)])
   active.submitted = true
   updateButtons()
   status.textContent = 'Generating ' + settings.count + ' in Forge at ' + width + ' × ' + height + '…'
   progress.removeAttribute('value')
   control('monitor').hidden = false
   editor.startPreview(active.base)
   active.previewTimer = setTimeout(() => pollPreview(active), 250)
   // Custom controls are local. Forge gets the prepared pixels and an ordinary fill value.
   const { noiseAmount, noiseOpacity, sketchOpacity, ...forgeSettings } = settings
   if (startingContent) forgeSettings.fill = '1'
   const result = await request('generate', { id: active.id, settings:forgeSettings, width, height, image, mask,archiveWidth:snapshot.w,archiveHeight:snapshot.h })
   if (result.cancelled || active.cancelled) {
    status.textContent = 'Generation interrupted.'
    return
   }
   if (startingContent) result.requested = { ...result.requested, startingContent }
   if (includesNoise(settings.fill) && settings.seed === '-1') randomNoiseSeed = undefined
   const frame={width,height,region:region.region,editable:region.editable,content:region.content,composited:region.composited,maskMode:region.maskMode}
   if(result.archive?.id){
    status.textContent='Saving full-resolution results…'
    const {samples}=completedSamples(result,width,height)
    const files=[],warnings=[]
    for(const sample of samples){
     try{
      const decoded=decodeSample(sample.raw,width,height).image
      const output=mergeRegion(snapshot,previous,frame,decoded)
      const body=await png(output.data,output.w,output.h,sample.entry.infotext)
      const response=await fetch('/api/outputs/inpaint/'+result.archive.id+'/'+sample.number,{
       method:'POST',headers:{'Content-Type':'image/png'},body,
      })
      const saved=await response.json()
      if(!response.ok)throw Error(saved.error)
      files.push({number:sample.number,path:saved.path})
     }catch(error){warnings.push('Could not save candidate '+sample.number+': '+error.message)}
    }
    if(files.length){
     try{await saveHistory(result.archive.id,snapshot,historySettings)}
     catch(error){warnings.push('Outputs saved, but resume data could not be saved: '+error.message)}
     editor.archive?.()
    }
    result.archive={files,warnings}
   }
   assertCurrent(editor,snapshot,candidate)
   review(result,snapshot,candidate,previous,frame,Number(settings.count))
  } catch (error) {
   status.textContent = error.message
  } finally {
   job = null
   editor.busy?.(false)
   clearTimeout(active.previewTimer)
   control('monitor').hidden = true
   if (active.submitted) editor.finishPreview(active.base)
   updateButtons()
  }
 }
 return {
  check,
  previewStarting,
  launchStatus:()=>status.textContent,
  stepPreview: direction => stepReview?.(direction),
  chooseCandidate(number) {
   const index = Array.from(picker.options).findIndex(option=>Number(option.value)===number)
   if (index < 0) throw Error('That inpaint candidate is unavailable.')
   picker.selectedIndex = index
   picker.onchange()
  },
  action: name => control(name).click(),
  updateSize, clearReview,
  async prepare() {
   if (!connected) await check()
  },
  snapshot() {
   return {
    settings: Object.fromEntries(generationFields.map(name => [name,field(name).value])),
    choices: Object.fromEntries(generationFields.filter(name => field(name).tagName === 'SELECT').map(name =>
     [name,Array.from(field(name).options, option=>option.value)])),
    connected, generating:Boolean(job), candidates:Array.from(picker.options,option=>option.value),
    selected:picker.value,
   }
  },
  accepts(name,value) {
   const input = field(name)
   if (!input) return false
   if (input.tagName === 'SELECT') return Array.from(input.options).some(option=>!option.disabled&&option.value===value)
   const copy = input.cloneNode()
   copy.disabled = false
   copy.value = value
   return copy.validity.valid && (copy.type !== 'number' || copy.value !== '')
  },
  set(name,value) {
   const input = field(name)
   input.value = value
   input.dispatchEvent(new Event('change', { bubbles:true }))
  },
  restoreHistory(settings,model){
   const missing=[]
   const values={...settings}
   if(!values.checkpoint&&model?.hash){
    const hash=String(model.hash).toLowerCase()
    const options=Array.from(field('checkpoint').options)
    const matching=options.filter(option=>!option.disabled&&option.value.toLowerCase().endsWith('['+hash+']'))
    values.checkpoint=matching.length===1?matching[0].value:(model.name||'Recorded model')+' ['+hash+']'
   }
   for(const [key,value] of Object.entries(values)){
    if(!generationFields.includes(key))continue
    if(forgeChoices.includes(key)&&!this.accepts(key,value)){
     const input=field(key),option=new Option('Unavailable: '+value,value)
     input.append(option)
     input.value=value
     option.disabled=true
     remembered[key]=value
     store.remember({[key]:value})
     missing.push(key)
    }else if(this.accepts(key,value)){
     restore(key,value)
     remember([key])
    }else missing.push(key)
   }
   updateArea();updateSoft();updateStartingContent();updateSize();updateButtons()
   editor.maskModeChanged?.(field('maskMode').value)
   status.textContent=missing.length?'Edit resumed. Review unavailable settings: '+missing.join(', ')+'.':'Edit resumed. Review the mask and settings before generating.'
   return missing
  },
  generate: () => control('generate').click(),
  interrupt: () => control('interrupt').click(),
  defaults: name => control(name).click(),
 }
}
