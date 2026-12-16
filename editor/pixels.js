// Pure pixel operations. The two-pass distance field is zero outside the binary mask.
export function distances({mask,w,h}){
 let d=new Float32Array(mask.length),q=Math.SQRT2
 for(let i=0;i<d.length;i++)if(mask[i]){
  let x=i%w
  d[i]=!x||x===w-1||i<w||i>=d.length-w?1:Math.min(d[i-1]+1,d[i-w]+1,d[i-w-1]+q,d[i-w+1]+q)
 }
 for(let i=d.length-w-2;i>w;i--)if(d[i]>1)d[i]=Math.min(d[i],d[i+1]+1,d[i+w]+1,d[i+w-1]+q,d[i+w+1]+q)
 return d
}
export function inpaintMask(mask,mode){
 return mode==='unmasked'?mask.map(value=>Number(!value)):mask
}
export function blend(a,b){
 let out=a.data.slice(),f=b.composited?0:a.amount
 if(f&&!a.dist)a.dist=distances(a)
 const inverted=b.maskMode==='unmasked'
 for(let i=0;i<a.mask.length;i++)if(Boolean(a.mask[i])!==inverted){
  let t=f?Math.min(1,a.dist[i]/(f+1)):1,k=i*4
  let u=(1-t)*a.data[k+3],v=t*b.data[k+3]
  for(let j=k;j<k+3;j++)out[j]=u+v?(u*a.data[j]+v*b.data[j])/(u+v):a.data[j]*(1-t)+b.data[j]*t
  out[k+3]=u+v
 }
 return out
}
export function bounds({mask,w,h,amount:p}){
 let l=w,r=-1,t=h,b=-1
 for(let i=0;i<mask.length;i++)if(mask[i]){
  let x=i%w,y=Math.floor(i/w)
  l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)
 }
 if(r<0)return null
 let x=Math.max(0,l-p),y=Math.max(0,t-p)
 return {x,y,w:Math.min(w,r+1+p)-x,h:Math.min(h,b+1+p)-y}
}
export function crop(a,{x,y,w,h}){
 let out=new Uint8ClampedArray(w*h*4)
 for(let j=0;j<h;j++){let start=((j+y)*a.w+x)*4;out.set(a.data.subarray(start,start+w*4),j*w*4)}
 return out
}

export function placeCrop(target, region, image, {x=0,y=0,scale=1,alpha='keep',color=[255,255,255],cleanupMask=target.mask,plate,protectedPixels}={}){
 const data=target.data.slice(),frame={x:0,y:0,w:image.w,h:image.h}
 for(let row=0;row<region.h;row++){
  const sy=(row+.5-y)/scale
  if(sy<0||sy>=image.h)continue
  for(let col=0;col<region.w;col++){
   const sx=(col+.5-x)/scale, index=(region.y+row)*target.w+region.x+col
   if(sx<0||sx>=image.w||!target.mask[index]||protectedPixels?.[index])continue
   const k=index*4
   sample(image.data,image.w,frame,sx,sy,data,k,true)
   if(alpha==='keep'||data[k+3]===255)continue
   const fill=alpha==='fill'&&cleanupMask[index]
   const backdrop=alpha==='plate'&&cleanupMask[index]?plate.data:target.data
   const foreground=data[k+3], background=(1-foreground/255)*(fill?255:backdrop[k+3])
   const opacity=foreground+background
   if(opacity===0){data.set(backdrop.subarray(k,k+4),k);continue}
   for(let c=0;c<3;c++)data[k+c]=(data[k+c]*foreground+(fill?color[c]:backdrop[k+c])*background)/opacity
   data[k+3]=opacity
  }
 }
 return {w:target.w,h:target.h,data}
}

export function renderReviewLayer(image,sketch,hidden){
 if(!sketch&&!hidden)return image
 const data=image.data.slice()
 for(let i=0;i<image.w*image.h;i++){
  const k=i*4
  const ink=sketch?.[i]
  if(hidden?.[i]){data[k+3]=0;continue}
  if(!ink)continue
  const foreground=ink>>>24,background=data[k+3]*(1-foreground/255),alpha=foreground+background
  for(let c=0;c<3;c++)data[k+c]=(((ink>>>((2-c)*8))&255)*foreground+data[k+c]*background)/alpha
  data[k+3]=alpha
 }
 return {...image,data}
}

