import { execFile, spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { basename, dirname, isAbsolute } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { forgeOrigin, localConfig, saveForgeLauncher } from './local-config.mjs'

async function waitForForge() {
 const deadline = Date.now() + 120_000
 while (Date.now() < deadline) {
  try {
   const response = await fetch(forgeOrigin + '/sdapi/v1/options', {
    redirect: 'error', signal: AbortSignal.timeout(Math.min(2000, Math.max(1, deadline - Date.now()))),
   })
   const options = response.ok ? await response.json() : null
   if (!response.ok) await response.body?.cancel()
   if (options && typeof options === 'object' && Object.hasOwn(options, 'sd_model_checkpoint')) return true
  } catch { /* Forge can refuse connections while loading. */ }
  await delay(Math.max(0, Math.min(1000, deadline - Date.now())))
 }
 return false
}

function portAvailable(origin) {
 const address = new URL(origin)
 return new Promise((resolve, reject) => {
  const socket = createConnection({
   host: address.hostname.replace(/^\[|\]$/g, ''),
   port: Number(address.port || 80),
  })
  socket.setTimeout(2000, () => socket.destroy(new Error('Forge port check timed out.')))
  socket.once('connect', () => { socket.destroy(); resolve(false) })
  socket.once('error', error => {
   if (error.code === 'ECONNREFUSED') resolve(true)
   else reject(error)
  })
 })
}

async function validLauncher(launcher) {
 return typeof launcher === 'string' && isAbsolute(launcher) &&
  /^[\w .()-]+\.(bat|cmd)$/i.test(basename(launcher)) && (await stat(launcher).catch(() => null))?.isFile()
}

async function chooseLauncher() {
 const script = `
  Add-Type -AssemblyName System.Windows.Forms
  [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
  $dialog = [Windows.Forms.OpenFileDialog]::new()
  try {
   $dialog.Title = 'Select the batch file you normally use to start Forge'
   $dialog.Filter = 'Forge launch scripts (*.bat;*.cmd)|*.bat;*.cmd'
   $dialog.CheckFileExists = $true
   if ($dialog.ShowDialog() -eq [Windows.Forms.DialogResult]::OK) {
    [Console]::WriteLine($dialog.FileName)
   }
  } finally { $dialog.Dispose() }
 `
 const encoded = Buffer.from(script, 'utf16le').toString('base64')
 const { stdout } = await promisify(execFile)('powershell.exe',
  ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], { windowsHide: true })
 const launcher = stdout.trim()
 if (!launcher) return
 if (!await validLauncher(launcher)) throw Error('Choose an existing Forge .bat or .cmd file.')
 await saveForgeLauncher(launcher)
 return launcher
}

async function startForge(launcher) {
 const name = basename(launcher)
 const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '""' + name + '""'], {
  cwd: dirname(launcher), detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true,
  // uv treats a nonempty pager value with no command as disabled.
  env: { ...process.env, PAGER: ' ' },
 })
 await new Promise((resolve, reject) => {
  child.once('spawn', resolve)
  child.once('error', reject)
 })
 child.unref()
 return true
}

try {
 const occupied = !await portAvailable(forgeOrigin)
 let launcher = process.env.PATCHBRUSH_FORGE_LAUNCHER ?? localConfig.forgeLauncher
 const choose = process.argv.includes('--choose-forge')
 if (choose || (!occupied && !await validLauncher(launcher) && process.env.PATCHBRUSH_NO_BROWSER !== '1')) {
  launcher = await chooseLauncher()
 }
 if (occupied || (await validLauncher(launcher) && await startForge(launcher))) {
  console.log(occupied
   ? 'A process is already listening at ' + forgeOrigin + '. Checking whether its Forge API is ready.'
   : 'Started Forge using ' + launcher + '. Waiting up to two minutes for its API at ' + forgeOrigin + '.')
  if (await waitForForge()) console.log('Forge is ready. Opening Patchbrush.')
  else console.warn('Forge did not become ready within two minutes. Opening Patchbrush with Forge unavailable.')
 } else console.log('Forge is offline at ' + forgeOrigin + '. Opening Patchbrush without Forge.')
}
catch (error) { console.warn('Forge auto-start: ' + error.message) }
