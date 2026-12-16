// Standalone offline test. Substitute HTTP and chat modules before loading the route.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { Readable } from 'node:stream'
import { generateResult } from '../providers/forge.mjs'
import { mergeRegion } from '../editor/pixels.js'

const hooks = registerHooks({
 load(url, context, next) {
  if (url === 'node:http') return {
   shortCircuit: true, format: 'module',
   source: 'export function createServer(handler) { globalThis.route = handler; return { on() {}, listen() {} } }',
  }
  if (url.endsWith('/providers/assistant.mjs')) return { shortCircuit: true, format: 'module', source: '' }
  return next(url, context)
 },
})
process.env.PATCHBRUSH_PORT = '7870'
await import('../server.mjs')
hooks.deregister()

const settings = {
 prompt: 'requested', negative: '', checkpoint: '', sampler: 'test', scheduler: 'test',
 steps: '8', cfg: '5', distilledCfg: '1', seed: '-1', denoise: '0.5', blur: '1', fill: '0',
}
const job = {
 id: 'a'.repeat(36), width: 64, height: 64, image: 'iVBORw0KGgo', mask: 'iVBORw0KGgo', settings,
}
async function post(action, expectedStatus = 200) {
 const request = Readable.from([Buffer.from(JSON.stringify(job))])
 request.method = 'POST'
 request.url = '/api/forge/' + action
 request.headers = { host: '127.0.0.1:7870', origin: 'http://127.0.0.1:7870', 'content-type': 'application/json' }
 let status, body
 await globalThis.route(request, {
  writeHead(code) { status = code },
  end(json) { body = JSON.parse(json) },
 })
 assert.equal(status, expectedStatus, JSON.stringify(body))
 return body
}

let fixture = {
 images: ['one', 'two'], parameters: { seed: -1 }, extension: { extra: true },
 info: JSON.stringify({
  index_of_first_image: 0, all_seeds: [0, 93], all_subseeds: [3, 4],
  all_prompts: ['a', 'b'], all_negative_prompts: ['', 'c'], infotexts: ['x', 'y'], steps: 12,
 }),
}
let sent
globalThis.fetch = async (address, options) => {
 const path = new URL(address).pathname
 if (path.endsWith('/progress')) return { ok: true, json: async () => ({ state: { job_count: 0 } }) }
 if (path.endsWith('/interrupt')) return { ok: true, json: async () => ({}) }
 assert.ok(path.endsWith('/img2img'))
 sent = JSON.parse(options.body)
 return { ok: true, json: async () => fixture }
}
for (const count of ['0','5','1.5','',null,true]) {
 settings.count = count
 await post('generate', 400)
 assert.equal(sent, undefined)
}
settings.count = '2'
const result = await post('generate')
assert.equal(sent.n_iter, 2)
assert.equal(sent.batch_size, 1)
assert.deepEqual(result.response, fixture)
assert.deepEqual(result.requested.settings, settings)
assert.equal(result.image, 'one')
assert.deepEqual(result.warnings, [])
assert.equal(result.candidates[0].effective.seed, 0)
assert.deepEqual(result.candidates[1].effective, { seed: 93, subseed: 4, prompt: 'b', negativePrompt: 'c' })

Object.assign(settings,{fill:'1',startingContent:'original-noise',noiseAmount:'35',noiseOpacity:'50'})
assert.equal((await post('generate')).requested.settings.startingContent,'original-noise')
assert.equal(sent.inpainting_fill,1)
settings.noiseOpacity = '101'
await post('generate',400)
Object.assign(settings,{startingContent:'original-sketch',sketchOpacity:'75'})
assert.equal((await post('generate')).requested.settings.startingContent,'original-sketch')
assert.equal(sent.inpainting_fill,1)
delete settings.startingContent
delete settings.noiseAmount
delete settings.noiseOpacity
delete settings.sketchOpacity
settings.fill = '0'

fixture = { images: ['grid', 'one', 'two'], info: {
 index_of_first_image: 1, seed: 17, infotexts: ['g', 'a', 'b'], all_prompts: ['short'],
} }
const grid = await generateResult(job)
assert.equal(grid.image, 'grid') // Preserve the legacy wire order.
assert.deepEqual(grid.candidates.map(c => c.effective.seed), [null, 17, null])
assert.equal(grid.candidates[1].infotext, 'a')
assert.equal(grid.candidates[1].effective.prompt, null)
assert.match(grid.warnings.join(), /all_prompts count/)

for (const info of [undefined, '{', [], { all_seeds: [42] }, { index_of_first_image: -1 },
 { index_of_first_image: 0, all_seeds: [-1, '42'] }, { index_of_first_image: 0, all_seeds: [77] }]) {
 fixture = { images: ['one', 'two'], info, parameters: { seed: 23 } }
 const value = await generateResult(job)
 assert.deepEqual(value.candidates.map(c => c.effective.seed), [null, null])
 assert.ok(value.warnings.length)
}
fixture = { images: ['only'], info: { seed: -1 } }
assert.equal((await generateResult(job)).candidates[0].effective.seed, null)

const pending = Promise.withResolvers()
const started = Promise.withResolvers()
fixture = pending.promise
const fetchFixture = globalThis.fetch
// Observe the in-flight request without opening a socket.
globalThis.fetch = async (address, options) => {
 if (address.endsWith('/img2img')) started.resolve()
 return fetchFixture(address, options)
}
const running = post('generate')
await started.promise
assert.deepEqual(await post('interrupt'), { cancelled: true })
pending.resolve({ images: ['late'] })
assert.deepEqual(await running, { cancelled: true })

const target = { w: 3, h: 1, data: new Uint8Array(12).fill(7), mask: [0, 1, 1] }
const crop = { width: 3, height: 1, region: { x: 0, y: 0, w: 3, h: 1 }, editable: [1, 1, 0] }
const generated = { w: 3, h: 1, data: new Uint8Array(12).fill(9) }
const output = mergeRegion(target, null, crop, generated)
assert.deepEqual(output, { w: 3, h: 1, data: Uint8Array.of(7,7,7,7, 9,9,9,9, 7,7,7,7) })
assert.throws(() => mergeRegion(target, null, crop, { ...generated, w: 2 }), /Expected/)
console.log('Offline Forge result, backend and compositor checks passed.')