export function growMaskWithin(mask,width,{x,y,w,h},radius){
 if(!radius)return mask
 const horizontal=new Uint8Array(w*h),result=mask.slice()
 for(let row=0;row<h;row++){
  let count=0
  const start=(y+row)*width+x
  for(let col=0;col<Math.min(radius,w);col++)count+=mask[start+col]
  for(let col=0;col<w;col++){
   if(col+radius<w)count+=mask[start+col+radius]
   horizontal[row*w+col]=Number(count>0)
   if(col>=radius)count-=mask[start+col-radius]
  }
 }
 for(let col=0;col<w;col++){
  let count=0
  for(let row=0;row<Math.min(radius,h);row++)count+=horizontal[row*w+col]
  for(let row=0;row<h;row++){
   if(row+radius<h)count+=horizontal[(row+radius)*w+col]
   result[(y+row)*width+x+col]=Number(count>0)
   if(row>=radius)count-=horizontal[(row-radius)*w+col]
  }
 }
 return result
}

export function solidMaskBackdrop(target,{x,y,w,h}){
 const colors=new Map()
 let total=0,opaque=0
 function take(col,row){
  const index=(y+row)*target.w+x+col
  if(target.mask[index])return
  total++
  const k=index*4
  if(target.data[k+3]!==255)return
  opaque++
  const [r,g,b]=target.data.subarray(k,k+3)
  const key=(r>>4)*256+(g>>4)*16+(b>>4)
  const sums=colors.get(key)??[0,0,0,0]
  sums[0]++;sums[1]+=r;sums[2]+=g;sums[3]+=b
  colors.set(key,sums)
 }
 for(let col=0;col<w;col++){take(col,0);if(h>1)take(col,h-1)}
 for(let row=1;row<h-1;row++){take(0,row);if(w>1)take(w-1,row)}
 if(total<32||opaque<total*.95)return null
 for(const [count,...rgb] of colors.values()){
  if(count>=total*.9)return rgb.map(sum=>Math.round(sum/count))
 }
 return null
}

export function inpaintGeometry(target, mode, padding, seamWidth, area = 'masked', percent = 100, maskMode = 'masked') {
 const { w, h } = target
 const mask=inpaintMask(target.mask,maskMode)
 let editable = mask
 if (mode === 'seam') {
  const distance = distances({...target,mask})
  editable = mask.map((selected, i) => Number(selected && distance[i] <= seamWidth))
 }
 const maskedRegion = bounds({ mask: editable, w, h, amount: padding })
 if (!maskedRegion) return null
 const region = area === 'whole' ? { x: 0, y: 0, w, h } : maskedRegion
 return { region, editable, ...processingSize(region,percent) }
}

export function prepareRegion(target, source, mode, padding, seamWidth, area = 'masked', startingContent, percent = 100, maskMode = 'masked') {
 const geometry = inpaintGeometry(target,mode,padding,seamWidth,area,percent,maskMode)
 if (!geometry) throw Error(maskMode==='unmasked'?'Leave some pixels outside the protected mask.':'Paint a target mask before generating.')
 const { region, editable, width, height } = geometry
 const w = target.w
 const adjusted = startingContent && prepareStartingContent(source,editable,target.sketch,startingContent)

 // Extremely thin selections need edge padding to meet Neo's minimum size.
 const content = {
  w: width === 64 ? Math.min(width, Math.max(1, Math.round(height * region.w / region.h))) : width,
  h: height === 64 ? Math.min(height, Math.max(1, Math.round(width * region.h / region.w))) : height,
 }
 content.x = Math.floor((width - content.w) / 2)
 content.y = Math.floor((height - content.h) / 2)
 const image = new Uint8ClampedArray(width * height * 4)
 const guide = new Uint8ClampedArray(image.length)
 // Project every selected pixel's footprint so thin strokes survive reduction.
 for (let y = 0; y < region.h; y++) {
  for (let x = 0; x < region.w; x++) {
   if (!editable[(region.y + y) * w + region.x + x]) continue
   for (let v = Math.floor(y * content.h / region.h); v < (y + 1) * content.h / region.h; v++) {
    for (let u = Math.floor(x * content.w / region.w); u < (x + 1) * content.w / region.w; u++) {
     const k = ((v + content.y) * width + u + content.x) * 4
     guide[k] = guide[k + 1] = guide[k + 2] = 255
    }
   }
  }
 }
 for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
   const k = (y * width + x) * 4
   sample(guide[k] && adjusted ? adjusted : source, w, region,
    (x - content.x + .5) * region.w / content.w,
    (y - content.y + .5) * region.h / content.h, image, k)
   guide[k + 3] = 255
  }
 }
 // Neo composites over the submitted image for both Patchbrush area modes.
 return { region, editable, width, height, content, image, guide, composited: true, maskMode }
}

