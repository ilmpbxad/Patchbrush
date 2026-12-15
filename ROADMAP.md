# Patchbrush roadmap

The [vision](PRODUCT_VISION.md) and [requirements](REQUIREMENTS.md) set direction. The [architecture](ARCHITECTURE.md) records implementation evidence and proposed contracts. The later phases remain proposals for review.

## Current milestone

| Area | Delivered | Remaining |
| --- | --- | --- |
| Inpaint | Masked and unmasked inpainting, Extend canvas, refinement and seam repair, configurable processing dimensions, noise and sketch starting-image previews, Soft Inpainting, and protected full-resolution output. The offline picker test exports after applying the second candidate and finds zero changed protected RGBA pixels. | Complete installed-control coverage and the broader approval, registration and containment checks. |
| Text to Image and Hires Fix | Saved settings, configurable batch limits, candidate review with reported seeds, native Hires Fix, and standalone pixel or latent upscale plus refinement. A real Forge browser smoke test generated two candidates, transferred the second to standalone Hires Fix, exported at 576 × 432 and sent the result to Inpaint. A follow-up browser test verified second-pass prompts, sampling and checkpoint controls. | Verify module overrides and cross-checkpoint behavior. |
| Img2Img and image handoffs | Whole-image refinement with four resize modes, independent settings, and candidate review. Real Forge browser verification carried the image through all four workflows. | Broader model and resize-mode regression coverage. |
| Shared controls and GPT | Validated proposals address all three local workflows. Proposed generation requires an explicit **Apply and generate** action. | Persistent dockable chat, revisioned shared state, locks and bounded delegation remain open. |
| Library, characters and premium | Local PNG recipe recovery, reviewed Regenerate and Make variation drafts, and a read-only multi-root folder library with bounded prompt search are available. New Inpaint results support Resume edit from saved source assets. The optional on-demand Ollama visual search flow has passed simulated scheduling, caching and unload checks. | Verify real visual-search quality. Character assets, premium and hybrid image generation, and cost management remain later work. |

## Next local parity work

Verify the other Img2Img resize modes and recipe reuse against the installed Neo UI. Track Hires module overrides and cross-checkpoint checks alongside the remaining Extras and enabled-extension inventory. Verify supported fields in effective Forge requests, saved settings and GPT commands.

## P0 — remaining feasibility and acceptance checks

| Spike | Proposed test and pass condition |
| --- | --- |
| Baseline and reuse (R1, R5, R8) | Map actual controls using the architecture inventory fields. Compare one core panel and one extension across embedding, component reuse and native API mapping. Record synchronization, effective payload, side effects and blockers. No parity sign-off with missing panels. |
| Historical restoration (R6, R7) | Use a known historical PNG and simulated results with random requested seed, multiple batches, grid offset, different actual seeds/subseeds and hashes. Select a nonfirst sample. Restore exact effective values and prompt syntax into a draft, compare a simulated regenerate request, and verify no dispatch on restore. Test absent metadata, mismatched arrays, conflicting hashes and missing models. Require visible uncertainty, never invented values. |
| Shared controls and authority (R2, R3) | Change a sampler manually and CFG through GPT, compare visible values, snapshot and simulated payload, then undo. Try stale proposals, locked fields, discussion-only generate, expired grants, duplicate IDs, over-budget retries and revocation mid-job. Require no unauthorized dispatch or late application. Simulate a competing Forge client and verify no foreign preview or interrupt. |
| Mask approval (R10, R11) | Propose a semantic mask, revise by brush and conversation, undo, inspect at full size and approve. Attempt generation before approval and after approval without a run grant. Expect zero calls. Change a pixel of the mask, swap base or change mapping and require renewed approval. Authorized unchanged inputs permit only the specified run. |
| Exact containment (R11–R13) | Feed simulated all-pixel changes, mismatched dimensions, same-size shifts and ambiguous landmarks. Reject invalid geometry and uncertain registration. Exercise holes, disconnected islands, edge contact, one-pixel masks, padded crops, whole-frame context, transparency, feathering, repeated edits and hybrid seams. Require intended interior change on positive fixtures and zero outside RGBA differences after PNG round trip. Inject one protected channel error and verify blocked export and marked diff. |
| Mode switching (R1, R4, R5) | Give all six modes distinct recipes and references. Cycle twice, switch during a simulated job, refresh capabilities and return. Compare each profile and selection exactly. No unintended transfer, defaults reset or late overwrite. Recheck shortcuts, drag/drop, independent mask reuse, undo, crop preview and native-size PNG output. |
| Premium feasibility (R9, R14, R15) | Review authorized model documentation and sanitized examples for generation versus modification, reference constraints, reproducible model selection and cost bounds. Simulate unsupported tiers, missing usage and excess references. Require explicit alternatives and no silent fallback. Mark visual fidelity untested until benchmark evidence exists. |

