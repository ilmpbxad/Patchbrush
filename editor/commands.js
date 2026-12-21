import { baseImageQualities, imageModels, imageBackgrounds, imageComplexities, validImageSize } from './gpt-images.js'

export const softInpaintingFields = [
 {name:'softScheduleBias', label:'Schedule bias', min:0, max:8, step:.1, value:1},
 {name:'softPreservation', label:'Preservation strength', min:0, max:8, step:.05, value:.5},
 {name:'softTransitionContrast', label:'Transition contrast boost', min:1, max:32, step:.5, value:4},
 {name:'softMaskInfluence', label:'Mask influence', min:0, max:1, step:.05, value:0},
 {name:'softDifferenceThreshold', label:'Difference threshold', min:0, max:8, step:.25, value:.5},
 {name:'softDifferenceContrast', label:'Difference contrast', min:0, max:8, step:.25, value:2},
]
export const generationFields = ['mode','maskMode','checkpoint','prompt','negative','sampler','scheduler','area','fill','steps','cfg','distilledCfg','seed','denoise','blur','padding','seamWidth','count','noiseAmount','noiseOpacity','sketchOpacity','processingPercent','softInpaint',...softInpaintingFields.map(({name})=>name)]
export const hiresOverrideFields = ['hiresPrompt','hiresNegative','hiresCheckpoint','hiresSampler','hiresScheduler','hiresModules']
export const recipeFields=['checkpoint','prompt','negative','sampler','scheduler']
export const recipeWorkflows=['txt2img','img2img','inpaint','hires']
export const creationFields = ['checkpoint','prompt','negative','sampler','scheduler','width','height','steps','cfg','distilledCfg','seed','count','batchSize','hiresEnabled','hiresUpscaler','hiresScale','hiresWidth','hiresHeight','hiresSteps','hiresDenoise','hiresCfg','hiresDistilledCfg',...hiresOverrideFields]
export const img2imgFields = [...creationFields.filter(field=>!field.startsWith('hires')),'denoise','resizeMode']
export const extrasFields=['extrasOperation','extrasCrop','extrasSecond','extrasMix']
const standaloneHiresFields = [...creationFields.filter(field=>!hiresOverrideFields.includes(field)),...extrasFields]
export const actions = ['open-logo-overlay','open-image-library','open-image-recipe','library-regenerate-draft','library-variation-draft','library-open-inpaint','library-resume-edit','extend-canvas-dialog','revert-canvas-extension','gpt-images','discuss-gpt-image','add-gpt-references','target','reference','mask','sketch','starting','live','output','generation','handoff','text-to-image','img2img','run-img2img','interrupt-img2img','load-img2img-source','use-base-for-img2img','size-img2img-from-source','swap-img2img-size','swap-text-size','swap-text-hires-size','swap-hires-size','load-inpaint-personal','save-inpaint-personal','load-text-personal','save-text-personal','load-img2img-personal','save-img2img-personal','load-hires-personal','save-hires-personal','send-visible-to-img2img','send-visible-to-hires','send-visible-to-inpaint','export-img2img','img2img-defaults','reconnect-img2img','random-img2img-seed','reuse-img2img-seed','hires-fix','run-hires','run-selected-hires','interrupt-hires','send-to-hires','load-hires-source','load-extras-batch','load-extras-folder','export-hires','send-hires-to-inpaint','hires-defaults','reconnect-hires','use-base-for-hires','fit-hires-output','random-hires-seed','reuse-hires-seed','fit','actual','zoom-in','zoom-out','pan','paint','erase','undo','redo','clear-mask','clear-sketch','fullscreen','focus-mode','show-controls','inpaint-defaults','txt2img-defaults','create-defaults','generate','create-image','interrupt','interrupt-creation','save','save-mask','save-guide','save-gpt-edit-image','reset-gpt-alignment','apply-gpt-alignment','cancel-gpt-alignment','save-reference','apply-candidate','previous-candidate','next-candidate','preview-candidate','export-created','use-created-as-base','random-seed','reuse-seed','random-created-seed','reuse-created-seed','reconnect-forge','reconnect-creation','load-mask','load-base','load-reference','load-candidate','reset-canvas-height','reset-sidebar-width']
export const editorFields = ['zoom','brush','feather','reference-padding','ui-size','sketch-softness','sketch-opacity','canvas-height','sidebar-width','pan-x','pan-y','inpaint-candidate','created-candidate','hires-candidate','img2img-candidate']
const textFields = ['sketch-tool','sketch-color','sketch-pressure','gpt-image-intent','gpt-edit-scope','gpt-context-padding','gpt-align-x','gpt-align-y','gpt-align-scale','sunburst-prompt','sunburst-quality','gpt-image-model','gpt-image-complexity','gpt-image-background','gpt-image-size','gpt-mask-expansion','gpt-alpha-mode','gpt-fill-color','gpt-alignment-view']
const imageIntents=['create','whole-edit','edit']
const imageEditScopes=['crop','full']
const imageModeFields={'gpt-image-intent':imageIntents,'gpt-edit-scope':imageEditScopes}
const imageHandoffs=['library-regenerate-draft','library-variation-draft','library-open-inpaint','library-resume-edit','send-visible-to-img2img','send-visible-to-inpaint','send-visible-to-hires','use-base-for-img2img',
 'use-base-for-hires','send-to-hires','use-created-as-base','send-hires-to-inpaint']
