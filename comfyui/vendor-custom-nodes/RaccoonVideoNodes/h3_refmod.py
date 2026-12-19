"""H3 RefMod: a person's face photos, VAE-encoded once, added to MiniMax H3's reference tokens on every render.

Spec docs/superpowers/specs/2026-12-05-h3-refmod-option-design.md. Measured 2026-12-04 (PRISM, 12 pairs): +0.028 ArcFace,
12/12 wins, with Full Reference at multiplier 1 from a face close-up and a three-quarter close-up.

Our own two nodes for the one path we use, from ComfyUI-MiniMaxH3Mod (MIT, (c) Luisacaotica): its Full Reference encode
(`common.resize_ref`, the stacked latent of `MiniMaxH3RefModExtract`) and its Apply onto core CONDITIONING
(`core.H3RefMod.ref_block`). Multiplier 1, retention 1, no curve. The pack is unpinned and renames nodes between
versions, so the studio never depends on it; the self-check below proves the blocks match it.

Files: models/raccoon_refmods/<name>.safetensors ({"latent": fp16 [1,24,T,h,w]}) and its photos in <name>/<n>.png, so the
Tools page can rebuild one after an H3 VAE change.

Run this file for its self-check: python h3_refmod.py

The two blocks named above are ported from ComfyUI-MiniMaxH3Mod, under this licence:

    MIT License

    Copyright (c) 2026 Luisa (luisacaotica)

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.
"""

import json
import os
import re
import time

import torch

FOLDER = "raccoon_refmods"
META_KEY = "raccoon_refmod"
SHORT_EDGE = 1024
MAX_PHOTOS = 4
NAME_RE = re.compile(r"^[A-Za-z0-9_-][A-Za-z0-9 _-]{0,63}$")
# Windows refuses these as file names, with or without an extension, in any case.
RESERVED_RE = re.compile(r"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$", re.IGNORECASE)


def _canvas(h, w):
    """(width, height): the short edge down to SHORT_EDGE (never up), both dims to /32."""
    scale = min(1.0, SHORT_EDGE / min(h, w))
    return max(32, round(w * scale / 32) * 32), max(32, round(h * scale / 32) * 32)


def resize_photo(image, canvas=None):
    """The pack's `resize_ref`: [1,H,W,C] -> [1,h,w,3], aspect kept, or cover-cropped to `canvas` (w, h)."""
    import comfy.utils
    tw, th = canvas or _canvas(image.shape[1], image.shape[2])
    samples = image[..., :3].movedim(-1, 1)
    samples = comfy.utils.common_upscale(samples, tw, th, "lanczos", "center" if canvas else "disabled")
    return samples.movedim(1, -1)


def encode_photos(images, vae):
    """1-4 stills -> one fp16 latent [1,24,T,h,w]; several share the first photo's canvas (the pack's stack)."""
    if not 1 <= len(images) <= MAX_PHOTOS:
        raise ValueError(f"A RefMod takes 1 to {MAX_PHOTOS} photos, got {len(images)}")
    images = [img[:1] for img in images]
    canvas = _canvas(images[0].shape[1], images[0].shape[2]) if len(images) > 1 else None
    frames = []
    for img in images:
        z = vae.encode(resize_photo(img, canvas))
        if z.dim() != 5 or z.shape[1] != 24:
            raise ValueError(f"Expected a MiniMax H3 video VAE latent [1,24,T,H,W], got {tuple(z.shape)}: not the H3 VAE")
        frames.append(z.to(torch.float16))
    return torch.cat(frames, dim=2)