export function paintSketchPixel(out, offset, ink, opacity) {
 const coverage = ((ink >>> 24)/255)*opacity
 for (let channel = 0; channel < 3; channel++) {
  const color = (ink >>> ((2 - channel) * 8)) & 255
  out[offset + channel] += (color - out[offset + channel]) * coverage
 }
}

function mixInk(from,to,a,b) {
 const alpha = a+b
 const rounded = Math.round(alpha*255)
 if (!rounded) return 0
 let result = rounded << 24
 for (let shift=16;shift>=0;shift-=8) {
  const color = Math.round(((from >>> shift & 255)*a+(to >>> shift & 255)*b)/alpha)
  result |= color << shift
 }
 return result >>> 0
}

function brushDab({sketch,mask,w,h}, {x,y,radius,softness,color,erase,smudge,opacity=1,strokeCoverage}, dx=0, dy=0) {
 const left = Math.max(0,Math.ceil(x-radius))
 const right = Math.min(w-1,Math.floor(x+radius))
 const top = Math.max(0,Math.ceil(y-radius))
 const bottom = Math.min(h-1,Math.floor(y+radius))
 // Walk against the drag so the source of a smudge has not been overwritten by this dab.
 const stepX = dx > 0 ? -1 : 1
 const stepY = dy > 0 ? -1 : 1
 for (let py = stepY > 0 ? top : bottom; py >= top && py <= bottom; py += stepY) {
  for (let px = stepX > 0 ? left : right; px >= left && px <= right; px += stepX) {
   const i = py*w+px
   if (!mask[i]) continue
   const distance = Math.hypot(px-x,py-y)
   if (distance >= radius) continue
   const edge = softness ? Math.min(1,(radius-distance)/(radius*softness)) : 1
   const coverage = opacity*edge*edge*(3-2*edge)
   if(!coverage)continue
   let old = sketch[i]
   if(strokeCoverage){
    const prior=strokeCoverage.get(i)
    if(prior&&prior.coverage>=coverage)continue
    old=prior?.ink??old
    strokeCoverage.set(i,{coverage,ink:old})
   }
   const alpha = (old >>> 24)/255
   if (erase) {
    sketch[i] = mixInk(old,0,alpha*(1-coverage),0)
   } else if (smudge) {
    const sx = px-dx, sy = py-dy
    const source = sy*w+sx
    if (sx < 0 || sx >= w || sy < 0 || sy >= h || !mask[source] || !sketch[source]) continue
    const carried = sketch[source]
    const amount = coverage*.6
    sketch[i] = mixInk(old,carried,alpha*(1-amount),((carried >>> 24)/255)*amount)
   } else {
    sketch[i] = mixInk(old,color,alpha*(1-coverage),coverage)
   }
  }
 }
}

export function strokeSketch(state, from, to, brush, random = Math.random) {
 const {size,softness,color,erase,tool,opacity:brushOpacity=1,strokeCoverage} = brush
 const startPressure=from.pressure??1,endPressure=to.pressure??1
 const radius = size/2
 const length = Math.hypot(to.x-from.x,to.y-from.y)
 const smudge = tool === 'smudge' && !erase
 if (smudge && !length) return
 const count = Math.max(1,Math.ceil(length/Math.max(1,radius/4)))
 let previous = from
 for (let i=1;i<=count;i++) {
  const opacity=brushOpacity*(startPressure+(endPressure-startPressure)*i/count)
  const point = {x:Math.round(from.x+(to.x-from.x)*i/count),y:Math.round(from.y+(to.y-from.y)*i/count)}
  if (tool === 'spray' && !erase) {
   const dots = Math.max(1,Math.ceil(size/5))
   for (let dot=0;dot<dots;dot++) {
    const angle = random()*2*Math.PI
    const distance = radius*Math.sqrt(random())
    if (softness && random() > Math.min(1,(1-distance/radius)/softness)) continue
    brushDab(state,{
     x:Math.round(point.x+Math.cos(angle)*distance), y:Math.round(point.y+Math.sin(angle)*distance),
     radius:Math.max(.75,Math.min(2.5,size/30)), softness, color, opacity,
    })
   }
  } else {
   brushDab(state,{...point,radius,softness,color,erase,smudge,opacity,strokeCoverage:smudge?undefined:strokeCoverage},point.x-previous.x,point.y-previous.y)
  }
  previous=point
 }
}

