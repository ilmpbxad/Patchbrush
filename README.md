# Patchbrush

Patchbrush is a Windows image editor for local Stable Diffusion Forge Neo workflows, with optional GPT chat and OpenAI image generation. SDXL is the primary local workflow. The editor supports text-to-image, whole-image refinement, masked inpainting, and upscaling. Its inpaint compositor preserves pixels outside the approved edit mask in the full-resolution output.

## Install and open

1. On Windows, install [Node.js 24 LTS](https://nodejs.org/) and make sure `node --version` works in a new terminal. Keep Windows PowerShell (`powershell.exe`) available for the launcher and JPG export.
2. Clone this repository into a writable folder, or use GitHub’s **Code → Download ZIP** and extract it. Patchbrush requires no npm install.
3. Double-click `Launch Patchbrush.cmd`. The browser opens at `http://127.0.0.1:7870` by default. If it does not open automatically, paste that address into your browser. Use Chrome or Edge for remembered library folder access.

For an icon launcher, create a Windows shortcut to `Launch Patchbrush.cmd`. In the shortcut’s **Properties → Change Icon**, browse to `Patchbrush.ico` in the same folder.

### Local Forge generation

1. Follow the [Forge Neo installation guide](https://github.com/Haoming02/sd-webui-forge-classic/tree/neo#installation) and install an SDXL checkpoint you have permission to use. Start Forge with its API enabled, typically with `--api`. Keep its listener on loopback.
2. In **Settings → Forge connection and limits**, enter the host and port Forge actually listens on. Patchbrush defaults to `127.0.0.1` and `7866` and accepts `localhost`, `::1`, and IPv4 loopback addresses. Enter the host without the scheme or port. Enter IPv6 loopback without brackets.
3. Save and restart Patchbrush. Use **Refresh Forge values** in Settings or **Reconnect** in a Forge workflow. If the connection fails, verify that Forge's `/sdapi/v1/options` page responds at the selected address.
4. Select a checkpoint, sampler, and scheduler in the workflow you want. New profiles start with the generic values `positive prompt` and `negative prompt`. Use the workflow’s default buttons to load your own Forge or Patchbrush defaults. Optional Hires Fix prompt overrides start empty and inherit the first-pass prompts. **Settings** also lets you set batch limits and optional per-job SDXL overrides. Restart Patchbrush after changing those settings.

**Where to change Forge settings.** Use Forge’s own **Settings** tab for most global options, such as VAE and live previews. Patchbrush inherits Forge’s settings wherever it leaves a value unspecified. Values set by a Patchbrush workflow or an SDXL job override apply to requests from Patchbrush. The **Current Forge settings** section shows live values from Forge. After updating Forge, use **Refresh Forge values** to update that readout.

**Start Forge automatically.** If Forge is offline and Patchbrush has no usable launcher saved, Windows asks you to select the Forge batch file you normally run. Patchbrush remembers the path in the local configuration. Cancel the picker to open Patchbrush without starting Forge. To choose a different file, run `"Launch Patchbrush.cmd" --choose-forge` from Command Prompt in the Patchbrush folder, or edit `forgeLauncher` in `Patchbrush.local.json`. Escape Windows backslashes in JSON or use forward slashes. Automated launches can set `PATCHBRUSH_FORGE_LAUNCHER` and `PATCHBRUSH_NO_BROWSER=1`. Patchbrush starts Forge only when its configured localhost port is free, then waits up to two minutes for the Forge API.

**Run Hires Fix on one batch result.** This requires a Forge Neo build that exposes its native `txt2img_upscale` action on the same localhost server as the Forge API. In **Text to image → Hires fix**, configure the second pass and leave **Run automatically with Generate** off if you want to refine just one image. Generate a batch, select a result, and click **Run Hires fix on selected image**.

### Optional OpenAI features

- **Subscription-backed chat.** Open **Settings → ChatGPT plan → Continue with ChatGPT**. Complete the approval in your browser, then return to Patchbrush. Available models come from the connected account.
- **API chat and microphone.** For API chat or microphone transcription, save an [OpenAI API key](https://platform.openai.com/api-keys) in **Settings → Chat API key**, or supply `OPENAI_API_KEY` in the launcher environment. Microphone input also requires browser permission. Paid API use and subscription usage have separate billing.
- **Image generation and edits.** Save a key with Images API permission and access to your selected model in **Settings → Sunburst API key**. You can also use `PATCHBRUSH_IMAGE_API_KEY`. A dedicated image key takes precedence over the chat key. Choose the mode, model, dimensions, and output background in **GPT Images**. The paid request is submitted when you click **Generate image (paid)**. Generation can send the prompt, target image or crop, applicable mask, and ordered references to OpenAI.
- API keys saved from Settings take effect immediately. They are stored in plaintext in a local ignored file and excluded from server responses. Keep that file private. In chat, use **Never share images** to withhold image attachments.

### Image library and optional visual search

- Open **Image library** and choose the folders to browse. Patchbrush also includes its local outputs automatically. The browser stores remembered folder permissions where supported.
- For local visual search on Windows x64, open **Image library → Set up visual search** to download the managed Ollama runtime and its model into `runtime/ollama`. Allow about 3.5 GB for the download and at least 9 GB of free space during setup. Select a library folder, enter a description, and click **Search visually**. The first pass through a large folder can take time. Finished captions are cached locally for later searches.
- To use an existing [Ollama](https://ollama.com/download) installation, start it on `127.0.0.1:11434`, pull a supported vision model such as `moondream:1.8b`, and set `PATCHBRUSH_VISION_MODEL` to the installed model name before launching Patchbrush.

Drag the bottom handle on the canvas or settings card to make the workspace taller. If it extends past the viewport, scroll the cards together. Double-click either handle to reset its height.

When reviewing a masked OpenAI edit, use **Composite** to preview the actual blend and expand the mask to include the candidate’s new silhouette or shadow. For transparent candidates, choose how to handle the old image inside the original mask. Patchbrush can sample a uniform surrounding color, use a color you select, or use an aligned background PNG that matches the full target dimensions. Paint or erase the cleanup area to control the background layer. The **Restore original** brush hides the generated edit locally, even where the candidate is opaque. Scroll to zoom and right-drag to pan. Use the layer tools to sketch or erase sketches on either layer, or hide and reveal candidate pixels with a separate mask that moves with the candidate.

Right-click a completed result and choose **Save image as PNG…** to pick a location. On supported desktop browsers, the picker remembers the last output folder. Other browsers use their normal download settings.

**Extras → Upscale only** saves numbered pairs such as `1.png` and `1.jpg` in `outputs/upscale-only`. Patchbrush checks both formats in that folder before choosing the next number. The PNG keeps transparency. The JPG uses a white background for transparent areas. The Image library shows the PNG version of each pair.

## Launcher configuration

Set overrides in the environment of the terminal that starts the launcher. For example, in PowerShell:

```powershell
$env:PATCHBRUSH_PORT = '7871'
& '.\Launch Patchbrush.cmd'
```

| Variable | Purpose |
| --- | --- |
| `PATCHBRUSH_PORT` | Patchbrush's own localhost port. This is separate from the Forge API port. |
| `PATCHBRUSH_NO_BROWSER` | Set to `1` to start without opening a browser. |
| `PATCHBRUSH_LOCAL_CONFIG_FILE` | Path to the local configuration and API key file. Defaults to `Patchbrush.local.json` beside the launcher. |
| `PATCHBRUSH_SETTINGS_FILE` | Path to workflow defaults and last-used settings. Defaults to `Patchbrush.settings.json` beside the launcher. |
| `PATCHBRUSH_OUTPUTS_DIR` | Local output folder. Defaults to `outputs` beside the launcher. |
| `PATCHBRUSH_OUTPUT_TIME_ZONE` | Time zone for dated output folders. Defaults to the host time zone. |
| `PATCHBRUSH_TXT2IMG_MAX_BATCH_COUNT`, `PATCHBRUSH_TXT2IMG_MAX_BATCH_SIZE` | Launch-time batch limits when no saved limits exist. Both default to 16. |
| `OPENAI_API_KEY`, `PATCHBRUSH_IMAGE_API_KEY` | API chat and transcription key, and optional dedicated Images API key. |
| `PATCHBRUSH_OPENAI_MODEL`, `PATCHBRUSH_TRANSCRIPTION_MODEL` | Override the launcher-default API chat and transcription models. |
| `PATCHBRUSH_PLAN_DIR` | Folder for local ChatGPT sign-in credentials. Defaults to the user's Windows local app data under `Patchbrush`. |
| `PATCHBRUSH_VISION_MODEL` | Model name for a separately installed local Ollama server. |

Use existing parent folders for custom file paths. Keep custom config, output and credential paths outside the repository. Local settings can contain prompts, checkpoint names, or keys. Outputs can contain embedded generation metadata and source edit assets. Default storage paths are excluded from Git.

## Development

Run the offline tests from the repository root:

```powershell
node --test tests/*.test.mjs
```

See [architecture](ARCHITECTURE.md), [requirements](REQUIREMENTS.md), and [roadmap](ROADMAP.md) for workflow scope and verification notes. The bundled UPNG source retains its Photopea MIT notice.
