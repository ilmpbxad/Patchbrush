import { UPNG } from './upng.js'

// Forge samples must be complete before passing them to the permissive decoder.
export function validateCompletedPNG(bytes, width, height) {
 if(bytes.length<45||bytes.subarray(0,8).join()!=='137,80,78,71,13,10,26,10')throw Error('Incomplete or invalid PNG.')
 let dimensions
 const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
 let hasPixels = false
 for (let offset = 8; offset + 12 <= bytes.length;) {
  const length = view.getUint32(offset)
  const type = view.getUint32(offset + 4)
  const end = offset + 12 + length
  if (end > bytes.length || (UPNG.crc.crc(bytes,offset+4,length+4) >>> 0) !== view.getUint32(end-4)) break
  if (offset === 8) {
   if (type !== 0x49484452 || length !== 13) break // IHDR
   const w = view.getUint32(16), h = view.getUint32(20)
   dimensions={w,h}
   if (width!==undefined&&(width !== w || height !== h)) throw Error('Forge returned ' + w + ' × ' + h + '. Expected ' + width + ' × ' + height + '.')
  }
  if (type === 0x49444154 && length) hasPixels = true // IDAT
  if (type === 0x49454e44) { // IEND
   if (length || !hasPixels || end !== bytes.length) break
   return dimensions
  }
  offset = end
 }
 throw Error('Incomplete or invalid PNG.')
}

export function decodeCompletedPNG(bytes,width,height){
 validateCompletedPNG(bytes,width,height)
 return decodePNG(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length))
}

export function decodePNG(raw) {
 if (raw.byteLength < 45 || new Uint8Array(raw, 0, 8).join() !== '137,80,78,71,13,10,26,10') {
  throw Error('Choose a valid PNG file.')
 }
 const image = UPNG.decode(raw)
 const { width: w, height: h } = image
 if (image.tabs.acTL || !w || !h) throw Error('Choose a still PNG.')
 const data = new Uint8ClampedArray(UPNG.toRGBA8(image)[0])
 if (data.length !== w * h * 4) throw Error('Invalid PNG.')
 return { w, h, data }
}

// PNG boundary. Retain straight RGBA bytes independently of canvas compositing.
export async function png(data,w,h,parameters){
 function chunk(name,bytes){
  let a=new Uint8Array(bytes.length+12),v=new DataView(a.buffer)
  v.setUint32(0,bytes.length);a.set(new TextEncoder().encode(name),4);a.set(bytes,8)
  v.setUint32(a.length-4,UPNG.crc.crc(a,4,a.length-8));return a
 }
 let header=new Uint8Array(13),v=new DataView(header.buffer)
 v.setUint32(0,w);v.setUint32(4,h);header.set([8,6],8)
 let rows=new Uint8Array((4*w+1)*h)
 for(let y=0;y<h;y++)rows.set(data.subarray(y*w*4,(y+1)*w*4),y*(4*w+1)+1)
 let stream=new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'))
 const metadata=parameters?chunk('iTXt',new TextEncoder().encode('parameters\0\0\0\0\0'+parameters)):null
 return new Blob([new Uint8Array([137,80,78,71,13,10,26,10]),chunk('IHDR',header),...(metadata?[metadata]:[]),chunk('IDAT',new Uint8Array(await new Response(stream).arrayBuffer())),chunk('IEND',[])],{type:'image/png'})
}
