export const starterPrompts=Object.freeze({
 prompt:'positive prompt',
 negative:'negative prompt',
 hiresPrompt:'',
 hiresNegative:'',
})

export function workflowSettings(mode,onError){
 let pending={},timer
 let available=false
 async function load(){
  try{
   await flush()
   const response=await fetch('/api/settings')
   if(response.status===404)return null
   const data=await response.json()
   if(!response.ok)throw Error(data.error)
   if(data.version!==1)return null
   available=true
   return {defaults:data.defaults[mode]??{},lastUsed:data.lastUsed[mode]}
  }catch(error){
   onError(error.message)
   return null
  }
 }
 async function save(section,values){
  if(!available)return
  try{
   const body=JSON.stringify({mode,section,values})
   const response=await fetch('/api/settings',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body,keepalive:new Blob([body]).size<48*1024,
   })
   if(!response.ok)throw Error((await response.json()).error)
   return true
  }catch(error){onError(error.message)}
 }
 function flush(){
  clearTimeout(timer)
  const values=pending
  pending={}
  if(Object.keys(values).length)return save('lastUsed',values)
 }
 window.addEventListener('pagehide',flush)
 return {load,saveDefaults:values=>save('defaults',values),remember(values){
  if(!available)return
  Object.assign(pending,values)
  clearTimeout(timer)
  timer=setTimeout(flush,160)
 }}
}
