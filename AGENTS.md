# Patchbrush project instructions

## Current development milestone

The current milestone is local Forge Neo usability and parity. The launcher serves Inpaint, Text to Image with native Hires Fix, standalone Hires Fix, and whole-image Img2Img. Selected results can be exported or explicitly sent to another tab. Continue with the installed-control gaps and verification in the roadmap. Keep settings and candidate batches independent across workflows. Carry the displayed source or completed result when the user switches workflows. Treat live previews and intermediate processing crops as inspection views. Preserve sequential candidate counts, reported seeds and shortfall reporting, and keep applying or using a candidate as base separate from generation. Inpaint must preserve exactly zero changed RGBA pixels outside the editable region in full-resolution PNG exports. Inpaint masked edits painted pixels. Inpaint unmasked protects painted pixels. Keep Forge on localhost and obtain separate approval before modifying the installation. Development happens directly in this checkout.

Prioritize matching the installed Forge Neo workflow before expanding into library, character, or premium features. Store workflow defaults and last-used values in the local `Patchbrush.settings.json` beside the launcher. Last-used values take precedence over Patchbrush defaults. Use installed Forge defaults for other settings when neither supplies a value. Start prompts with generic Patchbrush values and load Forge prompts only when explicitly requested. Keep prompts and private settings out of Git. An unavailable saved checkpoint, sampler, or scheduler requires an explicit selection before generation.

## Project documents

- [Product vision](PRODUCT_VISION.md) records owner-approved direction.
- [Requirements](REQUIREMENTS.md) defines the acceptance criteria.
- [Architecture](ARCHITECTURE.md) describes the current local integration, its limits, and proposed contracts.
- [Roadmap](ROADMAP.md) records delivered work, remaining local parity checks, and later phases that require their own approval.

Run the editor with `Launch Patchbrush.cmd`. Archive completed PNG samples under `outputs/<workflow>/<local-date>/` and include Outputs automatically in the Image library. Save Inpaint as full-resolution, mask-protected composites using the captured generation inputs. Live Preview uses Forge's existing live preview settings and displays the processing crop. Output is the full-resolution protected composite.

Text to Image allows batch count and batch size up to 16 each by default. Set `PATCHBRUSH_TXT2IMG_MAX_BATCH_COUNT` and `PATCHBRUSH_TXT2IMG_MAX_BATCH_SIZE` before launching to use different positive integer limits. Batch count is the number of sequential batches, and batch size is the number of images Forge generates together in each batch.

For subscription-backed chat, use Continue with ChatGPT in Settings. Patchbrush stores OAuth credentials under the local user profile and routes connected chat through the plan. Sunburst and microphone transcription use API credentials.

GPT Chat persists across workflows and stores conversation text locally in the browser. GPT Images chat can automatically include the target or edit crop and ordered references when the user sends a message. The user can switch to text only in the chat. The OpenAI image generation section offers Sunburst, Flare and GPT Image 2 with validated dimensions and model-specific settings. It submits an explicit paid Image API request with the selected target scope, mask and references. Use `PATCHBRUSH_IMAGE_API_KEY` to configure image generation independently of GPT Chat. Returned edits go through alignment and protected compositing. External results can also be imported as Edited candidates. Edit image defaults to a mask crop with adjustable context padding. Export the crop and guide, then import the returned crop and align it with drag, X/Y offsets, and proportional scaling before placement on the full-resolution target. Full image supports the same alignment controls. Load the base through a workflow canvas. GPT Chat is optional. Provide `OPENAI_API_KEY` to the local launcher process to enable it. Use `PATCHBRUSH_OPENAI_MODEL` and `PATCHBRUSH_TRANSCRIPTION_MODEL` to override the default models. Requests go through the local backend and use the editor's validated commands. Outside GPT Images, the user can opt in to image context. The user reviews and applies proposed edits. Polygon masks enter the regular undo history.

The Settings tab saves local configuration to the ignored Patchbrush.local.json file. API keys entered there are server-side only. Saved API keys take effect immediately. Restart the launcher after changing the Forge loopback host or port, batch limits, or SDXL job overrides. Forge values displayed in Settings are read directly from the installed API.

New UI controls should expose the same settings and actions to GPT through validated commands. Keep local file selection interactive. Explicitly requested local Forge jobs may launch directly from GPT chat with their requested settings and a launch report. Keep Forge Interrupt available. Paid Sunburst jobs require the explicit Run Sunburst action.

## Long-term architecture

Patchbrush combines the natural-language intelligence of OpenAI image generation with the precise masking and local processing capabilities of Stable Diffusion Forge.

### Hardware and environment

- Windows.
- A separately installed Forge Neo instance with a compatible GPU for local generation.
- Default Forge API at `http://127.0.0.1:7866`.

### Generation providers

Maintain independent, interchangeable providers for:

1. Local deterministic image processing.
2. Stable Diffusion Forge.
3. OpenAI image generation (Sunburst).
4. Hybrid OpenAI and Forge processing.

### Hybrid processing

1. Generate a candidate through OpenAI.
2. Automatically register the candidate against the base image.
3. Optionally perform local color and luminance matching.
4. Generate a secondary mask confined to the inner perimeter of the user's original edit mask.
5. Use Forge to repair seams at low denoising strength.
6. Enforce the original mask during final compositing and guarantee zero changed pixels outside it.

### Cost management

- Support prepaid OpenAI API usage.
- Track estimated and actual generation costs.
- Display session and monthly expenditure.
- Maintain a persistent local usage ledger.
- Provide configurable spending limits and block paid generations that would exceed a configured budget.
- Allow unlimited local regeneration without additional OpenAI API calls.
- Cache generated candidates for local refinement.
- Keep API credentials on the backend and never expose them to browser-side JavaScript.
- Keep pricing configurable.

### Conversational interface

- Let the assistant and user share editor state and manipulate the same controls.
- Use structured, validated commands.
- Accept natural-language descriptions of desired edits.
- Let the assistant inspect masks, references, candidates, and generation settings.
- Preserve manual control and undo functionality.

### User experience

- Follow Stable Diffusion Forge inpainting conventions.
- Use F to toggle fullscreen.
- Use right-click drag to pan.
- Use the mouse wheel to zoom.
- Use Ctrl + wheel to adjust brush diameter.
- Maintain accessible, readable controls.
- Support drag-and-drop and reusable PNG masks.
- Preserve independent target and reference selections.

### Development philosophy

- Prefer local processing whenever practical.
- Minimize unnecessary paid API calls.
- Avoid destructive image operations.
- Preserve original image resolution.
- Maintain a modular architecture.
- Keep project documentation current as decisions evolve.
