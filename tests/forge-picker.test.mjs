// Standalone Node fixture. Drive the editor handlers without a browser or sockets.
import assert from 'node:assert/strict'
import { resolveObjectURL } from 'node:buffer'
import { png, decodePNG } from '../editor/png.js'
import { generateResult } from '../providers/forge.mjs'
import { blend, extendCanvas, mergeRegion, prepareRegion, processingSize, strokeSketch, PROCESSING_BUDGET } from '../editor/pixels.js'

let download
class Element {
 children = []
 selectors = new Map()
 style = { setProperty() {} }
 classList = { toggle() {}, contains() { return false } }
 elements = { namedItem: name => this.querySelector(name) }
 value = ''
 clientWidth = 600
 clientHeight = 480
 querySelector(key) {
  if (!this.selectors.has(key)) this.selectors.set(key, new Element())
  return this.selectors.get(key)
 }
 querySelectorAll() { return [] }
 append(child) { this.children.push(child) }
 replaceChildren(...children) { this.children = children }
 setAttribute() {}
 removeAttribute(key) { delete this[key] }
 addEventListener() {}
 setPointerCapture() {}
 getClientRects() { return [this.getBoundingClientRect()] }
 getBoundingClientRect() { return { left: 0, top: 0, width: this.width, height: this.height } }
 getContext() { return { putImageData() {} } }
 click() {
  if (this.download) download = resolveObjectURL(this.href)
  else if (!this.disabled) return this.onclick()
 }
}
const body = new Element()
const byId = id => body.querySelector('#' + id)
byId('uiScale').value = 100
const settings = { mode:'standard', area:'masked', padding:'0', seamWidth:'16', seed:'123', count:'2' }
Object.assign(globalThis, {
 document: { body, querySelector: key => body.querySelector(key), getElementById: byId, createElement: () => new Element(), addEventListener() {} },
 window: Object.assign(new Element(), { innerWidth: 1280, innerHeight: 900, scrollY: 0 }),
 ResizeObserver: class { observe() {} },
 ImageData: class {},
 Option: class { constructor(text, value) { Object.assign(this, { text, value }) } },
 FormData: class { [Symbol.iterator]() { return Object.entries(settings)[Symbol.iterator]() } },
 FileReader: class {
  async readAsDataURL(blob) {
   this.result = 'data:image/png;base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64')
   this.onload()
  }
 },
})
// Let the editor schedule blob URL cleanup without keeping Node alive.
const timer = globalThis.setTimeout
globalThis.setTimeout = (fn, ms) => timer(fn, ms).unref()
let fixture, calls = 0
globalThis.fetch = async (url, options) => {
 let result
 if (url === '/api/forge/capabilities') result = {
  checkpoints:[
   {value:'z',label:'Zeta/model'}, {value:'b',label:'Alpha\\beta'}, {value:'a',label:'Alpha/able'},
   {value:'root',label:'Root Model'}, {value:'',label:'Current Forge checkpoint'},
  ],
  samplers:[{value:'z',label:'Zeta'},{value:'a',label:'Alpha'}], schedulers:[],
 }
 else if (url === '/api/forge/generate') result = await generateResult(JSON.parse(options.body))
 else {
  assert.equal(url, 'http://127.0.0.1:7866/sdapi/v1/img2img')
  calls++
  result = await fixture(JSON.parse(options.body))
 }
 return { ok:true, json: async () => result }
}
await import('../editor/ui.js')
const panel = byId('generationPane')
const control = key => panel.querySelector('[data-' + key + ']')
const generate = () => panel.querySelector('form').onsubmit({preventDefault(){}})
const choose = index => {
 control('picker').selectedIndex = index
 control('picker').onchange()
}
async function exported(id) {
 download = null
 await byId(id).click()
 assert.ok(download)
 return decodePNG(await download.arrayBuffer())
}
const w = 131, h = 87
const base = Uint8ClampedArray.from({length:w*h*4}, (_, i) => i % 251)
const input = byId('files').children[0].querySelector('input')
input.files = [new File([await png(base,w,h)], 'base.png')]
await input.onchange()
const pointer = {button:0,pointerId:1,clientX:65,clientY:43}
byId('view').onpointerdown(pointer)
byId('view').onlostpointercapture(pointer)
const mask = await exported('saveMask')
assert.equal(mask.data[(43*w+65)*4],255)
assert.equal(mask.data[0],0)
await control('check').click()
const generationForm = panel.querySelector('form')
assert.deepEqual(generationForm.elements.namedItem('checkpoint').children.map(option=>option.value),['','root','a','b','z'])
assert.deepEqual(generationForm.elements.namedItem('sampler').children.map(option=>option.value),['a','z'])
const { width: processingWidth, height: processingHeight } = processingSize({w:40,h:40})
const scaledArea = percent => {
 const {width,height} = processingSize({w:120,h:80},percent)
 assert.equal(width%8+height%8,0)
 assert.ok(Math.abs(width/height - 1.5) < .04)
 return width*height
}
assert.ok(scaledArea(50) <= PROCESSING_BUDGET/2 && scaledArea(50) > PROCESSING_BUDGET*.48)
assert.ok(scaledArea(150) <= PROCESSING_BUDGET*1.5 && scaledArea(150) > PROCESSING_BUDGET*1.47)
async function solid(value, width=processingWidth, height=processingHeight) {
 const blob = await png(new Uint8ClampedArray(width*height*4).fill(value),width,height)
 return Buffer.from(await blob.arrayBuffer()).toString('base64')
}
const one = await solid(77), two = await solid(222)
fixture = ({width,height,n_iter,batch_size,inpaint_full_res}) => {
 assert.deepEqual([width,height],[processingWidth,processingHeight])
 assert.ok(width*height <= PROCESSING_BUDGET && width*height > 1_100_000)
 assert.equal(n_iter,2)
 assert.equal(batch_size,1)
 assert.equal(inpaint_full_res,false)
 return { images:[one,two], info:{index_of_first_image:0,all_seeds:[0,987]} }
}
await generate()
assert.equal(control('review').hidden,false,control('job').textContent)
assert.match(control('reported').textContent,/Reported seed: 0/)
choose(1)
assert.match(control('reported').textContent,/Reported seed: 987 .*Requested seed: 123/)
assert.equal(byId('save').disabled,true)
control('apply').click()
assert.equal(calls,1)
control('view-result').click()
const output = await exported('save')
assert.deepEqual([output.w,output.h],[w,h])
const center = (43*w+65)*4
assert.deepEqual([...output.data.slice(center,center+4)],[222,222,222,222])
let outside = 0
for(let k=0;k<base.length;k+=4) if (!mask.data[k]) {
 outside++
 assert.deepEqual(output.data.subarray(k,k+4),base.subarray(k,k+4))
}
console.log('Editor handlers: painted mask, applied second seed 987, exported 131x87 PNG, 0 changed of',outside,'outside pixels.')