def tokens_of(latent):
    """Reference tokens the latent adds to every sampling step (the DiT patchifies 2x2)."""
    return int(latent.shape[2] * (latent.shape[3] // 2) * (latent.shape[4] // 2))


def ref_block(latent):
    """The block core H3 reads from `minimax_refs`, shaped as the pack's `H3RefMod.ref_block(1.0)`."""
    t = latent.shape[2]
    block = {"kind": "video" if t > 1 else "image", "latent_h": latent.shape[3], "latent_w": latent.shape[4], "latent": latent}
    if t > 1:
        block.update(latent_t=t, ref_audio_t=0, audio_latent=None)
    block["refmod"] = True  # the pack's marker for RefMod blocks, kept for anything that reads it
    return block


# ── storage ─────────────────────────────────────────────────────────────────

def refmods_dir():
    import folder_paths
    return os.path.join(folder_paths.models_dir, FOLDER)


def _check_name(name):
    name = (name or "").strip()
    if not NAME_RE.match(name):
        raise ValueError("A RefMod name takes letters, digits, spaces, '-' and '_' (at most 64)")
    if RESERVED_RE.match(name.rstrip(" ")):  # Windows drops trailing spaces too: "CON " is CON
        raise ValueError(f"'{name}' is a name Windows reserves for a device: pick another")
    return name


def list_refmods(directory=None):
    """[{name, tokens}] for every saved RefMod, by name."""
    from safetensors import safe_open
    directory = directory or refmods_dir()
    out = []
    for f in sorted(os.listdir(directory)) if os.path.isdir(directory) else []:
        if not f.endswith(".safetensors"):
            continue
        try:
            with safe_open(os.path.join(directory, f), framework="pt") as h:
                meta = json.loads((h.metadata() or {}).get(META_KEY, "{}"))
            out.append({"name": f[: -len(".safetensors")], "tokens": int(meta.get("tokens", 0))})
        except Exception as e:  # noqa: BLE001 - one unreadable file must not hide the rest
            print(f"[RaccoonH3RefMod] skipped {f}: {e}")
    return out


def save_refmod(name, latent, photos, directory=None):
    """Writes <name>.safetensors and the photos (<name>/<n>.png) it was made from."""
    import numpy as np
    from PIL import Image
    from safetensors.torch import save_file
    name = _check_name(name)
    directory = directory or refmods_dir()
    os.makedirs(os.path.join(directory, name), exist_ok=True)
    meta = {"version": 1, "kind": "video" if latent.shape[2] > 1 else "image", "latent_t": latent.shape[2],
            "latent_h": latent.shape[3], "latent_w": latent.shape[4], "tokens": tokens_of(latent),
            "photos": len(photos), "created": time.strftime("%Y-%m-%dT%H:%M:%S")}
    save_file({"latent": latent.contiguous().cpu()}, os.path.join(directory, f"{name}.safetensors"),
              metadata={META_KEY: json.dumps(meta)})
    photo_dir = os.path.join(directory, name)
    for f in os.listdir(photo_dir):  # a new set replaces the old one whole
        if f.endswith(".png"):
            os.remove(os.path.join(photo_dir, f))
    # A rebuild writes back the pixels it read (8-bit PNG both ways), so the set stays the same.
    for i, img in enumerate(photos):
        Image.fromarray((img[0].clamp(0, 1).cpu().numpy() * 255).round().astype(np.uint8)).save(os.path.join(photo_dir, f"{i}.png"))
    return meta


def load_photos(name, directory=None):
    """The photos a RefMod was made from, as IMAGE tensors, for a rebuild."""
    import numpy as np
    from PIL import Image
    photo_dir = os.path.join(directory or refmods_dir(), _check_name(name))
    files = sorted((f for f in os.listdir(photo_dir) if f[:-4].isdigit() and f.endswith(".png")), key=lambda f: int(f[:-4])) \
        if os.path.isdir(photo_dir) else []
    if not files:
        raise ValueError(f"No stored photos for RefMod '{name}': create it again with photos")
    out = []
    for f in files:
        arr = np.asarray(Image.open(os.path.join(photo_dir, f)).convert("RGB"), dtype=np.float32) / 255.0
        t = torch.from_numpy(arr)[None]
        out.append(t)
    return out


def load_latent(name, directory=None):
    from safetensors.torch import load_file
    path = os.path.join(directory or refmods_dir(), f"{_check_name(name)}.safetensors")
    return load_file(path, device="cpu")["latent"].clone()


# ── nodes ───────────────────────────────────────────────────────────────────

class RaccoonH3RefModCreate:
    """Encode 1-4 photos into a RefMod and save it. With no photos it rebuilds from the stored ones."""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {"name": ("STRING", {"default": ""}), "vae": ("VAE",)},
            "optional": {f"image_{i}": ("IMAGE",) for i in range(1, MAX_PHOTOS + 1)},
        }

    RETURN_TYPES = ()
    FUNCTION = "create"
    OUTPUT_NODE = True
    CATEGORY = "Raccoon/H3"

    @classmethod
    def IS_CHANGED(cls, **_kwargs):
        # Always run: a rebuild with the same name and no photos has identical inputs, and a cached result writes nothing.
        return float("nan")

    def create(self, name, vae, **images):
        name = _check_name(name)
        photos = [images[f"image_{i}"] for i in range(1, MAX_PHOTOS + 1) if images.get(f"image_{i}") is not None]
        if not photos:
            photos = load_photos(name)
        meta = save_refmod(name, encode_photos(photos, vae), photos)
        print(f"[RaccoonH3RefMod] saved '{name}': {meta['photos']} photo(s), {meta['tokens']} reference tokens")
        return {"ui": {"refmod": [{"name": name, "tokens": meta["tokens"]}]}}


class RaccoonH3RefModApply:
    """Append a saved RefMod's block to every entry of an H3 conditioning, as a reference the DiT attends to."""

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"conditioning": ("CONDITIONING",), "refmod": ([m["name"] for m in list_refmods()],)}}

    RETURN_TYPES = ("CONDITIONING",)
    FUNCTION = "apply"
    CATEGORY = "Raccoon/H3"

    @classmethod
    def IS_CHANGED(cls, conditioning=None, refmod=""):
        # A rebuild keeps the name: the file's time is what tells ComfyUI's cache it changed.
        try:
            return os.path.getmtime(os.path.join(refmods_dir(), f"{_check_name(refmod)}.safetensors"))
        except (OSError, ValueError):
            return float("nan")

    def apply(self, conditioning, refmod):
        block = ref_block(load_latent(refmod))
        return ([[t[0], {**t[1], "minimax_refs": list(t[1].get("minimax_refs", [])) + [block]}] for t in conditioning],)


