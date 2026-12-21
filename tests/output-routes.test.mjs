import assert from 'node:assert/strict'
import {matchOutputPath} from '../outputs.mjs'

const day='2026-01-01'
const name='120000-00000000-0000-4000-8000-000000000000-1.png'
for(const mode of ['inpaint','txt2img','img2img','extras','sunburst']){
 assert.deepEqual(matchOutputPath('/api/outputs/'+mode+'/'+day+'/'+name),[mode,day,name])
}
assert.equal(matchOutputPath('/api/outputs/unknown/'+day+'/'+name),null)
assert.equal(matchOutputPath('/api/outputs/sunburst/../'+name),null)
assert.equal(matchOutputPath('/api/outputs/sunburst/'+day+'/private.png'),null)
assert.deepEqual(matchOutputPath('/api/outputs/upscale-only/12.png'),['upscale-only',null,'12.png'])
assert.equal(matchOutputPath('/api/outputs/upscale-only/../12.png'),null)
