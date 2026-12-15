import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

// Exercise the editor's window handlers without loading canvas or network clients.
const ui = readFileSync(new URL('../editor/ui.js', import.meta.url), 'utf8')
function section(start, end) {
 const from = ui.indexOf(start), to = ui.indexOf(end, from)
 assert.ok(from >= 0 && to > from, start)
 return ui.slice(from, to)
}
const dialog = new EventTarget()
dialog.contains = target => target.inChat
const elements = { assistantDialog: dialog, shortcutGuide: {}, shortcutsButton: {}, assistantButton: {} }
const window = new EventTarget()
const calls = []
const ctx = {
 window, document: {}, $: id => elements[id], space:false, hand:false, stroke:null, drag:null,
 expanded:true, generation:{}, assistantSnapshot(){}, assistantApply(){}, drawingSketch:()=>false,
 connectAssistant: d => ({ open() { d.open = true; d.dispatchEvent(new Event('focusin')) } }),
}
for (const name of ['layout','fullscreen','panMode','screenState','undo','clearMask','fitView'])
 ctx[name] = () => calls.push(name)
runInNewContext([
 section('window.onkeydown', 'function applyMask'),
 section('const shortcutGuide=', 'let expanded='),
 section('function shortcuts(', 'function controlSections('),
 section('const assistant = connectAssistant', 'refresh()'),
].join('\n'), ctx)

function press(key, tagName='BUTTON', ctrlKey=false) {
 const event = new Event('keydown', {cancelable:true})
 Object.assign(event, {key, ctrlKey, code:key===' '?'Space':key})
 Object.defineProperty(event, 'target', {value:{tagName, inChat:dialog.open, matches:()=>false}})
 window.onkeydown(event)
 window.dispatchEvent(event)
 return event.defaultPrevented
}
assert.ok(press(' ', 'DIV') && ctx.space)
elements.assistantButton.onclick()
const held = ctx.space
calls.length = 0
const intercepted = []
for (const tag of ['TEXTAREA','BUTTON']) {
 for (const key of ['f','h','t','0','+',' ','Escape','z','x'])
  if (press(key, tag, ['z','x'].includes(key))) intercepted.push([tag,key])
}
const release = () => window.dispatchEvent(Object.assign(new Event('keyup'), {code:'Space'}))
release()
assert.deepEqual({held,intercepted,calls}, {held:false,intercepted:[],calls:[]})
dialog.contains = () => false
press('f')
press('h')
press('z','DIV',true)
press('x','DIV',true)
press(' ','DIV')
assert.equal(ctx.space,true)
release()
assert.equal(ctx.space,false)
assert.deepEqual(calls,['fullscreen','panMode','undo','clearMask','layout','layout'])
