# Vendored ComfyUI custom nodes

Custom-node packs shipped in this repo rather than cloned from a public repo.
The installers (`install-linux.sh`, `install-windows.ps1`) copy each one into
`comfyui/ComfyUI/custom_nodes/` during setup, and the app's Repair button
re-copies them when an install has drifted.

| Pack | Provides | Why vendored |
|---|---|---|
| `RaccoonVideoNodes` | `RaccoonVideoPrompt` / `RaccoonVideoPromptUnpack` / `RaccoonLoraStack` nodes + the `/rvn/*` routes (SSE prompt generation, backend switch, preset options) used by LTX 2.3 video generation | In-house fork (MIT upstream; `LICENSE` kept in the pack folder). |
| `RaccoonSwapNodes` | `RaccoonPixelBoostSwap` — the pixel-boost face swap path | In-house. |
| `RaccoonAudioNodes` | `RaccoonVoxCPMLoader` / `RaccoonVoxCPMSpeak` — VoxCPM2 voices for Generate Audio (models in `models/voxcpm/<dir>/`) | Inference code of OpenBMB's `voxcpm` 2.0.3 vendored under `voxcpm/` (Apache-2.0, `LICENSE-VoxCPM`): the pip package declares gradio, modelscope, datasets and funasr, which inference never imports. |

### RaccoonAudioNodes: what was vendored, and the one change

From the `voxcpm==2.0.3` wheel: `model/voxcpm2.py`, `model/utils.py` and all of `modules/`, unchanged except
that `voxcpm2.py` imports **librosa** lazily inside the two path-based helpers the nodes never call. The node
resamples the reference clip with ComfyUI's own `comfy.audio.resample` and encodes it in memory, so the pack
imports nothing ComfyUI's venv lacks: it has **no `requirements.txt`**, and Repair (which re-copies packs but
installs no requirements) leaves a working pack. Left out: `core.py` (its download paths and wav-file loading
are replaced by ~40 lines in `voxcpm_nodes.py`), `cli.py`, `training/`, `zipenhancer.py`, `utils/text_normalize.py`.
Self-check: `python voxcpm_nodes.py --self-check`.

## Nodes vendored out of upstream packs

`RaccoonVideoNodes` also carries four nodes lifted from packs we no longer
install. Each is registered under a `Raccoon`-prefixed id so nothing collides if
the upstream pack is ever installed alongside, and each keeps its upstream class
name so future diffs stay readable.

| Node | From | Rev | Why |
|---|---|---|---|
| `RaccoonTiledVAEDecode` | `Lightricks/ComfyUI-LTXVideo` | `aceeae96` | The pack's `__init__` imports `interleaved_freqs_cis`, which current ComfyUI no longer exports — and one bad import drops **all 78** of its nodes. This one was only collateral damage. |
| `RaccoonLatentUpsamplerTiled` | `TenStrip/10S-Comfy-nodes` | `c412da52` | Treated `LatentUpscaleModelLoader`'s output as a bare `nn.Module`; newer ComfyUI wraps it in a `CoreModelPatcher`, killing I2V at the upscale stage *after* every sampling step. Vendoring let us carry the unwrap — this is what freed ComfyUI core from its pin. |
| `RaccoonLTXReferenceConditioning` | `TenStrip/10S-Comfy-nodes` | `c412da52` | Same pack; vendored alongside the upsampler so the pack could be dropped entirely. |
| `RaccoonLTXReferenceEnable` | `TenStrip/10S-Comfy-nodes` | `c412da52` | ditto |

Licences: `LICENSE` covers the in-house fork, `LICENSE-10S_Nodes` the three
10S Nodes files. Both upstreams are MIT. `RaccoonAudioNodes/LICENSE-VoxCPM` covers
the vendored VoxCPM code (Apache-2.0, Copyright OpenBMB).

Every other pack the LTX 2.3 workflow needs is cloned from a public repo by the
installers, at the revision recorded in `installer/pinned-versions.txt`
(kjnodes, videohelpersuite, easy-use, ComfyMath, ComfyLiterals, RES4LYF,
controlaltai-nodes, and the public NVIDIA RTX nodes).

> `koolook` is **not** included: nothing in `app/workflows/LTX23.json` references
> it — the loaders it appears to provide are core ComfyUI nodes.
