import { imageKey as key } from '../local-config.mjs'

import { defaultImageModel, imageModels, imageQualities, imageComplexities, imageBackgrounds, validImageSize } from '../editor/gpt-images.js'
export const configured = () => Boolean(key())

function imageUrl(value, maxLength, formats) {
 if(typeof value!=='string'||value.length>maxLength)return false
 const comma=value.indexOf(',')
 return formats.includes(value.slice(0,comma)) && /^[A-Za-z0-9+/]+={0,2}$/.test(value.slice(comma+1))
}

export function validRequest(body) {
 const {model=defaultImageModel,size='auto',complexity='default',background='auto'}=body??{}
 if(!body||typeof model!=='string'||!Object.hasOwn(imageModels,model)||!validImageSize(size)||!imageQualities(model).includes(body.quality)||
    !imageBackgrounds.includes(background)||!imageComplexities.includes(complexity)||(complexity!=='default'&&!imageModels[model].advanced)||
    !['edit','whole-edit','create'].includes(body.intent)||
    typeof body.prompt!=='string'||!body.prompt.trim()||body.prompt.length>12000||
    !Array.isArray(body.images)||body.images.length>(body.intent==='create'?6:7))return false
 const png='data:image/png;base64'
 const formats=[png,'data:image/jpeg;base64','data:image/webp;base64']
 if(!body.images.every(image=>imageUrl(image,20*1024*1024,formats)))return false
 return body.intent==='edit'
  ? body.images.length>0 && imageUrl(body.mask,4*1024*1024*4/3,[png])
  : body.mask===undefined && (body.intent==='create'||body.images.length>0)
}

export async function generate({intent,prompt,quality,images,mask,model=defaultImageModel,size='auto',complexity='default',background='auto'}) {
 const editing=images.length>0
 const request={model,prompt,quality,n:1,size,background,output_format:'png'}
 if(complexity!=='default')request.complexity=complexity
 if(editing)request.images=images.map(image_url=>({image_url}))
 if(mask)request.mask={image_url:mask}
 if(intent==='create'&&editing)request.prompt='Create a new image. Treat the supplied images as visual references. '+prompt
 if(intent!=='create'){
  const role='Edit the first input image. It is the target and the source of truth for the subject’s pose, camera angle, framing, and composition.'
  const references=images.length>1?' Every later image is a reference only. Borrow only the details the user requests from those images. Never use a reference as the image being edited or copy its pose or framing by default.':''
  const scope=intent==='edit'?' Make the requested change in the masked area of the first image and preserve the surrounding target.':' Preserve target details unless the requested edit explicitly changes them.'
  request.prompt=role+references+scope+'\n\nRequested edit:\n'+prompt
 }
 const response=await fetch('https://api.openai.com/v1/images/'+(editing?'edits':'generations'),{
  method:'POST',headers:{Authorization:'Bearer '+key(),'Content-Type':'application/json'},
  body:JSON.stringify(request),redirect:'error',signal:AbortSignal.timeout(300000),
 })
 if(!response.ok){
  const error=(await response.json().catch(()=>null))?.error
  if(error?.code==='moderation_blocked'||error?.code==='content_policy_violation'){
   const {categories,moderation_stage:stage}=error.moderation_details??{}
   const category=Array.isArray(categories)&&categories.includes('sexual')
    ?' OpenAI flagged sexual content.':''
   const explanation=stage==='input'?' The block occurred while checking the prompt or supplied images.':
    stage==='output'?' The block occurred while checking the generated image.':''
   throw Error('OpenAI blocked this image request during a safety check.'+category+explanation)
  }
  const detail=response.status===429?'Check API balance and rate limits.':response.status===401||response.status===403
   ?'Check the API key and access to the selected image model.':'Check model access and image input limits.'
  throw Error(imageModels[model].label+' returned HTTP '+response.status+'. '+detail)
 }
 const result=await response.json()
 const png=result.data?.[0]?.b64_json
 if(typeof png!=='string'||!png.startsWith('iVBORw0KGgo'))throw Error('The image model did not return a PNG.')
 return {png,usage:result.usage,model:result.model,quality:result.quality}
}