function prepareStartingContent(source, editable, sketch, {kind, amount, opacity, seed, sketchOpacity}) {
 const data = source.slice()
 const useSketch = kind !== 'noise'
 const useNoise = kind !== 'sketch'
 let hasInk = false
 for (let i = 0; i < editable.length; i++) {
  if (!editable[i]) continue
  const offset = 4*i
  if (useSketch) {
   const ink = sketch?.[i]
   if (ink) {
    hasInk = true
    paintSketchPixel(data,offset,ink,useNoise?sketchOpacity:opacity)
   }
  }
  if (useNoise) {
   // Box–Muller transforms two coordinate-stable uniforms to Gaussian noise.
   const u = noiseUniform(i,seed)
   const v = noiseUniform(i,seed ^ 0x9e3779b9)
   const delta = Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v)*255*amount
   for (let channel = 0; channel < 3; channel++) {
    const original = data[offset + channel]
    const noisy = Math.max(0, Math.min(255, original + delta))
    data[offset + channel] += (noisy - original) * opacity
   }
  }
 }
 if (useSketch && !hasInk) throw Error('Generation not submitted. Masked content is set to use a sketch, but the editable area contains no sketch strokes. Draw in Sketch view or change Masked content to Original.')
 return data
}

function noiseUniform(index, seed) {
 let bits = Math.imul(index ^ seed, 0x45d9f3b)
 bits = Math.imul(bits ^ (bits >>> 16), 0x45d9f3b)
 return (((bits ^ (bits >>> 16)) >>> 0) + 1) / 4294967297
}

export const PROCESSING_BUDGET = Math.floor(1.1 * 1024 * 1024)
export const MIN_PROCESSING_PERCENT = 25
export const MAX_PROCESSING_PERCENT = 200
export const MAX_INPAINT_EDGE = 2048

export function processingSize({ w, h }, percent = 100) {
 const budget = Math.floor(PROCESSING_BUDGET * percent / 100)
 const scale = Math.min(Math.sqrt(budget / (w * h)), MAX_INPAINT_EDGE / Math.max(w, h))
 const align = n => Math.max(64, Math.floor(n / 8) * 8)
 return { width: align(w * scale), height: align(h * scale) }
}

// Bilinear sampling at pixel centers, clamped to the supplied rectangle.
function sample(src, stride, rect, x, y, out, k, premultiply=false) {
 x = Math.max(0, Math.min(rect.w - 1, x - .5))
 y = Math.max(0, Math.min(rect.h - 1, y - .5))
 const left = Math.floor(x), top = Math.floor(y)
 const a = ((rect.y + top) * stride + rect.x + left) * 4
 const b = left + 1 < rect.w ? a + 4 : a
 const row = top + 1 < rect.h ? stride * 4 : 0
 const dx = x - left, dy = y - top
 if(premultiply){
  const wa=(1-dx)*(1-dy)*src[a+3],wb=dx*(1-dy)*src[b+3]
  const wc=(1-dx)*dy*src[a+row+3],wd=dx*dy*src[b+row+3]
  const alpha=wa+wb+wc+wd
  for(let c=0;c<3;c++)out[k+c]=alpha?(wa*src[a+c]+wb*src[b+c]+wc*src[a+row+c]+wd*src[b+row+c])/alpha:0
  out[k+3]=alpha
  return
 }
 for (let c = 0; c < 4; c++) {
  out[k+c] = (1-dy) * ((1-dx)*src[a+c] + dx*src[b+c]) +
             dy * ((1-dx)*src[a+row+c] + dx*src[b+row+c])
 }
}

