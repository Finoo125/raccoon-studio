"""VoxCPM2 text-to-speech for Generate Audio.

Two nodes: RaccoonVoxCPMLoader (models/voxcpm/<dir>) and RaccoonVoxCPMSpeak (text + optional reference clip
+ optional transcript -> 48 kHz mono AUDIO). The model runs inside a ComfyUI ModelPatcher, so `/free` and
the app's flush before an H3 render unload it like any other model.

Clone modes (measured 2026-11-30, spec `2026-11-30-generate-audio-design.md`):
  reference + transcript -> "ultimate" clone (likeness 0.97); a "(delivery)" prefix would be READ ALOUD here
  reference only         -> "controllable" clone (0.92); "(delivery)text" is followed
  no reference           -> plain, or voice design with "(description)text"
The app decides which one to ask for (app/src/lib/audio/voxcpm.ts); this node only follows the inputs.

  python voxcpm_nodes.py --self-check
"""

import os
import re
import sys
import tempfile

# Every file from_local reads (LlamaTokenizerFast.from_pretrained takes the three tokenizer ones): a folder missing one
# is a half-finished download and stays unlisted. The app downloads exactly these (lib/audio/engine.ts, a test compares).
MODEL_FILES = (
    "config.json", "model.safetensors", "audiovae.pth",
    "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json",
)
# ponytail: KV caches (~0.3 GB) + activations; raise if a long line OOMs on a small card.
WORK_BYTES = 1536 * 1024 * 1024
MAX_LEN = 4096  # generated patches (6.25 a second: 655 s)
BADCASE_RATIO = 6.0  # the model's own runaway bound: patches per target text token


def cache_need(prompt_tokens, target_tokens, ref_patches, max_len=MAX_LEN):
    """KV slots one take can fill: the prompt (transcript + line tokens, the reference audio, a few start/end
    tokens) plus the longest generation the model allows itself (its badcase bound, capped at max_len)."""
    return prompt_tokens + ref_patches + 8 + min(int(target_tokens * BADCASE_RATIO + 10), max_len)

try:
    import folder_paths

    folder_paths.add_model_folder_path("voxcpm", os.path.join(folder_paths.models_dir, "voxcpm"))
except ImportError:  # --self-check runs outside ComfyUI
    folder_paths = None


def model_dirs(root):
    """Subfolders of `root` that hold a whole VoxCPM model."""
    try:
        names = sorted(os.listdir(root))
    except OSError:
        return []
    return [n for n in names if all(os.path.isfile(os.path.join(root, n, f)) for f in MODEL_FILES)]


def clone_mode(has_reference, transcript):
    if not has_reference:
        return "plain"
    return "ultimate" if transcript.strip() else "controllable"


def _roots():
    return folder_paths.get_folder_paths("voxcpm") if folder_paths else []


def _listed():
    return sorted({d for root in _roots() for d in model_dirs(root)})


def _path_of(name):
    for root in _roots():
        if name in model_dirs(root):
            return os.path.join(root, name)
    raise FileNotFoundError(f"VoxCPM model '{name}' not found in models/voxcpm")


def _encode(m, audio, padding_mode):
    """VoxCPM2Model._encode_wav without the file read: `audio` is [1, L] at the model's encode rate."""
    import torch

    patch_len = m.patch_size * m.chunk_size
    if audio.size(1) % patch_len:
        pad = patch_len - audio.size(1) % patch_len
        audio = torch.nn.functional.pad(audio, (pad, 0) if padding_mode == "left" else (0, pad))
    with torch.inference_mode():
        feat = m.audio_vae.encode(audio.to(m.device), m._encode_sample_rate).cpu()
    return feat.view(m.audio_vae.latent_dim, -1, m.patch_size).permute(1, 2, 0)


class RaccoonVoxCPMLoader:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"model_dir": (_listed(),)}}

    RETURN_TYPES = ("VOXCPM",)
    FUNCTION = "load"
    CATEGORY = "Raccoon/audio"

    def load(self, model_dir):
        import comfy.model_management as mm
        import comfy.model_patcher

        from .voxcpm.model import VoxCPM2Model

        # Built on the CPU; the patcher moves it to the card for each job and off again on /free.
        model = VoxCPM2Model.from_local(_path_of(model_dir), optimize=False, device="cpu")
        patcher = comfy.model_patcher.ModelPatcher(
            model, load_device=mm.get_torch_device(), offload_device=mm.unet_offload_device()
        )
        return (patcher,)