byId('target').click()
assert.deepEqual((await exported('saveCanvas')).data,output.data)
choose(0)
control('apply').click()
assert.equal((await exported('save')).data[center],77)
choose(1)
control('apply').click()
assert.deepEqual((await exported('save')).data,output.data)
assert.equal(calls,1)

fixture = async ({init_images}) => {
 const sent=decodePNG(Uint8Array.from(Buffer.from(init_images[0].split(',').at(-1),'base64')).buffer)
 const index=(Math.floor(sent.h/2)*sent.w+Math.floor(sent.w/2))*4
 assert.deepEqual([...sent.data.subarray(index,index+4)],[222,222,222,222])
 return {images:[one,await solid(19,64)],info:{index_of_first_image:0,all_seeds:[187]}}
}
await generate()
assert.match(control('warnings').textContent,/Ambiguous/)
assert.match(control('reported').textContent,/Reported seed: Unknown/)
assert.match(control('count').textContent,/Shortfall: 1 of 2/)
assert.match(control('warnings').textContent,/rejected/)
assert.equal(control('picker').children.length,1)
assert.deepEqual((await exported('save')).data,output.data)
choose(0)
byId('amount').oninput({target:{value:3}})
control('apply').click()
assert.match(control('job').textContent,/changed/)
assert.equal((await exported('save')).data[center],222)
fixture = () => ({ images:[one], info:{ seed:42 } })
await generate()
assert.match(control('reported').textContent,/Reported seed: 42/)
control('apply').click()
assert.equal((await exported('save')).data[center],77)
fixture = () => ({ images:[one,'broken',two], info:{ index_of_first_image:1 } })
await generate()
assert.equal(control('picker').children.length,1)
assert.match(control('warnings').textContent,/Candidate 1 rejected/)
byId('qundo').click()
control('apply').click()
assert.match(control('job').textContent,/changed/)
console.log('Unknown provenance, dimensions, stale feather/mask, single image, invalid PNG and grid checks passed.')