function validateFrame({width, height}, generated) {
 if (generated.w !== width || generated.h !== height || generated.data.length !== width * height * 4) {
  throw Error('Forge returned ' + generated.w + ' × ' + generated.h + '. Expected ' + width + ' × ' + height + '.')
 }
}

export function mergeRegion(target, previous, job, generated) {
 validateFrame(job, generated)
 const { region, editable, width, height, maskMode } = job
 const inverted=maskMode==='unmasked'
 const frame = job.content ?? { x: 0, y: 0, w: width, h: height }
 const data = target.data.slice()
 if (previous) {
  const source = job.composited ? blend(target, previous) : previous.data
  for (let i = 0; i < target.mask.length; i++) {
   if (Boolean(target.mask[i])!==inverted) data.set(source.subarray(i * 4, i * 4 + 4), i * 4)
  }
 }
 for (let y = 0; y < region.h; y++) {
  for (let x = 0; x < region.w; x++) {
   const i = (region.y + y) * target.w + region.x + x
   if (Boolean(target.mask[i])===inverted || !editable[i]) continue
   sample(generated.data, width, frame, (x + .5) * frame.w / region.w, (y + .5) * frame.h / region.h, data, i * 4)
  }
 }
 const result = { w: target.w, h: target.h, data }
 if(inverted)result.maskMode=maskMode
 // Use Neo's finished pixels without feathering them a second time.
 if (job.composited) result.composited = true
 return result
}

export function extensionGeometry(source,{left,top,right,bottom,overlap}){
 const sizes=[left,top,right,bottom,overlap]
 if(!source?.data||!sizes.every(value=>Number.isInteger(value)&&value>=0&&value<=4096)||
    left+top+right+bottom===0)return null
 const w=source.w+left+right,h=source.h+top+bottom
 if(w>16384||h>16384||w*h>32_000_000)return null
 return {w,h,left,top,right,bottom,overlap}
}

export function extendCanvas(source,geometry){
 const checked=extensionGeometry(source,geometry)
 if(!checked)throw Error('Choose valid canvas extensions within the image size limit.')
 const {w,h,left,top,right,bottom,overlap}=checked
 const data=new Uint8ClampedArray(w*h*4),mask=new Uint8Array(w*h)
 for(let y=0;y<h;y++){
  const sy=y-top
  const row=Math.min(source.h-1,Math.max(0,sy))*source.w
  for(let x=0;x<w;x++){
   const sx=x-left,index=y*w+x
   const from=(row+Math.min(source.w-1,Math.max(0,sx)))*4
   const to=index*4
   for(let channel=0;channel<4;channel++)data[to+channel]=source.data[from+channel]
   mask[index]=Number(sx<0||sx>=source.w||sy<0||sy>=source.h||
    (left>0&&sx<overlap)||(right>0&&sx>=source.w-overlap)||
    (top>0&&sy<overlap)||(bottom>0&&sy>=source.h-overlap))
  }
 }
 return {w,h,data,mask}
}

export function polygonMask({ mask, w, h }, points, operation) {
 const next = operation === 'replace' ? new Uint8Array(mask.length) : mask.slice()
 const polygon = points.map(({ x, y }) => ({ x: x*w, y: y*h }))
 const top = Math.max(0, Math.floor(Math.min(...polygon.map(point => point.y))))
 const bottom = Math.min(h, Math.ceil(Math.max(...polygon.map(point => point.y))))
 for (let y = top; y < bottom; y++) {
  const crossings = []
  const center = y + .5
  for (let i = 0; i < polygon.length; i++) {
   const a = polygon[i], b = polygon[(i+1) % polygon.length]
   if ((a.y > center) === (b.y > center)) continue
   crossings.push(a.x + (center-a.y)*(b.x-a.x)/(b.y-a.y))
  }
  crossings.sort((a,b) => a-b)
  for (let i = 0; i+1 < crossings.length; i += 2) {
   const start = Math.max(0, Math.ceil(crossings[i]-.5))
   const end = Math.min(w, Math.ceil(crossings[i+1]-.5))
   if (start < end) next.fill(operation === 'subtract' ? 0 : 1, y*w+start, y*w+end)
  }
 }
 return next
}