**Exit decision.** Review inventory gaps, seed recovery accuracy, control synchronization and pixel failures separately. A passing simulated contract does not prove installed compatibility. Defer integration choices that depend on unresolved evidence.

## P1 — prove the artist's core workflows

- **Library to creation (R4–R8).** On a disposable fixture, find a favorite by metadata, filter and inspect at full resolution, select several references and send to every mode. Test missing and moved files. Compare source file hashes before and after and audit for zero writes. Verify each history action creates the expected distinct branch. Expand parity by verified control group, including multi-pass and extension interactions.
- **Character to scene (R9, R14).** Compare local candidates, select canonical views and outfits, version a sheet and reopen a scene after the canonical version changes. Verify original links survive. Score scenes without characters, with one character and with several separately. Reject reference loss or role swaps.
- **Precision review (R10–R13).** Compare local, premium and hybrid candidates on the same approved base and mask. Inspect identity, seams, protected pixels and patch rollback. Keep the manual workflow available when a provider is unavailable.
- **Costs and access (R3, R14, R15).** Test concurrent reservations, cancellation, unknown charges, session/month rollover and cached local retries using simulated usage. Verify no duplicate charges in the ledger and no premium requests on local refinement.

## Benchmark design for future review

These names describe example tasks. No benchmark assets or measured outcomes are assumed. Start with authorized existing results. Any future paid run or external transfer requires separate authorization.

| Example | Review criteria |
| --- | --- |
| Accessory replacement | Specify the accessory and mark its attachment area. Check silhouette, texture continuity, placement and the protected face, clothing and background. |
| Comic lettering and expression | Define exact replacement lettering and intended expression. Check spelling, balloon layout, line weight and character identity. Run text-only and expression-only variants to detect collateral changes. |
| Scene staging and lighting | Assign ordered character, layout and lighting references. Check left/right placement, scale, occlusion, camera perspective, shadow direction and light color. Compare single-reference, multiple-reference and reordered inputs. |

Before comparison, agree on protected traits, required relationships and a reviewer rubric. Record exact prompts, references and order, model/version, quality, seed where supported, attempts, latency, cost and rejection reason. Compare repeated trials under equal input and spending constraints. Blind reviewers to provider where practical. Report per-criterion pass rates, disagreement and cost per accepted result. For precision edits require every protected trait and the pixel invariant on every accepted output. For new scenes score fidelity and composition separately. Keep native ChatGPT examples as a distinct comparison group and disclose unmatched settings. Do not infer equivalence from selected examples.

## P2 — completion and deferred backlog

Close outstanding Neo parity rows and regression-test model-family changes, extension upgrades and coexistence before claiming parity. Review persistent storage, recovery and accessibility with realistic project sizes. Keep checkpoint merges, block-weight merges, XYZ sweeps and GPT-assisted model evaluations deferred until the core workflows have passed review.

Open decisions include which installed build defines parity, how long to retain cached assets, what delegated spending limits to offer and which identity and registration thresholds the artist accepts. No defaults for those decisions are approved here.
