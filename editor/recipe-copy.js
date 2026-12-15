import { recipeFields, recipeWorkflows } from './commands.js'

const labels={txt2img:'Text to image',img2img:'Image to image',inpaint:'Inpaint',hires:'Extras'}
const fieldLabels={checkpoint:'Checkpoint',prompt:'Positive prompt',negative:'Negative prompt',sampler:'Sampler',scheduler:'Scheduler'}

export function recipeValues(source,destination,fields){
 const values=source.snapshot().settings
 const unavailable=fields.filter(field=>typeof values[field]!=='string'||!destination.accepts(field,values[field]))
 if(unavailable.length)throw Error('Unavailable in this workflow: '+unavailable.map(field=>fieldLabels[field]).join(', ')+'.')
 return fields.map(field=>[field,values[field]])
}

export function mountRecipeCopy(container,destination,getController){
 container.innerHTML=`<details class="settings-group recipe-copy" open>
  <summary>Copy settings from another workflow</summary>
  <fieldset>
   <label>Source workflow <select data-recipe-source>${recipeWorkflows.filter(mode=>mode!==destination).map(mode=>'<option value="'+mode+'">'+labels[mode]+'</option>').join('')}</select></label>
   <label><input type="checkbox" data-recipe-all> All five settings</label>
   <div data-recipe-fields>${recipeFields.map(field=>'<label><input type="checkbox" data-recipe-field="'+field+'" value="'+field+'"'+(['prompt','negative'].includes(field)?' checked':'')+'> '+fieldLabels[field]+'</label>').join('')}</div>
   <button type="button" data-recipe-apply>Copy selected settings</button>
   <small data-recipe-status role="status"></small>
  </fieldset>
 </details>`
 const source=container.querySelector('[data-recipe-source]')
 const all=container.querySelector('[data-recipe-all]')
 const checks=recipeFields.map(field=>container.querySelector('[data-recipe-field="'+field+'"]'))
 const copy=container.querySelector('[data-recipe-apply]')
 const status=container.querySelector('[data-recipe-status]')
 let copying=false
 const selected=()=>checks.filter(input=>input.checked).map(input=>input.value)
 function update(){
  const count=selected().length
  all.checked=count===checks.length
  all.indeterminate=count>0&&!all.checked
  copy.disabled=copying||!count
 }
 all.onchange=()=>{for(const input of checks)input.checked=all.checked;update()}
 for(const input of checks)input.onchange=update
 copy.onclick=async()=>{
  const from=source.value, fields=selected()
  copying=true
  update()
  status.textContent='Loading workflow settings…'
  try{
   const origin=getController(from),target=getController(destination)
   await Promise.all([origin.prepare(),target.prepare()])
   for(const [field,value] of recipeValues(origin,target,fields))target.set(field,value)
   status.textContent='Copied '+fields.length+' '+(fields.length===1?'setting':'settings')+' from '+labels[from]+'.'
  }catch(error){status.textContent=error.message}
  finally{copying=false;update()}
 }
 update()
}