NODE_CLASS_MAPPINGS = {"RaccoonH3RefModCreate": RaccoonH3RefModCreate, "RaccoonH3RefModApply": RaccoonH3RefModApply}
NODE_DISPLAY_NAME_MAPPINGS = {"RaccoonH3RefModCreate": "H3 RefMod: create", "RaccoonH3RefModApply": "H3 RefMod: apply"}


def register():
    """The folder for ComfyUI's model paths, and GET /raccoon/refmods ([{name, tokens}]) for the app's picker."""
    try:
        import folder_paths
        from aiohttp import web
        from server import PromptServer
    except Exception as e:  # noqa: BLE001 - outside ComfyUI (the self-check)
        print(f"[RaccoonH3RefMod] not registered: {e}")
        return
    os.makedirs(refmods_dir(), exist_ok=True)
    folder_paths.add_model_folder_path(FOLDER, refmods_dir())
    inst = getattr(PromptServer, "instance", None)
    if inst is None:
        return

    @inst.routes.get("/raccoon/refmods")
    async def refmods(_request):
        return web.json_response(list_refmods())


# ── self-check ──────────────────────────────────────────────────────────────

class _FakeVae:
    """Records what it was asked to encode; a latent of the H3 VAE's shape (16x spatial, 24 channels)."""

    def __init__(self):
        self.seen = []

    def encode(self, x):
        self.seen.append(tuple(x.shape))
        return torch.full((1, 24, 1, x.shape[1] // 16, x.shape[2] // 16), float(len(self.seen)))


def _find_comfy():
    here = os.path.dirname(os.path.abspath(__file__))
    # The live copy (ComfyUI/custom_nodes/RaccoonVideoNodes), the vendored one (comfyui/vendor-custom-nodes/...), or
    # COMFYUI_DIR for a worktree, which has no ComfyUI of its own.
    for root in (os.environ.get("COMFYUI_DIR", ""), os.path.join(here, "..", ".."), os.path.join(here, "..", "..", "ComfyUI")):
        if os.path.isfile(os.path.join(root, "comfy", "utils.py")):
            return os.path.abspath(root)
    raise SystemExit("self-check: run it inside a ComfyUI tree (custom_nodes/ or comfyui/vendor-custom-nodes/)")


def _self_check():
    import sys
    comfy_root = _find_comfy()
    sys.path.insert(0, comfy_root)

    photo = lambda h, w, v=0.5: torch.full((1, h, w, 3), v)  # noqa: E731

    # One portrait photo: short edge down to 1024, dims /32, never up.
    vae = _FakeVae()
    z = encode_photos([photo(1800, 1200)], vae)
    assert vae.seen == [(1, 1536, 1024, 3)], vae.seen
    assert tuple(z.shape) == (1, 24, 1, 96, 64) and z.dtype == torch.float16, (z.shape, z.dtype)
    vae = _FakeVae()
    encode_photos([photo(512, 640)], vae)
    assert vae.seen == [(1, 512, 640, 3)], vae.seen

    # Two photos stack on the first one's canvas.
    vae = _FakeVae()
    z = encode_photos([photo(1024, 1024), photo(1200, 800)], vae)
    assert vae.seen == [(1, 1024, 1024, 3), (1, 1024, 1024, 3)], vae.seen
    assert tuple(z.shape) == (1, 24, 2, 64, 64), z.shape
    assert tokens_of(z) == 2 * 32 * 32

    for n in (0, MAX_PHOTOS + 1):
        try:
            encode_photos([photo(64, 64)] * n, _FakeVae())
        except ValueError:
            pass
        else:
            raise AssertionError(f"{n} photos accepted")

    b = ref_block(z)
    assert b["kind"] == "video" and b["latent_t"] == 2 and b["ref_audio_t"] == 0 and b["audio_latent"] is None, b
    assert b["latent_h"] == 64 and b["latent_w"] == 64 and b["refmod"] is True and b["latent"] is z
    one = ref_block(z[:, :, :1])
    assert one["kind"] == "image" and "latent_t" not in one, one

    # Storage round trip: the file, its token count, and the photos a rebuild reads back.
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        photos = [torch.rand(1, 96, 64, 3), torch.rand(1, 64, 64, 3), torch.rand(1, 64, 64, 3)]
        save_refmod("anna", z, photos, d)
        assert list_refmods(d) == [{"name": "anna", "tokens": 2048}], list_refmods(d)
        assert torch.equal(load_latent("anna", d), z.cpu())
        back = load_photos("anna", d)
        assert len(back) == 3 and tuple(back[0].shape) == (1, 96, 64, 3)
        assert (back[0] - photos[0]).abs().max() <= 0.5 / 255 + 1e-6
        save_refmod("anna", z, photos[:1], d)  # a rebuild from one photo drops the other two
        assert len(load_photos("anna", d)) == 1
        try:
            save_refmod("../escape", z, photos, d)
        except ValueError:
            pass
        else:
            raise AssertionError("a path in the name was accepted")

    for bad in ("", "../x", "a/b", "x" * 65, " lead"):
        assert not NAME_RE.match(bad), bad
    assert NAME_RE.match("Anna close-up_2")
    for bad in ("CON", "con", "Nul", "COM1", "lpt9", "aux.txt", "PRN "):
        try:
            _check_name(bad)
        except ValueError:
            pass
        else:
            raise AssertionError(f"reserved name {bad!r} accepted")
    for good in ("Connie", "COM10", "LPT0", "console"):
        assert _check_name(good) == good, good
    assert RaccoonH3RefModCreate.IS_CHANGED(name="x") != RaccoonH3RefModCreate.IS_CHANGED(name="x")  # nan: never cached

    # Parity with the pack the A/B measured, when it is installed beside us.
    pack = os.path.join(comfy_root, "custom_nodes", "ComfyUI-MiniMaxH3Mod")
    parity = "skipped (ComfyUI-MiniMaxH3Mod not installed)"
    if os.path.isdir(pack):
        import importlib.util
        spec = importlib.util.spec_from_file_location("refmod_pack_common", os.path.join(pack, "common.py"))
        common = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(common)
        imgs = [torch.rand(1, 1300, 900, 3), torch.rand(1, 1000, 1400, 3)]
        canvas = (max(32, round(900 * min(1.0, 1024 / 900) / 32) * 32), max(32, round(1300 * min(1.0, 1024 / 900) / 32) * 32))
        for img in imgs:
            ours, theirs = resize_photo(img, canvas), common.resize_ref(img, 1024, canvas)
            assert torch.equal(ours, theirs), "resize differs from the pack"
        assert torch.equal(resize_photo(imgs[0]), common.resize_ref(imgs[0], 1024, None))
        spec = importlib.util.spec_from_file_location("refmod_pack_core", os.path.join(pack, "core.py"))
        try:
            core = importlib.util.module_from_spec(spec)
            sys.modules[spec.name] = core  # its dataclass looks itself up there
            spec.loader.exec_module(core)
        except ImportError:
            core = None  # core.py imports its package siblings relatively; checked below by hand instead
        if core is not None:
            mod = core.H3RefMod(name="x", kind="video", latent=z, latent_h=64, latent_w=64, latent_t=2)
            theirs = mod.ref_block(1.0)
            ours = {k: v for k, v in ref_block(z).items() if k != "refmod"}
            assert ours.keys() == theirs.keys() and torch.equal(ours["latent"], theirs["latent"]), (ours.keys(), theirs.keys())
            parity = "ok"
        else:
            parity = "ok (resize; block keys checked against core.py source)"
            src = open(os.path.join(pack, "core.py"), encoding="utf-8").read()
            for key in ('"latent_t"', '"ref_audio_t"', '"audio_latent"', '"latent_h"', '"latent_w"'):
                assert key in src, key
    print(f"h3_refmod self-check ok (parity {parity})")


if __name__ == "__main__":
    _self_check()
