const liveLabels={
 sd_model_checkpoint:'Active checkpoint',forge_preset:'Forge preset',forge_checkpoint_xl:'SDXL checkpoint',
 forge_unet_storage_dtype_xl:'SDXL diffusion storage dtype',forge_additional_modules_xl:'SDXL additional modules',
 sd_vae:'SD VAE',sd_vae_encode_method:'VAE for encoding',sd_vae_decode_method:'VAE for decoding',
 CLIP_stop_at_last_layers:'Clip skip',randn_source:'Random number generator',
 live_previews_enable:'Live previews',show_progress_type:'Preview method',live_preview_refresh_period:'Preview refresh interval (ms)',
}
async function request(path,body){
 const response=await fetch('/api/local-config'+path,body?{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
 }:undefined)
 const data=await response.json()
 if(!response.ok)throw Error(data.error||'Settings request failed.')
 return data
}
export function connectLocalConfig(panel,accountChanged){
 panel.innerHTML=`
 <div class="local-config-toolbar"><button type="submit" form="patchbrush-local-form" disabled>Save settings</button><small data-config-status role="status">Loading settings…</small></div>
 <fieldset><legend>Patchbrush server</legend>
  <button type="button" data-stop-server>Stop Patchbrush</button>
  <small data-server-status role="status"></small>
 </fieldset>
 <fieldset><legend>ChatGPT plan</legend>
  <label>Account <select data-plan-account><option value="">Add a ChatGPT account</option></select></label>
  <div class="row"><button type="button" data-plan-connect>Continue with ChatGPT</button><button type="button" data-plan-disconnect disabled>Sign out</button></div>
  <small data-plan-status role="status"></small>
  <a data-plan-link target="_blank" rel="noopener noreferrer" hidden>Open ChatGPT sign-in</a>
  <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener noreferrer">Manage ChatGPT usage</a>
  <p>Use your plan for chat. Sunburst and microphone transcription use their API credentials.</p>
 </fieldset>
 <form id="patchbrush-local-form" data-local-form autocomplete="off">
  <fieldset><legend>OpenAI credentials</legend>
   <p>Saved keys are stored in the local Patchbrush.local.json file. Leave a key blank to keep its current value.</p>
   <label>Chat API key <input name="chatKey" type="password" autocomplete="new-password" maxlength="512"></label>
   <small data-chat-key></small><label><input type="checkbox" name="clearChat"> Clear saved chat key</label>
   <label>Sunburst API key <input name="imageKey" type="password" autocomplete="new-password" maxlength="512"></label>
   <small data-image-key></small><label><input type="checkbox" name="clearImage"> Clear saved Sunburst key</label>
   <p>Sunburst can fall back to the chat key. Keys set through the launcher environment also work.</p>
  </fieldset>
  <fieldset><legend>Forge connection and limits</legend>
   <p>Use Forge’s own Settings tab for most global options. Patchbrush inherits them unless a workflow control or a job override below supplies a value.</p>
   <label>Forge host <input name="forgeHost" type="text" placeholder="127.0.0.1" required></label>
   <small>Use a loopback address such as 127.0.0.1, localhost, or ::1.</small>
   <label>Forge API port <input name="forgePort" type="number" min="1" max="65535" required></label>
   <label>Maximum batch count <input name="batchCount" type="number" min="1" required></label>
   <label>Maximum batch size <input name="batchSize" type="number" min="1" required></label>
  </fieldset>
  <fieldset><legend>SDXL job overrides</legend>
   <p>Leave fields at Forge default to inherit Forge settings. Overrides apply to Patchbrush generation requests.</p>
   <div data-sdxl></div>
  </fieldset>
 </form>
 <fieldset><legend>Current Forge settings</legend>
  <p>These values are read from Forge. To change them globally, open Settings in the Forge UI.</p>
  <button type="button" data-refresh-forge>Refresh Forge values</button>
  <small data-forge-status role="status"></small>
  <dl data-forge-values></dl>
 </fieldset>`
 const get=selector=>panel.querySelector(selector)
 const form=get('[data-local-form]'),save=get('[type=submit]'),status=get('[data-config-status]')
 const field=name=>form.elements.namedItem(name)
 const stopServer=get('[data-stop-server]'),serverStatus=get('[data-server-status]')
 stopServer.onclick=async()=>{
  if(!window.confirm('Stop the local Patchbrush server? Save any work you want to keep before closing or refreshing this tab.'))return
  stopServer.disabled=true
  try{
   const response=await fetch('/api/shutdown',{method:'POST'})
   if(response.status===404)throw Error('This server predates the Stop button. Close the original launcher window to stop it.')
   const result=await response.json()
   if(!response.ok||!result.stopping)throw Error(result.error||'Patchbrush could not stop.')
   serverStatus.textContent='Patchbrush is shutting down. Open Launch Patchbrush.cmd to start it again.'
  }catch(error){serverStatus.textContent=error.message;stopServer.disabled=false}
 }
 let config
 const accountPicker=get('[data-plan-account]'),planMessage=get('[data-plan-status]')
 const connect=get('[data-plan-connect]'),disconnect=get('[data-plan-disconnect]')
 async function planRequest(path='',body){
  const response=await fetch('/api/chatgpt-plan'+path,body?{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
  }:undefined)
  const data=await response.json()
  if(response.status===404)throw Error('The running Patchbrush server needs an update. Close its launcher window and open Launch Patchbrush.cmd again.')
  if(!response.ok)throw Error(data.error||'ChatGPT connection failed.')
  return data
 }
 async function refreshPlan(){
  const {accounts,active,connected}=await planRequest()
  accountPicker.replaceChildren(new Option('Add a ChatGPT account',''),...accounts.map(account=>
   new Option(account.email+' · '+account.client.slice(-6),account.client)))
  accountPicker.value=active||''
  disconnect.disabled=!connected
  planMessage.textContent=connected?'Connected. Chat uses your ChatGPT plan.':'Connect to use your ChatGPT plan for chat.'
 }
 function refreshPlanStatus(){
  refreshPlan().catch(error=>{planMessage.textContent=error.message})
 }
 window.addEventListener('focus',refreshPlanStatus)
 connect.onclick=async()=>{
  const link=get('[data-plan-link]')
  link.hidden=true
  connect.disabled=true
  try{
   const {url}=await planRequest('/connect',{client:accountPicker.value})
   link.href=url
   link.hidden=false
   link.click()
   planMessage.textContent='Finish signing in, then return to Patchbrush. If the tab did not open, use the sign-in link.'
  }catch(error){planMessage.textContent=error.message}
  finally{connect.disabled=false}
 }
 disconnect.onclick=async()=>{
  connect.disabled=disconnect.disabled=true
  try{
   const {warning}=await planRequest('/disconnect',{})
   await refreshPlan()
   await accountChanged()
   if(warning)planMessage.textContent=warning
  }catch(error){planMessage.textContent=error.message;disconnect.disabled=false}
  finally{connect.disabled=false}
 }
 function render(saved){
  config=saved
  field('forgeHost').value=saved.forgeHost??'127.0.0.1'
  for(const name of ['forgePort','batchCount','batchSize'])field(name).value=saved[name]
  for(const [name,clear,label] of [['chatKey','clearChat','chat'],['imageKey','clearImage','image']]){
   field(name).value=''
   field(clear).checked=false
   field(clear).disabled=!saved[name+'Saved']
   get('[data-'+label+'-key]').textContent=saved[name+'Saved']?'Local key saved':saved[label+'Configured']?'Available from fallback':'No key configured'
  }
  const controls=Object.entries(saved.sdxlFields).map(([name,spec])=>{
   const label=document.createElement('label')
   label.textContent=spec.label
   const input=document.createElement(spec.step?'input':'select')
   input.name=name
   if(spec.step){
    Object.assign(input,{type:'number',min:spec.min,max:spec.max,step:spec.step,placeholder:'Forge default'})
   }else input.append(new Option('Forge default',''),new Option('On','true'),new Option('Off','false'))
   input.value=saved.sdxl[name]??''
   label.append(input)
   return label
  })
  get('[data-sdxl]').replaceChildren(...controls)
  save.disabled=false
 }
 async function refreshForge(){
  const button=get('[data-refresh-forge]'),message=get('[data-forge-status]'),list=get('[data-forge-values]')
  button.disabled=true
  list.replaceChildren()
  message.textContent='Reading Forge settings…'
  try{
   const {current}=await request('/forge')
   for(const [key,value] of Object.entries(current)){
    const term=document.createElement('dt'),description=document.createElement('dd')
    term.textContent=liveLabels[key]||config?.sdxlFields[key]?.label||key
    description.textContent=Array.isArray(value)?value.join(', ')||'None':String(value??'None')
    list.append(term,description)
   }
   message.textContent='Connected to '+(config.activeOrigin||'http://127.0.0.1:'+config.activePort)
  }catch(error){message.textContent=error.message}
  finally{button.disabled=false}
 }
 get('[data-refresh-forge]').onclick=refreshForge
 form.onsubmit=async event=>{
  event.preventDefault()
  const update={forgeHost:field('forgeHost').value.trim().toLowerCase(),sdxl:{}}
  for(const name of ['forgePort','batchCount','batchSize'])update[name]=field(name).valueAsNumber
  for(const [name,spec] of Object.entries(config.sdxlFields)){
   const input=field(name)
   if(input.value!=='')update.sdxl[name]=spec.step?input.valueAsNumber:input.value==='true'
  }
  for(const [name,clear] of [['chatKey','clearChat'],['imageKey','clearImage']]){
   if(field(name).value.trim())update[name]=field(name).value.trim()
   else if(field(clear).checked)update[name]=null
  }
  save.disabled=true
  try{
   const forgeChanged=['forgeHost','forgePort','batchCount','batchSize'].some(name=>update[name]!==config[name])||
    Object.keys({...config.sdxl,...update.sdxl}).some(name=>update.sdxl[name]!==config.sdxl[name])
   render(await request('',update))
   status.textContent=forgeChanged?'Saved. API keys take effect now. Restart Patchbrush for Forge changes.':'Saved. API keys take effect now.'
   await accountChanged()
  }catch(error){status.textContent=error.message}
  finally{save.disabled=false}
 }
 return {async open(){
  refreshPlanStatus()
  if(config)return
  try{render(await request(''));status.textContent='';await refreshForge()}
  catch(error){status.textContent=error.message}
 }}
}