byId('qredo').click()
await generate()
choose(0)
byId('target').click()
const acceptedTarget=(await exported('saveCanvas')).data
const replacement = byId('files').children[2].querySelector('input')
replacement.files = [new File([await png(base,w,h)], 'manual.png')]
await replacement.onchange()
control('apply').click()
assert.match(control('job').textContent,/changed/)
const currentMask=(await exported('saveMask')).data
assert.deepEqual((await exported('save')).data,blend({data:acceptedTarget,w,h,amount:3,mask:Uint8Array.from({length:w*h},(_,i)=>currentMask[i*4]?1:0)},{data:base}))
fixture = () => {
 byId('qundo').click()
 return { images:[one] }
}
await generate()
assert.match(control('job').textContent,/changed/)
assert.equal(control('review').hidden,true)
console.log('Manual candidate replacement and mask change during generation rejected stale results.')

const thin = {w:2000,h:4,data:new Uint8ClampedArray(32000).fill(15),mask:new Uint8Array(8000).fill(1),amount:16}
const frame = prepareRegion(thin,thin.data,'standard',0,16,'whole')
assert.equal(frame.height,64)
assert.ok(frame.content.h <= 5)
assert.equal(frame.guide[0],0)
assert.equal(frame.guide[(frame.content.y*frame.width)*4],255)
assert.equal(frame.image.at(-1),15)
const finished = { w:frame.width,h:frame.height,data:new Uint8ClampedArray(frame.image.length).fill(0) }
for(let y=frame.content.y;y<frame.content.y+frame.content.h;y++){
 const start = y*frame.width*4
 finished.data.fill(143,start,start+frame.width*4)
}
const remapped = mergeRegion(thin,null,frame,finished)
assert.equal(remapped.data[0],143)
assert.equal(remapped.data.at(-1),143)
assert.deepEqual(blend(thin,remapped),remapped.data)

const guided = {w:64,h:64,data:new Uint8ClampedArray(64*64*4).fill(127),mask:new Uint8Array(64*64),sketch:new Uint32Array(64*64)}
guided.mask[400] = 1
guided.sketch[400] = 0xffff0000 // Opaque red ink, encoded as ARGB.
guided.sketch[401] = 0xffff0000 // Unselected ink stays out of the submitted frame.
const prepare = content => prepareRegion(guided,guided.data,'standard',0,16,'whole',content)
const originalFrame = prepare()
const sketched = prepare({kind:'sketch',opacity:.5})
const noise = {kind:'noise',amount:.5,opacity:.5,seed:123}
const noisy = prepare(noise)
const combined = prepare({...noise,kind:'sketch-noise',sketchOpacity:.5})
assert.notDeepEqual(combined.image,noisy.image)
assert.notDeepEqual(combined.image,sketched.image)
assert.deepEqual(prepare({...noise,kind:'sketch-noise',amount:0,sketchOpacity:.5}).image,sketched.image)
assert.deepEqual(noisy.image,prepare(noise).image)
assert.deepEqual(prepare({...noise,opacity:0}).image,originalFrame.image)
assert.deepEqual(prepare({...noise,amount:0}).image,originalFrame.image)
assert.notDeepEqual(prepare({...noise,opacity:1}).image,noisy.image)
assert.notDeepEqual(prepare({...noise,amount:1}).image,noisy.image)
const k = sketched.guide.findIndex((value,index)=>index%4===0 && value===255)
assert.ok(k >= 0)
assert.ok(sketched.image[k] > originalFrame.image[k] && sketched.image[k+1] < originalFrame.image[k+1])
for (let i=0;i<originalFrame.image.length;i+=4) {
 if (originalFrame.guide[i]) continue
 assert.deepEqual(sketched.image.subarray(i,i+4),originalFrame.image.subarray(i,i+4))
 assert.deepEqual(noisy.image.subarray(i,i+4),originalFrame.image.subarray(i,i+4))
 assert.deepEqual(combined.image.subarray(i,i+4),originalFrame.image.subarray(i,i+4))
}