class RaccoonVoxCPMSpeak:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "model": ("VOXCPM",),
                "text": ("STRING", {"multiline": True, "default": ""}),
                "seed": ("INT", {"default": 0, "min": 0, "max": 0xFFFFFFFFFFFFFFFF}),
                "cfg": ("FLOAT", {"default": 2.0, "min": 0.5, "max": 5.0, "step": 0.1}),
                "steps": ("INT", {"default": 10, "min": 1, "max": 50}),
            },
            "optional": {
                "reference": ("AUDIO",),
                "prompt_text": ("STRING", {"multiline": True, "default": ""}),
            },
        }

    RETURN_TYPES = ("AUDIO",)
    FUNCTION = "speak"
    CATEGORY = "Raccoon/audio"

    def speak(self, model, text, seed, cfg, steps, reference=None, prompt_text=""):
        import torch
        import comfy.audio
        import comfy.model_management as mm

        from .voxcpm.model.utils import get_dtype, next_and_close

        text = re.sub(r"\s+", " ", text).strip()
        if not text:
            raise ValueError("VoxCPM2 needs words to speak.")
        mode = clone_mode(reference is not None, prompt_text)

        mm.load_models_gpu([model], memory_required=WORK_BYTES, force_full_load=True)
        m = model.model
        dtype = get_dtype(m.config.dtype)
        # The KV caches live only for this job: plain tensors that the patcher would never move off the card.
        for lm in (m.base_lm, m.residual_lm):
            lm.setup_cache(1, m.config.max_length, m.device, dtype)
        try:
            cache = None
            if mode != "plain":
                wav = reference["waveform"][0].float().mean(0, keepdim=True)
                wav = comfy.audio.resample(wav, int(reference["sample_rate"]), m._encode_sample_rate)
                cache = {"ref_audio_feat": _encode(m, wav, "right"), "mode": "reference"}
                if mode == "ultimate":
                    cache.update(
                        prompt_text=prompt_text.strip(), audio_feat=_encode(m, wav, "left"), mode="ref_continuation"
                    )
            # Past max_length the cache dies mid-take as "KV cache is full": say why before spending the time.
            tok = m.text_tokenizer
            ref_patches = sum(cache[k].shape[0] for k in ("ref_audio_feat", "audio_feat") if cache and k in cache)
            need = cache_need(len(tok((cache or {}).get("prompt_text", "") + text)), len(tok(text)), ref_patches)
            if need > m.config.max_length:
                raise ValueError(
                    f"The line is too long for one take ({len(text)} characters): split it into shorter takes."
                )
            torch.manual_seed(seed)
            torch.cuda.manual_seed_all(seed)
            out, _, _ = next_and_close(
                m._generate_with_prompt_cache(
                    target_text=text,
                    prompt_cache=cache,
                    min_len=2,
                    max_len=MAX_LEN,
                    inference_timesteps=steps,
                    cfg_value=cfg,
                    retry_badcase=True,
                    retry_badcase_max_times=3,
                    retry_badcase_ratio_threshold=6.0,
                )
            )
        finally:
            for lm in (m.base_lm, m.residual_lm):
                lm.kv_cache = None
        return ({"waveform": out.float().reshape(1, 1, -1), "sample_rate": m.sample_rate},)


NODE_CLASS_MAPPINGS = {"RaccoonVoxCPMLoader": RaccoonVoxCPMLoader, "RaccoonVoxCPMSpeak": RaccoonVoxCPMSpeak}
NODE_DISPLAY_NAME_MAPPINGS = {"RaccoonVoxCPMLoader": "VoxCPM2 Loader", "RaccoonVoxCPMSpeak": "VoxCPM2 Speak"}


def self_check():
    with tempfile.TemporaryDirectory() as root:
        good = os.path.join(root, "VoxCPM2")
        bad = os.path.join(root, "Half")
        # "Half" has the weights but not the tokenizer: still downloading.
        for d, files in ((good, MODEL_FILES), (bad, ("config.json", "model.safetensors", "audiovae.pth"))):
            os.makedirs(d)
            for f in files:
                open(os.path.join(d, f), "w").close()
        open(os.path.join(root, "stray.txt"), "w").close()
        assert model_dirs(root) == ["VoxCPM2"], model_dirs(root)
        assert model_dirs(os.path.join(root, "missing")) == []

    assert clone_mode(True, "Hello there.") == "ultimate"
    assert clone_mode(True, "   ") == "controllable"
    assert clone_mode(True, "") == "controllable"
    assert clone_mode(False, "Hello there.") == "plain"
    assert clone_mode(False, "") == "plain"

    # The app's 2000-character cap fits the 8192-slot cache even at one token a character (CJK) with a 30 s
    # reference clip twice (ultimate) and a runaway to MAX_LEN; a far longer line does not.
    assert cache_need(2000 + 450, 2000, 2 * 188) <= 8192
    assert cache_need(5000, 5000, 0) > 8192
    assert cache_need(10, 10, 0) == 10 + 8 + 70
    print("voxcpm_nodes self-check: ok")


if __name__ == "__main__" and "--self-check" in sys.argv:
    self_check()
