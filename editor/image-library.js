import { pngRecipe, parseImageRecipe, planLibraryDraft, planRecipe } from './image-recipe.js'

const pageSize=30, searchLimit=200
const outputsId='patchbrush-outputs'
const captionKey='patchbrush-visual-captions-v1'
const workflowNames={txt2img:'Text to image',inpaint:'Inpaint',img2img:'Image to image',hires:'Extras'}

function folderDB(){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open('patchbrush-image-library',2)
  request.onupgradeneeded=()=>{
   const db=request.result
   if(!db.objectStoreNames.contains('roots'))db.createObjectStore('roots',{keyPath:'id'})
   db.createObjectStore('captions',{keyPath:'key'})
  }
  request.onsuccess=()=>resolve(request.result)
  request.onerror=()=>reject(request.error)
 })
}
async function libraryStorage(store,mode,action){
 const db=await folderDB()
 try{
  return await new Promise((resolve,reject)=>{
   const tx=db.transaction(store,mode)
   const request=action(tx.objectStore(store))
   tx.oncomplete=()=>resolve(request?.result)
   tx.onerror=()=>reject(tx.error)
   tx.onabort=()=>reject(tx.error)
  })
 }finally{db.close()}
}
const folders=action=>libraryStorage('roots','readwrite',action)
const saveCaptions=entries=>libraryStorage('captions','readwrite',store=>{
 for(const [key,description] of entries)store.put({key,description})
})
async function listPNGs(handle,prefix,files,paths){
 for await(const entry of handle.values()){
  const path=prefix+entry.name
  if(entry.kind==='directory'){
   paths.add(path+'/')
   await listPNGs(entry,path+'/',files,paths)
  }
  else if(/\.png$/i.test(entry.name)){
   try{files.push({file:await entry.getFile(),path})}catch{ /* A file can move during a scan. */ }
  }
 }
}
const words=value=>value.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)??[]
const queryWords=value=>words(value).filter(word=>!['the','and','with','find','image','images','show','me','of','an','a','my','for','has','some'].includes(word))