export const maxMaskPoints = 256
export const startsGeneration = command => command?.type === 'action' && ['generate','create-image','run-hires','run-img2img','run-selected-hires'].includes(command.action)

const strings = values => ({ type: 'string', enum: values })
const object = properties => ({type:'object', properties, required:Object.keys(properties), additionalProperties:false})
const coordinate={type:'number',minimum:0,maximum:1}
const point = object({x:coordinate,y:coordinate})
export const replySchema = object({
 answer: { type:'string' },
 commands: { type:'array', items: { anyOf: [
  object({ type: strings(['action']), action: strings(actions) }),
  object({ type: strings(['extend-canvas']), left:{type:'integer'},right:{type:'integer'},top:{type:'integer'},bottom:{type:'integer'},overlap:{type:'integer'} }),
  object({ type: strings(['library-visual-search']), value:{type:'string'} }),
  object({ type: strings(['library-search']), value:{type:'string'} }),
  object({ type: strings(['copy-recipe']), from:strings(recipeWorkflows), to:strings(recipeWorkflows), fields:{type:'array',items:strings(recipeFields)} }),
  object({ type: strings(['generation']), field: strings(generationFields), value:{ type:'string' } }),
  object({ type: strings(['img2img']), field: strings(img2imgFields), value:{ type:'string' } }),
  object({ type: strings(['hires']), field: strings(standaloneHiresFields), value:{ type:'string' } }),
  object({ type: strings(['creation']), field: strings(creationFields), value:{ type:'string' } }),
  object({ type: strings(['editor']), field: strings(editorFields), value:{ type:'number' } }),
  object({ type: strings(['editor-text']), field: strings(textFields.filter(field=>!Object.hasOwn(imageModeFields,field))), value:{ type:'string' } }),
  ...Object.entries(imageModeFields).map(([field,values])=>object({
   type:strings(['editor-text']),field:strings([field]),value:strings(values),
  })),
  object({ type: strings(['mask']), target: strings(['target','reference']), operation: strings(['add','subtract','replace']),
   points:{ type:'array', items:point, minItems:3, maxItems:maxMaskPoints } }),
  object({ type: strings(['sketch-stroke']), points:{ type:'array',items:point } }),
 ] } },
})