const protectedTarget={...guided,data:Uint8ClampedArray.from(guided.data,(_,i)=>(i+111)%256)}
protectedTarget.mask[800]=1
const reverse=prepareRegion(protectedTarget,protectedTarget.data,'standard',0,16,'whole',undefined,100,'unmasked')
const guidePixel=i=>reverse.guide[(Math.floor((Math.floor(i/64)+.5)*reverse.height/64)*reverse.width+Math.floor((i%64+.5)*reverse.width/64))*4]
assert.equal(guidePixel(400),0)
assert.equal(guidePixel(401),255)
const allChanged={w:reverse.width,h:reverse.height,data:new Uint8ClampedArray(reverse.image.length).fill(222)}
const reversed=mergeRegion(protectedTarget,null,reverse,allChanged)
const reverseExport=decodePNG(await (await png(blend(protectedTarget,reversed),reversed.w,reversed.h)).arrayBuffer())
assert.deepEqual([reverseExport.w,reverseExport.h],[64,64])
for(let i=0;i<protectedTarget.mask.length;i++){
 const k=i*4
 if(protectedTarget.mask[i])assert.deepEqual(reverseExport.data.subarray(k,k+4),protectedTarget.data.subarray(k,k+4))
 else assert.deepEqual([...reverseExport.data.subarray(k,k+4)],[222,222,222,222])
}

const tiny={w:3,h:2,data:Uint8ClampedArray.from({length:24},(_,i)=>i)}
tiny.data[3]=0
const widened=extendCanvas(tiny,{left:1,right:0,top:0,bottom:1,overlap:1})
assert.deepEqual([widened.w,widened.h],[4,3])
assert.deepEqual([...widened.mask],[1,1,0,0,1,1,1,1,1,1,1,1])
for(let y=0;y<tiny.h;y++){
 const start=(y*widened.w+1)*4
 assert.deepEqual(widened.data.subarray(start,start+tiny.w*4),tiny.data.subarray(y*tiny.w*4,(y+1)*tiny.w*4))
}

const brushState = {w:41,h:41,mask:new Uint8Array(41*41).fill(1),sketch:new Uint32Array(41*41)}
const at = (x,y) => y*brushState.w+x
brushState.mask[at(21,20)] = 0
const point = {x:20,y:20}
const brush = {tool:'solid',size:20,softness:1,color:0xe84822,erase:false}
strokeSketch(brushState,point,point,brush)
assert.equal(brushState.sketch[at(20,20)]>>>24,255)
assert.ok(brushState.sketch[at(28,20)]>>>24 > 0 && brushState.sketch[at(28,20)]>>>24 < 128)
assert.equal(brushState.sketch[at(21,20)],0)
assert.equal(brushState.sketch[at(35,20)],0)
strokeSketch(brushState,point,{x:35,y:20},{...brush,tool:'smudge',color:0})
assert.ok(brushState.sketch[at(33,20)]>>>24 > 0)
assert.equal(brushState.sketch[at(21,20)],0)
const painted = brushState.sketch.slice()
brushState.sketch.fill(0)
let randomSeed=1729
const random = () => ((randomSeed=(Math.imul(randomSeed,1664525)+1013904223)>>>0)/2**32)
strokeSketch(brushState,point,point,{...brush,tool:'spray',softness:0},random)
const specks=brushState.sketch.filter(Boolean).length
assert.ok(specks>0 && specks<painted.filter(Boolean).length)
assert.equal(brushState.sketch[at(21,20)],0)

brushState.sketch.fill(0)
const translucent={...brush,opacity:.5,strokeCoverage:new Map()}
const lightPen={...point,pressure:.25}
const firmPen={...point,pressure:1}
strokeSketch(brushState,lightPen,lightPen,translucent)
assert.equal(brushState.sketch[at(20,20)]>>>24,32)
strokeSketch(brushState,lightPen,firmPen,translucent)
strokeSketch(brushState,firmPen,firmPen,translucent)
assert.equal(brushState.sketch[at(20,20)]>>>24,128)
assert.equal(brushState.sketch[at(21,20)],0)
strokeSketch(brushState,point,point,{...translucent,strokeCoverage:new Map()})
assert.equal(brushState.sketch[at(20,20)]>>>24,192)

const flat = {w:2048,h:64,data:new Uint8ClampedArray(2048*64*4).fill(127),mask:new Uint8Array(2048*64).fill(1)}
const gaussian = prepareRegion(flat,flat.data,'standard',0,16,'whole',{...noise,amount:.1,opacity:1})
let sum=0,squares=0,tails=0
for(let i=0;i<gaussian.image.length;i+=4){
 const delta=gaussian.image[i]-127
 sum+=delta
 squares+=delta*delta
 if(Math.abs(delta)>=45)tails++
}
const size=flat.mask.length
assert.ok(Math.abs(sum/size)<1)
assert.ok(Math.sqrt(squares/size)>24 && Math.sqrt(squares/size)<27)
assert.ok(tails>size*.06 && tails<size*.1)