export function connectImageLibrary(dialog,editor){
 dialog.innerHTML=`
  <div class="library-header"><h2 id="image-library-title">Image library</h2><form method="dialog"><button>Close</button></form></div>
  <section data-library-browser>
   <div class="library-search">
    <label>Search the image library <input type="search" data-search placeholder="Describe an image or enter a filename"></label>
    <div class="library-search-actions">
     <button type="button" data-search-recipes>Search prompts</button>
     <button type="button" data-visual-setup hidden>Set up visual search</button>
     <button type="button" data-visual-search disabled title="Set up local visual search first">Search visually</button>
    </div>
    <div class="library-visual-progress" data-visual-progress hidden>
     <progress aria-label="Visual search progress"></progress>
     <span data-visual-phase role="status"></span>
    </div>
   </div>
   <div class="library-controls">
    <button type="button" data-add-root>Add folder</button>
    <button type="button" data-scan-root>Connect or rescan folder</button>
    <button type="button" data-remove-root>Remove location</button>
    <input type="file" data-folder-input webkitdirectory multiple hidden>
    <label>Location <select data-root></select></label>
    <label>Subfolder <select data-subfolder></select></label>
    <label>Sort <select data-sort><option value="recent">Newest first</option><option value="oldest">Oldest first</option><option value="name">Folder and name</option></select></label>
   </div>
   <small data-library-status role="status"></small>
   <nav class="library-breadcrumbs" data-breadcrumbs aria-label="Library location"></nav>
   <div data-library-results></div>
   <div class="library-pages"><button type="button" data-first-page>First</button><button type="button" data-prev-page>Previous</button><small data-page></small><button type="button" data-next-page>Next</button><button type="button" data-last-page>Last</button></div>
  </section>
  <section data-library-recipe>
   <div class="library-recipe-actions">
    <button type="button" data-open-file>Open PNG</button><input type="file" data-file-input accept="image/png" hidden>
    <label>Workflow <select data-workflow>${Object.entries(workflowNames).map(([mode,label])=>'<option value="'+mode+'">'+label+'</option>').join('')}</select></label>
    <button type="button" data-open-workflow title="Open the image in the workflow chosen above" disabled>Open image in workflow</button>
    <button type="button" data-open-prompts disabled>Open image + prompts</button>
    <button type="button" data-load-prompts disabled>Load prompts only</button>
    <button type="button" data-load-recipe title="Load compatible settings from the selected PNG recipe into the active Forge workflow tab" disabled>Load recipe into workflow</button>
    <button type="button" data-copy-recipe disabled>Copy image recipe</button>
   </div>
   <div class="library-recipe-actions" aria-label="Image actions">
    <button type="button" data-regenerate disabled>Regenerate</button>
    <button type="button" data-variation disabled>Make variation</button>
    <button type="button" data-resume-edit hidden>Resume edit</button>
    <button type="button" data-inpaint disabled>Open in inpaint</button>
   </div>
   <div class="library-draft" data-draft hidden>
    <strong data-draft-title></strong><small data-draft-notes role="status"></small>
    <pre data-draft-settings></pre>
    <div class="library-recipe-actions"><button type="button" data-apply-draft>Load draft</button><button type="button" data-dismiss-draft>Dismiss</button></div>
   </div>
   <strong data-image-name></strong>
   <small data-recipe-status role="status"></small>
   <div class="library-preview"><img data-library-image alt="Selected image" hidden><textarea data-recipe-text aria-label="Recorded image recipe" readonly hidden></textarea></div>
  </section>`
 const el=name=>dialog.querySelector('[data-'+name+']')
 const roots=new Map(), cached=new WeakMap()
 let initialized, outputScan, records=[], page=0, lastPage=0, thumbURLs=[], previewURL, picked, pickedEdit, text='', recipe, selectionId=0, searches=0, draft, draftRevision=0,visionConfig,visionController,setupTimer,setupObserved=false
 const captions=new Map()
 try{for(const entry of JSON.parse(localStorage.getItem(captionKey)??'[]'))captions.set(...entry)}catch{}
 const captionsReady=(async()=>{
  try{
   const legacy=[...captions]
   for(const {key,description} of await libraryStorage('captions','readonly',store=>store.getAll()))captions.set(key,description)
   if(legacy.length){
    await saveCaptions(legacy.map(([key])=>[key,captions.get(key)]))
    localStorage.removeItem(captionKey)
   }
  }catch{ /* Captions remain available in memory if browser storage is unavailable. */ }
 })()
 const workflow=el('workflow'), directories=el('root'), subfolders=el('subfolder')
 const promptFields=['prompt','negative']
 const hasRecordedPrompts=()=>promptFields.some(field=>typeof recipe?.settings[field]==='string')
 const enabled=()=>{
  el('open-workflow').disabled=!picked
  el('load-prompts').disabled=!hasRecordedPrompts()
  el('open-prompts').disabled=!picked||!hasRecordedPrompts()
  el('load-recipe').disabled=el('regenerate').disabled=!recipe
  el('variation').disabled=!recipe||(!picked&&recipe.workflow!=='txt2img')
  el('inpaint').disabled=!picked
  el('resume-edit').hidden=!pickedEdit
  el('copy-recipe').disabled=!text
 }
 function hideDraft(){
  draftRevision++
  draft=null
  el('draft').hidden=true
 }
 const settingNames={prompt:'Positive prompt',negative:'Negative prompt',seed:'Seed',steps:'Steps',width:'Width',height:'Height',
  checkpoint:'Checkpoint',sampler:'Sampler',scheduler:'Scheduler',hiresEnabled:'Hires fix',hiresUpscaler:'Hires upscaler',
  count:'Batch count',batchSize:'Batch size',cfg:'CFG scale',distilledCfg:'Distilled CFG',denoise:'Denoising strength'}
 const keyLabel=field=>settingNames[field]??field.replace(/([a-z])([A-Z])/g,'$1 $2')
 async function previewDraft(action){
  if(!recipe)return
  const id=selectionId,revision=++draftRevision,source=recipe
  draft=null
  el('draft').hidden=false
  el('draft-title').textContent=action==='regenerate'?'Regenerate draft':'Variation draft'
  el('draft-settings').textContent=''
  el('draft-notes').textContent='Checking recorded settings…'
  el('apply-draft').disabled=true
  try{
   const mode=source.workflow==='txt2img'?'txt2img':'img2img'
   const controller=editor.controller(mode)
   await controller.prepare()
   if(id!==selectionId||revision!==draftRevision)return
   const plan=planLibraryDraft(source,controller,action)
   draft={...plan,controller,id,revision}
   const notes=[workflowNames[mode]+'.']
   if(action==='variation')notes.push(mode==='img2img'?'Uses this image as a new source and picks a random seed.':'Keeps the recovered text recipe and picks a random seed.')
   if(plan.blocked){
    if(mode==='img2img')notes.push('Regeneration needs the original input and, for an inpaint, its original mask. Use Make variation to branch from this result.')
    else notes.push('Regeneration requires a recorded seed and a match for any recorded checkpoint and hires upscaler. Separate hires checkpoints are not restored yet.')
   }
   if(plan.warnings.length)notes.push('Missing or unavailable: '+plan.warnings.map(keyLabel).join(', ')+'. Review the current settings for these fields.')
   notes.push('No generation starts when loading this draft.')
   el('draft-notes').textContent=notes.join(' ')
   const current=controller.snapshot().settings
   const display=(key,value)=>key==='seed'&&value==='-1'?'Random':value||'(empty)'
   el('draft-settings').textContent=plan.apply.map(([key,value])=>{
    const after=display(key,value)
    if(current[key]===value)return keyLabel(key)+': '+after
    const before=display(key,current[key])
    return keyLabel(key)+': '+before+' → '+after
   }).join('\n')
   el('apply-draft').disabled=plan.blocked||!plan.apply.length
   el('draft').scrollIntoView({block:'nearest'})
  }catch(error){
   if(revision===draftRevision)el('draft-notes').textContent=error.message
  }
 }
 const captionIndex=record=>JSON.stringify([visionConfig?.model,record.root,record.path,record.file.size,record.file.lastModified])
 const announce=message=>{el('library-status').textContent=message}
 function urlsOff(){for(const url of thumbURLs)URL.revokeObjectURL(url);thumbURLs=[]}
 function releasePreview(){
  if(previewURL)URL.revokeObjectURL(previewURL)
  previewURL=undefined
  el('library-image').removeAttribute('src')
  el('library-image').hidden=true
 }
 function showPreview(file){
  previewURL=URL.createObjectURL(file)
  el('library-image').src=previewURL
  el('library-image').hidden=false
 }
 function resetSelected(){
  selectionId++
  hideDraft()
  releasePreview()
  el('recipe-text').hidden=true
  el('image-name').textContent=''
  el('recipe-status').textContent=''
  el('open-file').focus()
  picked=null;pickedEdit=null;text='';recipe=null;enabled()
 }
 function matchRoot(record){
  return (!directories.value||record.root===directories.value)&&(!subfolders.value||record.path.startsWith(subfolders.value))
 }
 function folderOptions(){
  const value=directories.value
  const options=[new Option('All locations',''),...Array.from(roots.values(),root=>new Option(root.name+(root.granted===false?' (needs access)':''),root.id))]
  directories.replaceChildren(...options)
  if(roots.has(value))directories.value=value
  const paths=roots.get(directories.value)?.paths??new Set()
  const previous=subfolders.value
  subfolders.replaceChildren(new Option('Root folder',''),...Array.from(paths).sort().map(path=>new Option(path,path)))
  if(paths.has(previous))subfolders.value=previous
  subfolders.disabled=!directories.value||!paths.size
  el('scan-root').disabled=directories.value!==outputsId&&!roots.get(directories.value)?.handle
  el('remove-root').disabled=directories.value===outputsId||!roots.has(directories.value)
 }
 function browse(rootId,path=''){
  searches++
  el('search').value=''
  directories.value=rootId
  subfolders.value=''
  folderOptions()
  subfolders.value=path
  page=0
  render()
 }
 function breadcrumbs(root,path){
  const levels=[{name:'All locations',root:'',path:''}]
  if(root){
   levels.push({name:root.name,root:root.id,path:''})
   let parent=''
   for(const name of path.split('/').filter(Boolean)){
    parent+=name+'/'
    levels.push({name,root:root.id,path:parent})
   }
  }
  el('breadcrumbs').replaceChildren(...levels.map((level,index)=>{
   if(index===levels.length-1){
    const current=document.createElement('span')
    current.textContent=level.name
    current.setAttribute('aria-current','location')
    return current
   }
   const button=document.createElement('button')
   button.type='button';button.textContent=level.name
   button.onclick=()=>browse(level.root,level.path)
   return button
  }))
 }
 function thumbnail(file){
  const image=document.createElement('img')
  const url=file.url??URL.createObjectURL(file)
  if(!file.url)thumbURLs.push(url)
  image.src=url;image.alt='';image.loading='lazy'
  return image
 }
 function folderCards(root,path,scoped,sort){
  const cards=new Map()
  if(root){
   for(const entry of root.paths??[]){
    if(entry!==path&&entry.startsWith(path)&&!entry.slice(path.length,-1).includes('/')){
     cards.set(entry,{name:entry.slice(path.length,-1),root:root.id,path:entry,previews:[]})
    }
   }
  }else{
   for(const location of roots.values()){
    cards.set(location.id,{name:location.name,root:location.id,path:'',previews:[],needsAccess:location.granted===false})
   }
  }
  for(const record of scoped){
   const relative=record.path.slice(path.length)
   const slash=relative.indexOf('/')
   const key=root?(slash<0?'':path+relative.slice(0,slash+1)):record.root
   const folder=cards.get(key)
   if(!folder)continue
   folder.latest=Math.max(folder.latest??0,record.file.lastModified)
   if(folder.previews.length<3)folder.previews.push(record.file)
  }
  return Array.from(cards.values()).sort((a,b)=>{
   if(sort!=='name'){
    if(a.latest===undefined&&b.latest!==undefined)return 1
    if(b.latest===undefined&&a.latest!==undefined)return -1
    if(a.latest!==b.latest)return sort==='oldest'?a.latest-b.latest:b.latest-a.latest
   }
   return a.name.localeCompare(b.name)
  })
 }
 function render(){
  urlsOff()
  const root=roots.get(directories.value),path=root?subfolders.value:''
  breadcrumbs(root,path)
  const terms=queryWords(el('search').value)
  const scoped=records.filter(matchRoot)
  const sort=el('sort').value
  const direction=sort==='oldest'?1:-1
  scoped.sort((a,b)=>(sort==='name'?0:direction*(a.file.lastModified-b.file.lastModified))||a.label.localeCompare(b.label))
  const cards=terms.length?[]:folderCards(root,path,scoped,sort)
  const images=terms.length?scoped.filter(record=>terms.every(term=>((captions.get(captionIndex(record))??'')+' '+(cached.get(record.file)?.search??'')+' '+record.label.toLowerCase()).includes(term))):
   root?scoped.filter(record=>!record.path.slice(path.length).includes('/')):[]
  const items=[...cards,...images]
  const pages=Math.max(1,Math.ceil(items.length/pageSize))
  lastPage=pages-1
  page=Math.min(page,lastPage)
  el('first-page').disabled=el('prev-page').disabled=page===0
  el('last-page').disabled=el('next-page').disabled=page===lastPage
  el('page').textContent=(cards.length?cards.length+' '+(cards.length===1?'folder':'folders')+' · ':'')+images.length+' PNGs · Page '+(page+1)+' of '+pages
  const buttons=items.slice(page*pageSize,(page+1)*pageSize).map(item=>{
   const button=document.createElement('button'),label=document.createElement('small')
   button.type='button'
   if(item.previews){
    button.className='library-folder-card'
    button.setAttribute('aria-label','Open folder '+item.name)
    button.title=item.name
    const icon=document.createElement('span')
    icon.className='library-folder-icon'
    icon.append(...item.previews.map(thumbnail))
    label.textContent=item.name+(item.needsAccess?' (needs access)':'')
    button.append(icon,label)
    button.onclick=()=>browse(item.root,item.path)
   }else{
    button.title=item.label
    label.textContent=terms.length?item.label:item.file.name
    button.append(thumbnail(item.file),label)
    button.onclick=async()=>{
     try{await inspect(item.file.url?await item.file.load():item.file,'',item.file.editId)}catch(error){announce(error.message)}
    }
   }
   return button
  })
  if(!buttons.length){
   const empty=document.createElement('small')
   empty.textContent=terms.length?'No matching PNGs.':root?.granted===false?'Connect this folder to view its contents.':root?'No subfolders or PNGs here.':'Add a folder to start browsing.'
   buttons.push(empty)
  }
  el('library-results').replaceChildren(...buttons)
 }
 async function scan(root){
  announce('Scanning '+root.name+'…')
  const files=[],paths=new Set()
  await listPNGs(root.handle,'',files,paths)
  if(roots.get(root.id)!==root)return
  root.granted=true
  root.paths=paths
  records=records.filter(record=>record.root!==root.id).concat(files.map(record=>({...record,root:root.id,label:root.name+'/'+record.path})))
  folderOptions();render()
  announce(files.length+' PNGs found in '+root.name+' and its subfolders.')
 }
 async function loadOutputs(){
  const response=await fetch('/api/outputs')
  if(!response.ok)throw Error('The outputs folder could not be read.')
  const {files}=await response.json()
  const root={id:outputsId,name:'Outputs',paths:new Set()}
  roots.set(outputsId,root)
  const prior=new Map(records.filter(record=>record.root===outputsId).map(record=>[record.path,record.file]))
  records=records.filter(record=>record.root!==outputsId)
  for(const entry of files){
   const segments=entry.path.split('/')
   for(let depth=1;depth<segments.length;depth++)root.paths.add(segments.slice(0,depth).join('/')+'/')
   const url='/api/outputs/'+entry.path
   const read=async(range)=>{
    const result=await fetch(url,range?{headers:{Range:range}}:undefined)
    if(!result.ok)throw Error('This output is unavailable.')
    return result
   }
   const file=prior.get(entry.path)??{...entry,url,
    slice(start,end){return {arrayBuffer:async()=>start>=entry.size||end<=start?new ArrayBuffer(0):(await read('bytes='+start+'-'+(Math.min(end,entry.size)-1))).arrayBuffer()}},
    load:async()=>new File([await (await read()).blob()],entry.name,{type:'image/png',lastModified:entry.lastModified}),
   }
   file.editId=entry.editId
   records.push({file,path:entry.path,root:outputsId,label:'Outputs/'+entry.path})
  }
  folderOptions();render()
 }
 async function initialize(){
  await captionsReady
  try{
   for(const root of await folders(store=>store.getAll())){
    roots.set(root.id,root)
    try{
     root.granted=await root.handle.queryPermission({mode:'read'})==='granted'
     if(root.granted)await scan(root)
    }catch{root.granted=false}
   }
  }catch{ /* The folder input remains usable without persistent handles. */ }
  folderOptions();render()
 }
 async function inspect(file,suppliedText='',editId){
  resetSelected()
  const id=selectionId
  picked=file
  pickedEdit=editId
  el('image-name').textContent=file?.name??'Current image'
  if(file)showPreview(file)
  el('recipe-status').textContent='Reading recipe…'
  try{
   const recorded=suppliedText||(file?await pngRecipe(file):'')
   if(id!==selectionId)return
   text=recorded
   recipe=parseImageRecipe(text)
   el('recipe-text').value=text
   el('recipe-text').hidden=!text
   el('recipe-status').textContent=!text?'No Forge recipe is recorded in this image.':
    recipe?'Recorded seed: '+(recipe.seed??'Unknown')+'. Loading changes settings only.':'Recipe text can be copied. Its format is unsupported for loading.'
  }catch(error){
   if(id===selectionId)el('recipe-status').textContent=error.message
  }
  if(id===selectionId){
   if(pickedEdit)el('recipe-status').textContent+=' Original base, mask and settings are available.'
   enabled()
  }
 }
 function show(library){
  el('library-browser').hidden=!library
  dialog.querySelector('h2').textContent=library?'Image library':'Image recipe'
  if(!dialog.open)dialog.showModal()
  if(picked&&!previewURL)showPreview(picked)
  if(library)initialized??=initialize()
  if(library){
   refreshOutputs()
   refreshVisionStatus()
  }
 }
 function displayVision(config){
  const wasReady=Boolean(visionConfig?.model)
  visionConfig=config
  const setup=config.setup,button=el('visual-setup')
  button.hidden=Boolean(config.model)||!setup?.supported
  button.disabled=Boolean(setup?.installing)
  button.textContent=setup?.error?'Retry visual search setup':'Set up visual search'
  el('visual-search').disabled=!config.model
  if(config.model)el('visual-search').title='Search the selected folder and its subfolders using local image descriptions.'
  if(setup?.installing){
   setupObserved=true
   const progress=setup.progress
   const percent=progress?.total?' · '+Math.round(100*progress.current/progress.total)+'%':''
   announce((progress?.message??'Preparing visual search')+percent+'…')
   clearTimeout(setupTimer)
   if(dialog.open)setupTimer=setTimeout(refreshVisionStatus,700)
  }else if(setupObserved&&config.model){
   announce('Visual search is ready. Choose a folder and enter a description.')
   setupObserved=false
  }else if(setup?.error)announce(setup.error)
  if(wasReady!==Boolean(config.model))render()
 }
 async function refreshVisionStatus(){
  try{
   const response=await fetch('/api/vision/status')
   if(response.ok)displayVision(await response.json())
  }catch{}
 }
 el('visual-setup').onclick=async()=>{
  if(!window.confirm('Set up local visual search? Patchbrush will download about 3.5 GB to its runtime folder. Allow at least 9 GB of free disk space during setup.'))return
  el('visual-setup').disabled=true
  try{
   const response=await fetch('/api/vision/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
   const config=await response.json()
   if(!response.ok)throw Error(config.error)
   displayVision(config)
  }catch(error){el('visual-setup').disabled=false;announce(error.message)}
 }
 async function jpegPreview(record){
  const blob=record.file.url?await record.file.load():record.file
  const bitmap=await createImageBitmap(blob)
  try{
   const scale=Math.min(1,384/Math.max(bitmap.width,bitmap.height))
   const canvas=document.createElement('canvas')
   canvas.width=Math.max(1,Math.round(bitmap.width*scale))
   canvas.height=Math.max(1,Math.round(bitmap.height*scale))
   const context=canvas.getContext('2d',{alpha:false})
   context.fillStyle='#ffffff'
   context.fillRect(0,0,canvas.width,canvas.height)
   context.drawImage(bitmap,0,0,canvas.width,canvas.height)
   return canvas.toDataURL('image/jpeg',.7).split(',')[1]
  }finally{bitmap.close()}
 }
 async function searchVisual(query){
  show(true)
  await Promise.all([initialized,outputScan,captionsReady])
  if(visionController)return
  if(!visionConfig?.model){
   const response=await fetch('/api/vision/status').catch(()=>null)
   visionConfig=response?.ok?await response.json():null
   if(!visionConfig?.model){announce('Configure a local vision model to use visual search.');return}
  }
  const location=directories.value
  if(!location){announce('Choose one location or subfolder for visual search.');return}
  if(typeof query==='string')el('search').value=query
  if(!queryWords(el('search').value).length){announce('Enter a description to search for.');return}
  const scoped=records.filter(matchRoot)
  const candidates=scoped.filter(record=>!captions.has(captionIndex(record))).sort((a,b)=>b.file.lastModified-a.file.lastModified)
  if(!candidates.length){page=0;render();announce('Showing matches from cached local descriptions.');return}
  const controller=new AbortController()
  visionController=controller
  el('visual-search').disabled=false
  el('visual-search').textContent='Cancel visual search'
  el('visual-progress').hidden=false
  const progress=el('visual-progress').querySelector('progress')
  progress.max=scoped.length
  let checked=scoped.length-candidates.length,missing=0,unreadable=0,stored=true
  progress.value=checked
  const limit=visionConfig.limit||8
  page=0;render();announce('')
  try{
   for(let offset=0;offset<candidates.length;offset+=limit){
    const batch=candidates.slice(offset,offset+limit),previews=[],keys=[]
    el('visual-phase').textContent=`Visual search · ${checked} of ${scoped.length} PNGs checked. Waits for Forge if busy.`
    for(const record of batch){
     controller.signal.throwIfAborted()
     try{
      previews.push(await jpegPreview(record))
      keys.push(captionIndex(record))
     }catch{unreadable++}
    }
    controller.signal.throwIfAborted()
    if(previews.length){
     const response=await fetch('/api/vision/describe',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({images:previews}),signal:controller.signal})
     const result=await response.json()
     if(!response.ok)throw Error(result.error)
     if(!Array.isArray(result.descriptions)||result.descriptions.length!==keys.length)throw Error('The local model returned incomplete descriptions.')
     const entries=keys.map((key,index)=>[key,String(result.descriptions[index]??'').trim().toLowerCase()])
     for(const [key,description] of entries){
      if(!description)missing++
      captions.set(key,description)
     }
     try{await saveCaptions(entries)}catch{stored=false}
    }
    checked+=batch.length
    progress.value=checked
    render()
   }
   announce(`Visual search complete. Checked ${checked} PNGs including cached descriptions.`+
    (unreadable?` ${unreadable} could not be read.`:'')+(missing?` ${missing} had no description.`:'')+
    (stored?'':' New descriptions are available for this session only.'))
  }catch(error){if(dialog.open)announce(controller.signal.aborted?`Visual search cancelled after ${checked} of ${scoped.length} PNGs. Search again to continue.`:error.message)}
  finally{
   visionController=null
   el('visual-progress').hidden=true
   el('visual-phase').textContent=''
   el('visual-search').textContent='Search visually'
  }
 }
 function refreshOutputs(){
  if(!dialog.open||el('library-browser').hidden)return
  return outputScan??=loadOutputs().catch(error=>announce(error.message)).finally(()=>{outputScan=null})
 }
 async function search(description){
  show(true)
  await Promise.all([initialized,outputScan])
  const id=++searches
  if(typeof description==='string'){
   directories.value=''
   subfolders.value=''
   el('search').value=description
   folderOptions()
  }
  if(!queryWords(el('search').value).length){render();return}
  const pending=records.filter(record=>matchRoot(record)&&!cached.has(record.file))
  const batch=pending.slice(0,searchLimit)
  announce('Reading '+batch.length+' PNG recipes locally…')
  for(const record of batch){
   if(id!==searches||!dialog.open)return
   try{
    const recipe=parseImageRecipe(await pngRecipe(record.file))
    cached.set(record.file,{search:[recipe?.settings.prompt,recipe?.model].filter(Boolean).join(' ').toLowerCase()})
   }catch{cached.set(record.file,{search:''})}
  }
  page=0;render()
  announce(pending.length>batch.length?'Searched '+batch.length+' more recipes. Click Search prompts to continue through '+(pending.length-batch.length)+' remaining PNGs.':'Search used filenames and recorded prompts.')
 }
 el('add-root').onclick=async()=>{
  if(!window.showDirectoryPicker){el('folder-input').click();return}
  try{
   const handle=await window.showDirectoryPicker({mode:'read'})
   let existing
   for(const root of roots.values())if(root.handle&&await root.handle.isSameEntry(handle)){existing=root;break}
   const root=existing??{id:crypto.randomUUID(),name:handle.name,handle}
   roots.set(root.id,root)
   try{await folders(store=>store.put({id:root.id,name:root.name,handle:root.handle}))}catch{ /* This location is still available for the current session. */ }
   await scan(root)
   directories.value=root.id;folderOptions();page=0;render()
  }catch(error){if(error.name!=='AbortError')announce(error.message)}
 }
 el('folder-input').onchange=event=>{
  const files=Array.from(event.target.files)
  if(!files.length)return
  const id=crypto.randomUUID(),name=files[0].webkitRelativePath.split('/')[0]
  const paths=new Set()
  for(const file of files){
   const parts=file.webkitRelativePath.split('/').slice(1,-1)
   let path=''
   for(const part of parts){path+=part+'/';paths.add(path)}
  }
  roots.set(id,{id,name,paths})
  records.push(...files.filter(file=>/\.png$/i.test(file.name)).map(file=>({file,root:id,label:file.webkitRelativePath,path:file.webkitRelativePath.slice(name.length+1)})))
  folderOptions();directories.value=id;folderOptions();page=0;render()
  announce('Location loaded for this browser session.')
  event.target.value=''
 }
 el('scan-root').onclick=async()=>{
  if(directories.value===outputsId){try{await loadOutputs()}catch(error){announce(error.message)};return}
  const root=roots.get(directories.value)
  if(!root?.handle)return
  try{
   if(await root.handle.requestPermission({mode:'read'})!=='granted'){announce('Folder access was not granted.');return}
   await scan(root)
  }catch(error){announce(error.message)}
 }
 el('remove-root').onclick=async()=>{
  const id=directories.value
  const root=roots.get(id)
  if(!root)return
  if(root.handle){try{await folders(store=>store.delete(id))}catch(error){announce(error.message);return}}
  roots.delete(id)
  records=records.filter(record=>record.root!==id)
  folderOptions();page=0;render()
  announce('Location removed from Patchbrush.')
 }
 directories.onchange=()=>{visionController?.abort();searches++;subfolders.value='';folderOptions();page=0;render()}
 for(const name of ['search','sort','subfolder'])el(name).oninput=()=>{if(name==='subfolder')visionController?.abort();searches++;page=0;render()}
 el('search').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();search()}}
 el('search-recipes').onclick=()=>search()
 el('visual-search').onclick=()=>visionController?visionController.abort():searchVisual()
 el('first-page').onclick=()=>{page=0;render()}
 el('prev-page').onclick=()=>{page--;render()}
 el('next-page').onclick=()=>{page++;render()}
 el('last-page').onclick=()=>{page=lastPage;render()}
 el('open-file').onclick=()=>el('file-input').click()
 el('file-input').onchange=event=>{const file=event.target.files[0];event.target.value='';if(file)inspect(file)}
 el('copy-recipe').onclick=async()=>{
  try{await navigator.clipboard.writeText(text);el('recipe-status').textContent='Image recipe copied.'}
  catch{el('recipe-text').focus();el('recipe-text').select();el('recipe-status').textContent='Press Ctrl+C to copy the selected recipe.'}
 }
 el('regenerate').onclick=()=>previewDraft('regenerate')
 el('variation').onclick=()=>previewDraft('variation')
 el('dismiss-draft').onclick=hideDraft
 el('resume-edit').onclick=async()=>{
  if(!pickedEdit||!picked)return
  const key=selectionId
  el('resume-edit').disabled=true
  try{
   if(await editor.resume(pickedEdit,picked,()=>key===selectionId))dialog.close()
  }catch(error){if(key===selectionId)el('recipe-status').textContent=error.message}
  finally{el('resume-edit').disabled=false}
 }
 el('inpaint').onclick=async()=>{
  if(!picked)return
  try{if(await editor.open(picked,'inpaint'))dialog.close()}
  catch(error){el('recipe-status').textContent=error.message}
 }
 el('apply-draft').onclick=async()=>{
  const current=draft,file=picked
  if(!current||current.blocked||current.id!==selectionId||el('apply-draft').disabled)return
  el('apply-draft').disabled=true
  try{
   if(file&&!await editor.open(file,current.mode))throw Error('The workflow is busy. Try again when its job finishes.')
   if(current.revision!==draftRevision||current.id!==selectionId)return
   if(!file)editor.activate(current.mode)
   for(const [key,value] of current.apply)current.controller.set(key,value)
   dialog.close()
  }catch(error){
   if(current.revision===draftRevision){el('draft-notes').textContent=error.message;el('apply-draft').disabled=false}
  }
 }
 el('open-workflow').onclick=async()=>{
  try{
   if(picked&&await editor.open(picked,workflow.value))dialog.close()
   else el('recipe-status').textContent='Image was not opened. Finish any active edit or job and try again.'
  }catch(error){el('recipe-status').textContent=error.message}
 }
 async function loadPrompts(openImage){
  const id=selectionId,mode=workflow.value,file=picked,settings=recipe?.settings
  if(!settings||openImage&&!file)return
  try{
   const controller=editor.controller(mode)
   const prompts=promptFields.filter(field=>typeof settings[field]==='string'&&controller.accepts(field,settings[field]))
   if(!prompts.length)throw Error('No compatible prompts were recorded in this PNG.')
   if(openImage&&!await editor.open(file,mode))throw Error('Image was not opened. Finish any active edit or job and try again.')
   if(id!==selectionId)return
   for(const field of prompts)controller.set(field,settings[field])
   el('recipe-status').textContent='Loaded '+prompts.map(field=>field==='prompt'?'positive prompt':'negative prompt').join(' and ')+'.'
   if(openImage)dialog.close()
  }catch(error){if(id===selectionId)el('recipe-status').textContent=error.message}
 }
 el('open-prompts').onclick=()=>loadPrompts(true)
 el('load-prompts').onclick=()=>loadPrompts(false)
 el('load-recipe').onclick=async()=>{
  const id=selectionId,mode=editor.activeRecipeWorkflow()
  if(!mode){el('recipe-status').textContent='Open a Forge workflow tab to load this recipe.';return}
  try{
   const controller=editor.controller(mode)
   await controller.prepare()
   if(id!==selectionId||!recipe)return
   const {apply,skipped}=planRecipe(recipe,controller,mode)
   for(const [key,value] of apply)controller.set(key,value)
   el('recipe-status').textContent='Loaded '+apply.length+' recorded settings into '+workflowNames[mode]+'. '+(skipped.length?'Skipped: '+skipped.join(', ')+'. ':'')+'No generation started.'
  }catch(error){el('recipe-status').textContent=error.message}
 }
 dialog.addEventListener('close',()=>{if(!dialog.open){visionController?.abort();clearTimeout(setupTimer);urlsOff();releasePreview();hideDraft()}})
 return {open(){show(true);render()},refreshOutputs,recipe(file,text,mode){workflow.value=mode;show(false);return inspect(file,text)},search,
  searchVisual,selection:()=>picked??(recipe?text:null),
  selectionSummary:()=>picked||recipe?{hasImage:Boolean(picked),hasRecipe:Boolean(recipe),canResume:Boolean(pickedEdit),workflow:recipe?.workflow}:null,
  action(name){show(false);return el(name).onclick()}}
}
