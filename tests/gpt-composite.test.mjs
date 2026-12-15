import assert from 'node:assert/strict'
import {growMaskWithin,placeCrop,solidMaskBackdrop} from '../editor/pixels.js'

const w=16,h=16,region={x:0,y:0,w,h}
const mask=new Uint8Array(w*h)
mask[8*w+8]=1
const base=new Uint8ClampedArray(w*h*4).fill(255)
const set=(pixels,x,y,rgba)=>pixels.set(rgba,(y*w+x)*4)
set(base,8,8,[30,30,30,255])
set(base,7,8,[12,34,56,255])
set(base,4,5,[11,22,33,70])
const target={w,h,data:base,mask}
assert.deepEqual(solidMaskBackdrop(target,region),[255,255,255])
const candidate=new Uint8ClampedArray(w*h*4)
set(candidate,9,8,[160,80,40,255])
set(candidate,9,9,[0,0,0,128])
const expanded=growMaskWithin(mask,w,region,1)
const output=placeCrop({...target,mask:expanded},region,{w,h,data:candidate},
 {alpha:'fill',color:[255,255,255],cleanupMask:mask}).data
const pixel=(x,y)=>[...output.subarray((y*w+x)*4,(y*w+x+1)*4)]
assert.deepEqual(pixel(8,8),[255,255,255,255])
assert.deepEqual(pixel(7,8),[12,34,56,255])
assert.deepEqual(pixel(9,8),[160,80,40,255])
assert.deepEqual(pixel(9,9),[127,127,127,255])
const background=new Uint8ClampedArray(base)
set(background,8,8,[113,98,76,255])
set(background,7,8,[99,100,101,255])
const withPlate=placeCrop({...target,mask:expanded},region,{w,h,data:candidate},
 {alpha:'plate',cleanupMask:mask,plate:{w,h,data:background}}).data
assert.deepEqual([...withPlate.subarray((8*w+8)*4,(8*w+9)*4)],[113,98,76,255])
assert.deepEqual([...withPlate.subarray((8*w+7)*4,(8*w+8)*4)],[12,34,56,255])
const protectedPixels=new Uint8Array(mask.length)
protectedPixels[8*w+8]=1
protectedPixels[8*w+9]=1
const preserved=placeCrop({...target,mask:expanded},region,{w,h,data:candidate},
 {alpha:'fill',cleanupMask:mask,protectedPixels}).data
assert.deepEqual([...preserved.subarray((8*w+8)*4,(8*w+9)*4)],[30,30,30,255])
assert.deepEqual([...preserved.subarray((8*w+9)*4,(8*w+10)*4)],[255,255,255,255])
for(let index=0;index<expanded.length;index++){
 if(!expanded[index])assert.deepEqual(output.subarray(index*4,index*4+4),base.subarray(index*4,index*4+4))
}
