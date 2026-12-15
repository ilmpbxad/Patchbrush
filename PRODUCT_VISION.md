# Patchbrush product vision

**Owner-approved direction.** This describes the intended product. [Requirements](REQUIREMENTS.md) define acceptance. The [architecture assessment](ARCHITECTURE.md) and [roadmap](ROADMAP.md) offer options for review. Neither authorizes implementation, installation changes, data migration or spending.

Patchbrush is a unified AI creative workstation. An artist can start with a prompt, a historical render, a character or a precise selection. They can move between local Stable Diffusion (SD), premium GPT image work and combined workflows without losing the settings, references or decisions that led to an image. Forge Neo is the baseline for full SD feature and control parity.

## Three different creative promises

| Intent | Artist's path | What counts as success |
| --- | --- | --- |
| Explore a character | Iterate inexpensive local SD candidates, compare and nominate a design. With authorization, use premium generation for outfits, turnarounds and sheets. | Variation is useful. Only the artist promotes a version to canonical status. |
| Compose a scene | Select any combination of character views, outfit, pose, setting and lighting references, or start without a character. Compare compositions and branch. | Preserve chosen traits and spatial relationships while allowing a new composition. |
| Edit precisely | Return to a specific image version. Describe the change, inspect GPT's proposed mask, revise it by brush or conversation, approve the boundary and authorize a run. | Preserve identity and unrelated details. Review the patch and pixel differences before accepting. Reject an unsafe result. |

A scene may become the base of a precision edit. Changing intent must be explicit. A failed edit cannot silently become a new scene. The original and every accepted version remain recoverable.

## One workspace with human control

Persistent dockable chat stays available across modes. The artist can discuss possibilities without generating, work manually, review GPT's proposed control changes or delegate a limited set of actions. Both see the same controls and current state. The artist can lock settings, correct GPT, stop work and override the recommended engine. Only authorized context is shared. Seeing an image, suggesting a change, approving a mask and authorizing generation are distinct decisions.

Existing Forge outputs remain useful in place. Find a prior image, inspect it at full resolution, recover its recipe where available, then regenerate, vary, refine or modify it. A missing seed stays unknown. The artist can tell which engine actually ran, what changed and what it cost.

## Measures of trust

- Existing manual editing, independent selections, shortcuts and full-resolution exports survive every phase.
- No hidden generation, paid retries or model substitutions. Local work remains available without premium access.
- An attractive edit that changes even one protected pixel fails. An edit that passes pixel checks still needs identity and content review.
- Native ChatGPT quality is a comparison target. Programmatic availability, fidelity and economics require separate evidence.
