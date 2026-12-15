import { decodeCompletedPNG } from './png.js'

export function sliderField(name, label, min, max, value, step = 1, numberStep = step, scope = 'inpaint') {
 const id = scope + '-setting-' + name
 return `<div class="generation-slider">
  <label for="${id}">${label}</label>
  <div class="generation-slider-values">
   <input data-slider-${name.toLowerCase()} type="range" min="${min}" max="${max}" step="${step}" value="${value}" aria-label="${label} slider">
   <input id="${id}" name="${name}" type="number" min="${min}" max="${max}" step="${numberStep}" value="${value}" required>
  </div>
 </div>`
}

export async function requestForge(path,payload) {
 const options = payload === undefined ? {} : {
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),
 }
 const response = await fetch('/api/forge/' + path,options)
 const body = await response.json()
 if (!response.ok) throw Error(body.error || 'Forge request failed.')
 return body
}

const dropdownOrder = new Intl.Collator(undefined,{numeric:true,sensitivity:'base'})

export function sortChoices(entries) {
 return entries.map(entry => {
  const parts = entry.label.split(/[\\/]/)
  const name = parts.pop()
  return {entry,name,folder:parts.join('/')}
 }).sort((a,b) => {
  if (a.entry.value === '') return b.entry.value === '' ? 0 : -1
  if (b.entry.value === '') return 1
  return dropdownOrder.compare(a.folder,b.folder) || dropdownOrder.compare(a.name,b.name)
 }).map(({entry}) => entry)
}

export function reportedSeed(entry) {
 const seed = entry?.effective?.seed
 return Number.isInteger(seed) && seed >= 0 && seed <= 4294967295 ? seed : 'Unknown'
}

export function decodeSample(raw,width,height) {
 const base64 = raw.replace(/^data:image\/png;base64,/, '')
 const bytes = Uint8Array.from(atob(base64),c=>c.charCodeAt(0))
 return {bytes,image:decodeCompletedPNG(bytes,width,height)}
}

export function completedSamples(result,width,height) {
 const images = result.response?.images ?? [result.image]
 const warnings = [...(result.warnings ?? [])]
 const samples = []
 for (const entry of result.candidates ?? []) {
  if (entry.kind !== 'sample') continue
  const number = entry.sampleIndex+1
  try {
   const raw = images[entry.imageIndex]
   decodeSample(raw,width,height)
   samples.push({entry,raw,number})
  } catch (error) {
   warnings.push('Candidate ' + number + ' rejected. ' + error.message)
  }
 }
 return {samples,warnings}
}