export function validCommands(commands) {
 return Array.isArray(commands) && commands.length <= 20 && commands.filter(startsGeneration).length <= 1 &&
  commands.filter(command=>command?.type==='extend-canvas').length<=1 &&
  !(commands.some(startsGeneration)&&commands.some(command=>imageHandoffs.includes(command?.action)||command?.type==='extend-canvas')) && commands.every(command => {
  if (!command || typeof command !== 'object') return false
  const { type, field, value, target, operation, points } = command
  if (type === 'action') return actions.includes(command.action)
  if(type==='extend-canvas')return ['left','right','top','bottom','overlap'].every(key=>Number.isInteger(command[key])&&command[key]>=0&&command[key]<=4096)&&
   command.left+command.right+command.top+command.bottom>0
  if(type==='library-search'||type==='library-visual-search')return typeof value==='string'&&value.trim().length>0&&value.length<=240
  if(type==='copy-recipe')return recipeWorkflows.includes(command.from)&&recipeWorkflows.includes(command.to)&&command.from!==command.to&&
   Array.isArray(command.fields)&&command.fields.length>0&&new Set(command.fields).size===command.fields.length&&command.fields.every(key=>recipeFields.includes(key))
  if (type === 'generation') return generationFields.includes(field) && typeof value === 'string' && value.length <= 20000
  if(type==='img2img')return img2imgFields.includes(field)&&typeof value==='string'&&value.length<=20000
  if (type === 'creation' || type === 'hires') return (type==='hires'?standaloneHiresFields:creationFields).includes(field) && typeof value === 'string' && value.length <= 20000
  if (type === 'editor') return editorFields.includes(field) && Number.isFinite(value)
  if (type === 'editor-text') return textFields.includes(field) && typeof value === 'string' && value.length <= 12000 &&
   (field!=='sketch-pressure'||['on','off'].includes(value)) &&
   (!Object.hasOwn(imageModeFields,field)||imageModeFields[field].includes(value)) &&
   (field!=='gpt-context-padding'||(/^\d{1,4}$/.test(value)&&Number(value)<=4096)) &&
   (!['gpt-align-x','gpt-align-y'].includes(field)||(/^-?\d{1,7}$/.test(value))) &&
   (field!=='gpt-align-scale'||(/^\d{1,5}(\.\d+)?$/.test(value)&&Number(value)>=1&&Number(value)<=10000)) &&
   (field!=='sunburst-quality'||[...baseImageQualities,'xhigh','max'].includes(value)) &&
   (field!=='gpt-image-model'||Object.hasOwn(imageModels,value)) &&
   (field!=='gpt-image-complexity'||imageComplexities.includes(value)) &&
   (field!=='gpt-image-background'||imageBackgrounds.includes(value)) &&
   (field!=='gpt-image-size'||validImageSize(value)) &&
   (field!=='gpt-mask-expansion'||(/^\d{1,3}$/.test(value)&&Number(value)<=256)) &&
   (field!=='gpt-alpha-mode'||['keep','original','fill','plate'].includes(value)) &&
   (field!=='gpt-fill-color'||/^#[0-9a-f]{6}$/i.test(value)) &&
   (field!=='gpt-alignment-view'||['alignment','composite','cleanup','candidate','original'].includes(value))
  const isMask = type === 'mask' && ['target','reference'].includes(target) && ['add','subtract','replace'].includes(operation)
  return (isMask || type === 'sketch-stroke') &&
   Array.isArray(points) && points.length >= (isMask ? 3 : 1) && points.length <= (isMask ? maxMaskPoints : 128) && points.every(point => point &&
    [point.x,point.y].every(value => Number.isFinite(value) && value >= 0 && value <= 1))
 })
}

export function commandLabel(command) {
 if(command.type==='library-visual-search')return 'Search the current library folder visually for '+command.value
 if(command.type==='library-search')return 'Search local library for '+command.value
 if(command.type==='copy-recipe')return 'Copy '+command.fields.join(', ')+' from '+command.from+' to '+command.to
 if(command.type==='extend-canvas')return 'Extend canvas '+command.left+' left, '+command.right+' right, '+command.top+' top, '+command.bottom+' bottom, overlap '+command.overlap+' px'
 if (command.type === 'action') return command.action.replaceAll('-', ' ')
 if (command.type === 'mask') return command.operation + ' ' + command.target + ' mask (' + command.points.length + ' points)'
 if (command.type === 'sketch-stroke') return 'Draw sketch stroke (' + command.points.length + ' points)'
 return command.field + ' → ' + command.value
}
