import { imageEditRecipe } from './gpt-images.js'
import { commandLabel, startsGeneration, validCommands } from './commands.js'

function canLaunchLocal(commands){
 return commands.some(startsGeneration)&&commands.every(command=>startsGeneration(command)||
  ['generation','creation','img2img','hires','editor','editor-text','mask','sketch-stroke','copy-recipe'].includes(command.type))
}

async function ask(path, payload) {
 const response = await fetch('/api/assistant/' + path, payload === undefined ? {} : {
  method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload),
 })
 const result = await response.json()
 if (!response.ok) throw Error(result.error || 'Patchbrush chat request failed.')
 return result
}

function encodeAudio(blob) {
 return new Promise((resolve,reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result.split(',',2)[1])
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
 })
}

export function connectAssistant(dialog, editor) {
 dialog.innerHTML = `
 <div class="assistant-float-handle" data-float-handle title="Drag to move GPT chat">Move chat</div>
 <header><h2 id="assistantTitle">GPT chat</h2><div class="assistant-threads"><select data-conversations aria-label="Conversation"></select><button type="button" data-new>New chat</button><button type="button" data-delete>Delete chat</button><select data-dock aria-label="Chat position"><option value="top">Dock top</option><option value="bottom">Dock bottom</option><option value="left">Dock left</option><option value="right">Dock right</option><option value="floating">Float</option></select><button type="button" data-pop-out>Pop out</button><button type="button" data-close>Hide</button></div></header>
 <div class="assistant-split" data-split>
 <div id="assistantLog" class="assistant-log" data-log role="log" aria-label="Conversation"></div>
 <div class="resize-handle assistant-split-handle" data-split-handle role="separator" tabindex="0" aria-label="Chat log and prompt height" aria-controls="assistantLog assistantComposer" aria-orientation="horizontal" title="Drag to resize the log and prompt. Double-click to reset."></div>
 <form id="assistantComposer" class="assistant-form" data-form>
  <textarea id="assistantPrompt" aria-label="Message" rows="2" maxlength="12000" placeholder="Draw a mask around the jacket, then set denoising to 0.25."></textarea>
  <div class="assistant-composer-tools"><label class="assistant-attach" title="Choose when Patchbrush sends canvas images and references with your chat messages.">Image sharing <select data-attach aria-label="When to share images with GPT">
   <option value="auto">Only in GPT Images</option><option value="always">In every workflow</option><option value="never">Never share images</option>
  </select></label>
  <small class="assistant-meta"><span data-account></span><span data-context></span></small>
  <label class="assistant-model">Model <select data-model><option value="">Launcher default</option></select></label>
  <button type="button" data-mic title="Record microphone" aria-label="Record microphone" disabled>Mic</button><button type="submit" data-send disabled>Send</button></div>
  <small data-state role="status"></small>
 </form></div>`
 const control = key => dialog.querySelector('[data-' + key + ']')
 const prompt = dialog.querySelector('textarea')
 const split=control('split'), splitHandle=control('split-handle'), form=control('form')
 const splitKey='patchbrush-chat-prompt-height'
 function setComposerHeight(height){
  const available=Math.max(74,split.clientHeight-56)
  const size=Math.min(available,Math.max(74,Math.round(height)))
  split.style.setProperty('--assistant-composer-height',size+'px')
  try{localStorage.setItem(splitKey,String(size))}catch{}
 }
 try{
  const saved=Number(localStorage.getItem(splitKey))
  if(saved>0)split.style.setProperty('--assistant-composer-height',saved+'px')
 }catch{}
 function resetComposerHeight(){
  split.style.removeProperty('--assistant-composer-height')
  try{localStorage.removeItem(splitKey)}catch{}
 }
 let resize
 splitHandle.onpointerdown=event=>{
  if(event.button!==0||resize)return
  const scale=split.getBoundingClientRect().height/split.offsetHeight||1
  resize={id:event.pointerId,y:event.clientY,height:form.offsetHeight,scale}
  splitHandle.setPointerCapture(event.pointerId)
 }
 splitHandle.onpointermove=event=>{
  if(resize?.id===event.pointerId)setComposerHeight(resize.height+(resize.y-event.clientY)/resize.scale)
 }
 splitHandle.onlostpointercapture=()=>{resize=null}
 splitHandle.ondblclick=resetComposerHeight
 splitHandle.onkeydown=event=>{
  if(!['ArrowUp','ArrowDown','Home'].includes(event.key))return
  event.preventDefault()
  if(event.key==='Home')resetComposerHeight()
  else setComposerHeight(form.offsetHeight+(event.key==='ArrowUp'?16:-16))
 }
 const dock = control('dock')
 const popOut = control('pop-out')
 const close = control('close')
 let popup
 function togglePopOut(){
  if(popup&&!popup.closed){popup.close();return}
  const child=window.open('','','popup,width=540,height=680')
  if(!child){control('state').textContent='Allow pop-ups for Patchbrush to open chat in a separate window.';return}
  const anchor=dialog.nextSibling
  const parent=dialog.parentNode
  const childDocument=child.document
  childDocument.title='Patchbrush GPT chat'
  childDocument.documentElement.lang='en'
  const stylesheet=childDocument.createElement('link')
  stylesheet.rel='stylesheet'
  stylesheet.href=new URL('/editor/editor.css',window.location.href).href
  childDocument.head.append(stylesheet)
  childDocument.body.classList.add('assistant-popup')
  popup=child
  dock.hidden=true
  popOut.textContent='Return to editor'
  close.hidden=true
  childDocument.body.append(dialog)
  child.addEventListener('pagehide',()=>{
   parent.insertBefore(dialog,anchor)
   popup=null
   dock.hidden=false
   popOut.textContent='Pop out'
   close.hidden=false
  },{once:true})
  child.focus()
  prompt.focus()
 }
 popOut.onclick=togglePopOut
 window.addEventListener('pagehide',()=>popup?.close())
 function position(value){
  if(value!=='floating'){
   dialog.style.height=''
   dialog.style.width=''
  }
  dialog.setAttribute('data-position',value)
  dock.value=value
  try{localStorage.setItem('patchbrush-chat-position',value)}catch{}
 }
 let savedPosition
 try{savedPosition=localStorage.getItem('patchbrush-chat-position')}catch{}
 position(['bottom','left','right','floating'].includes(savedPosition)?savedPosition:'top')
 dock.onchange=()=>position(dock.value)
 const floatHandle=control('float-handle')
 let drag
 floatHandle.onpointerdown=event=>{
  if(event.button!==0||popup)return
  const bounds=dialog.getBoundingClientRect()
  drag={id:event.pointerId,offsetX:event.clientX-bounds.left,offsetY:event.clientY-bounds.top}
  floatHandle.setPointerCapture(event.pointerId)
 }
 floatHandle.onpointermove=event=>{
  if(drag?.id!==event.pointerId)return
  const bounds=dialog.getBoundingClientRect()
  const scale=bounds.width/dialog.offsetWidth||1
  dialog.style.setProperty('--chat-left',Math.max(0,Math.min(window.innerWidth-bounds.width,event.clientX-drag.offsetX))/scale+'px')
  dialog.style.setProperty('--chat-top',Math.max(0,Math.min(window.innerHeight-bounds.height,event.clientY-drag.offsetY))/scale+'px')
 }
 floatHandle.onlostpointercapture=()=>{drag=null}
 const storageKey = 'patchbrush-chat-v1'
 const proposals = new WeakMap()
 let threads = [], activeId
 try {
  const saved = JSON.parse(localStorage.getItem(storageKey))
  if (Array.isArray(saved?.threads)) {
   threads = saved.threads.filter(thread => typeof thread?.id === 'string' && Array.isArray(thread.messages))
   activeId = threads.find(thread => thread.id === saved.activeId)?.id
  }
 } catch { /* A browser without storage can still chat. */ }
 const active = () => threads.find(thread => thread.id === activeId)
 function save() {
  try { localStorage.setItem(storageKey, JSON.stringify({threads,activeId})) } catch { /* Keep the current session in memory. */ }
 }
 const log = control('log')
 const status = control('state')
 let mainCanvasAttachment=false
 let configured = false, apiConfigured = false, source='api', sending = false, audioBusy = false, recording

 function update() {
  control('send').disabled = !configured || sending
  control('model').disabled = sending
  control('mic').disabled = !apiConfigured || audioBusy || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder
  control('mic').textContent = recording ? 'Stop' : 'Mic'
  const micLabel=recording?'Stop and transcribe':'Record microphone'
  control('mic').title=micLabel
  control('mic').setAttribute('aria-label',micLabel)
  control('delete').disabled = control('new').disabled = control('conversations').disabled = Boolean(sending || recording || audioBusy)
 }

 function addMessage({role,text,deliveryError,attachments}) {
  const message = document.createElement('article')
  const label = document.createElement('strong')
  const content = document.createElement('p')
  label.textContent = role === 'user' ? 'You' : 'GPT'
  content.textContent = text
  message.append(label)
  if(text)message.append(content)
  if(Array.isArray(attachments)){
   const summary=document.createElement('small')
   summary.textContent=attachments.length?'Image attachments: '+attachments.join(', '):'No images attached'
   message.append(summary)
  }
  if(deliveryError){
   const notice=document.createElement('small')
   notice.textContent='No reply received. '+deliveryError
   message.append(notice)
  }
  log.append(message)
  return message
 }

 function render() {
  const picker = control('conversations')
  picker.replaceChildren(...threads.map((thread,index) => new Option(
   (thread.messages[0]?.text || 'New chat ' + (index+1)).replace(/\s+/g,' ').slice(0,55),thread.id)))
  picker.value = activeId
  control('model').value = active()[source==='plan'?'planModel':'model'] || ''
  if(control('model').selectedIndex<0)control('model').value=''
  log.replaceChildren()
  for (const message of active().messages) {
   const reply = addMessage(message)
   if(message.rejected){
    const note=document.createElement('p')
    note.textContent=message.rejected.reason+' No editor changes were applied.'
    const details=document.createElement('details'),summary=document.createElement('summary'),code=document.createElement('pre')
    details.className='assistant-rejected'
    summary.textContent='What GPT proposed'
    code.textContent=message.rejected.details
    details.append(summary,code)
    reply.append(note,details)
   }
   const proposal = proposals.get(message)
   if (proposal) reply.append(...proposal)
  }
  log.scrollTop = log.scrollHeight
 }
 function newChat() {
  const thread = {id:crypto.randomUUID(),messages:[]}
  threads.push(thread)
  activeId = thread.id
  prompt.value = ''
  save()
  render()
 }
 function shareImages() {
  const setting = control('attach').value
  return setting === 'always' || setting !== 'never' && editor.imageWorkflow()
 }
 function refreshContext() {
  const shared=shareImages(),context=control('context')
  const detail=shared?'Your next chat message can include the main canvas, plus applicable masks, crops, and references.':
   'Your next chat message includes text and editor settings only.'
  context.textContent=shared?'Image sharing on':'Text + settings'
  context.title=detail
  context.setAttribute('aria-label',detail)
 }
 control('attach').onchange = refreshContext
 control('model').onchange = () => { active()[source==='plan'?'planModel':'model']=control('model').value; save() }
 control('conversations').onchange = () => {
  activeId = control('conversations').value
  prompt.value = ''
  save()
  render()
 }
 control('new').onclick = () => { newChat(); prompt.focus() }
 control('delete').onclick = () => {
  const index = threads.findIndex(thread => thread.id === activeId)
  if (index < 0 || !window.confirm('Delete this conversation from Patchbrush?')) return
  threads.splice(index,1)
  if (!threads.length) newChat()
  else {
   activeId = threads[Math.min(index,threads.length-1)].id
   prompt.value = ''
   save()
   render()
  }
  prompt.focus()
 }
 if (!active()) newChat()
 else render()
 control('close').onclick = () => dialog.close()
 dialog.addEventListener('close', () => {
  editor.toggleButton.setAttribute('aria-expanded','false')
  if (!recording) return
  recording.discard = true
  if (recording.recorder.state === 'recording') recording.recorder.stop()
 })
 prompt.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  if (!event.repeat && !control('send').disabled && prompt.value.trim()) control('form').requestSubmit()
 })
 control('form').onsubmit = async event => {
  event.preventDefault()
  const text = prompt.value.trim()
  if (!configured || sending || !text) return
  const messages = active().messages
  const attach = shareImages()
  const imageWorkflow = editor.imageWorkflow()
  const user={role:'user',text}
  const history=[...messages.filter(message=>!message.deliveryError),user].slice(-19)
  messages.push(user)
  prompt.value=''
  prompt.focus()
  save()
  render()
  sending = true
  update()
  status.textContent = 'Waiting for GPT…'
  try {
   await editor.prepare()
   const snapshot = editor.snapshot(attach,imageWorkflow)
   const canvas=snapshot.images.find(image=>image.label==='Main canvas')
   // Older running servers accept Base but reject the newer Main canvas label.
   const shared=mainCanvasAttachment||!canvas?snapshot.images:
    [canvas,...snapshot.images.filter(image=>image!==canvas&&image.label!=='Base')].slice(0,8)
   user.attachments=shared.map(image=>image.label)
   const images=mainCanvasAttachment||!canvas?shared:shared.map(image=>image===canvas?{...image,label:'Base'}:image)
   render()
   const result = await ask('chat', {
    source, model:control('model').value || '', messages:history, context:snapshot.context, images,
   })
   if (!validCommands(result.commands)) throw Error('Invalid editor commands.')
   const response = {role:'assistant',text:result.answer.slice(0,12000)}
   if(result.rejected)response.rejected=result.rejected
   messages.push(response)
   if(!result.rejected&&canLaunchLocal(result.commands)){
    try{
     const outcome=await editor.apply(result.commands,snapshot)
     const settings=result.commands.filter(command=>!startsGeneration(command)).map(command=>commandLabel(command).slice(0,240))
     response.text=[outcome,settings.length?'Applied settings and edits:\\n'+settings.map(label=>'• '+label).join('\\n'):'',response.text].filter(Boolean).join('\\n\\n').slice(0,12000)
    }catch(error){response.text=('Forge job did not start. '+error.message+'\\n\\n'+response.text).slice(0,12000)}
   }else if (!result.rejected&&result.commands.length) {
    const imageDraft=snapshot.context.gptImages&&result.commands.find(command=>command.type==='editor-text'&&command.field==='sunburst-prompt')
    const promptDraft=result.commands.length===1&&result.commands[0].type==='editor-text'&&result.commands[0].field==='sunburst-prompt'
    const list = document.createElement(promptDraft?'p':'ul')
    if(promptDraft)list.textContent=result.commands[0].value
    else for (const command of result.commands) {
     if(command===imageDraft)continue
     const item = document.createElement('li')
     item.textContent = commandLabel(command)
     list.append(item)
    }
    const apply = document.createElement('button')
    apply.type = 'button'
    apply.textContent = promptDraft ? 'Use this prompt' : imageDraft&&!result.commands.some(startsGeneration) ? 'Use prompt and settings' : result.commands.some(startsGeneration) ? 'Apply and generate' : 'Apply to editor'
    apply.onclick = async () => {
     try {
      const resultText = await editor.apply(result.commands,snapshot)
      apply.disabled = true
      apply.textContent = promptDraft ? 'Prompt loaded' : resultText

     } catch (error) {
      status.textContent = error.message
     }
    }
    if(imageDraft){
     const title=document.createElement('strong'),recipe=document.createElement('ul'),promptPreview=document.createElement('p')
     title.textContent='Proposed image settings'
     for(const [name,value] of imageEditRecipe(snapshot.context.gptImages,result.commands)){
      const item=document.createElement('li')
      item.textContent=name+' · '+value
      recipe.append(item)
     }
     promptPreview.textContent=imageDraft.value
     proposals.set(response,[title,recipe,promptPreview,...(!promptDraft&&list.childElementCount?[list]:[]),apply])
    }else proposals.set(response,[list,apply])
   }
   save()
   render()
   status.textContent = ''
  } catch (error) {
   user.deliveryError=error.message
   save()
   render()
   status.textContent = error.message
  } finally {
   sending = false
   update()
  }
 }

 control('mic').onclick = async () => {
  if (recording) {
   if (recording.recorder.state === 'recording') recording.recorder.stop()
   return
  }
  audioBusy = true
  update()
  let stream
  try {
   stream = await navigator.mediaDevices.getUserMedia({audio:true})
   if (!dialog.open) {
    stream.getTracks().forEach(track => track.stop())
    return
   }
   const type = ['audio/webm','audio/mp4','audio/ogg'].find(value => MediaRecorder.isTypeSupported(value))
   if (!type) throw Error('This browser cannot record a supported audio format.')
   const recorder = new MediaRecorder(stream,{mimeType:type})
   const chunks = []
   const capture = recording = {recorder,discard:false}
   recorder.ondataavailable = event => {if (event.data.size) chunks.push(event.data)}
   const timer = setTimeout(() => {if(recorder.state==='recording')recorder.stop()},60000)
   recorder.onstop = async () => {
    clearTimeout(timer)
    recording = null
    audioBusy = true
    update()
    stream.getTracks().forEach(track=>track.stop())
    try {
     if (capture.discard || !chunks.length) return
     status.textContent = 'Transcribing with OpenAI…'
     const result = await ask('transcribe',{type,audio:await encodeAudio(new Blob(chunks,{type}))})
     prompt.value = [prompt.value,result.text].filter(Boolean).join(' ').slice(0,12000)
     status.textContent = result.text ? 'Transcript ready to review and send.' : 'No speech detected.'
    } catch (error) {
     status.textContent = error.message
    } finally {
     audioBusy = false
     update()
    }
   }
   recorder.start()
   status.textContent = 'Recording. Stop to send audio to OpenAI for transcription.'
  } catch (error) {
   stream?.getTracks().forEach(track=>track.stop())
   recording = null
   status.textContent = error.message
  } finally {
   audioBusy = false
   update()
  }
 }

 return {
  refreshContext,
  async refreshAccount(){
   if(sending)return
   try{
    const info=await ask('status')
    source=info.source||'api'
    mainCanvasAttachment=info.mainCanvasAttachment===true
    configured=info.configured
    apiConfigured=info.apiConfigured??configured
    editor.connection?.(configured?source:null)
    control('account').textContent=source==='plan'?'ChatGPT plan':configured?'API billing':''
    control('model').replaceChildren(new Option(source==='plan'?'Plan default':'Launcher default',''),...(info.models??[]).map(model=>new Option(model.label,model.value)))
    control('model').value=active()[source==='plan'?'planModel':'model']||''
    if(control('model').selectedIndex<0)control('model').value=''
    status.textContent=info.error||(configured?'':'Connect ChatGPT or add a chat API key in Settings.')
   }catch(error){editor.connection?.(null);status.textContent=error.message}
   update()
  },
  async open(focus = true) {
   if (!dialog.open) {
    dialog.show()
    log.scrollTop = log.scrollHeight
   }
   editor.toggleButton.setAttribute('aria-expanded','true')
   refreshContext()
   if (focus) prompt.focus()
   await this.refreshAccount()
  },
 }
}
