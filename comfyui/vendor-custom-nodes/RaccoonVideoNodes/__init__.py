"""RaccoonVideoNodes — Raccoon Studio's LTX 2.3 video prompt + LoRA nodes."""

from .node import NODE_CLASS_MAPPINGS as _PROMPT_NODES, NODE_DISPLAY_NAME_MAPPINGS as _PROMPT_NAMES
from .lora_forge import NODE_CLASS_MAPPINGS as _LORA_NODES, NODE_DISPLAY_NAME_MAPPINGS as _LORA_NAMES
from .tiled_vae_decode import NODE_CLASS_MAPPINGS as _DECODE_NODES, NODE_DISPLAY_NAME_MAPPINGS as _DECODE_NAMES
# Vendored from 10S_Nodes so the video workflow no longer needs that pack — and,
# with the CoreModelPatcher unwrap in latent_upsampler_tiled, so ComfyUI core is
# no longer pinned to keep one node importable. See LICENSE-10S_Nodes.
from .latent_upsampler_tiled import NODE_CLASS_MAPPINGS as _UPSAMPLER_NODES, NODE_DISPLAY_NAME_MAPPINGS as _UPSAMPLER_NAMES
from .ltx_reference_conditioning import NODE_CLASS_MAPPINGS as _REFCOND_NODES, NODE_DISPLAY_NAME_MAPPINGS as _REFCOND_NAMES
from .ltx_reference_enable import NODE_CLASS_MAPPINGS as _REFEN_NODES, NODE_DISPLAY_NAME_MAPPINGS as _REFEN_NAMES
# Identity lock for i2v. Swaps in for reference conditioning (both inject
# reference tokens — see ltx_face_identity.py) and needs ltx_reference_enable at
# >= v1.9.6, which is why that file was bumped to v1.9.7 alongside it.
from .ltx_face_identity import NODE_CLASS_MAPPINGS as _FACEID_NODES, NODE_DISPLAY_NAME_MAPPINGS as _FACEID_NAMES
# H3 continuation that freezes the previous tail (video + audio) in the latent.
from .h3_masked_prefix import NODE_CLASS_MAPPINGS as _H3MASK_NODES, NODE_DISPLAY_NAME_MAPPINGS as _H3MASK_NAMES
# Edit Video's Mark an area: follow a mark through a clip, regenerate only the marked area.
from .h3_marked_area import NODE_CLASS_MAPPINGS as _H3AREA_NODES, NODE_DISPLAY_NAME_MAPPINGS as _H3AREA_NAMES
# H3 RefMod: a saved face encode added to H3's reference tokens (the Tools page makes one, every H3 mode can use it).
from .h3_refmod import NODE_CLASS_MAPPINGS as _REFMOD_NODES, NODE_DISPLAY_NAME_MAPPINGS as _REFMOD_NAMES, register as _register_refmod
# Edit Video's New sound: the new soundtrack on the original clip, its video stream copied.
from .sound_mux import NODE_CLASS_MAPPINGS as _SOUND_NODES, NODE_DISPLAY_NAME_MAPPINGS as _SOUND_NAMES
# Edit Video's Follow an edited frame: the edited frame's colour, matched in its followed region.
from .follow_frame_colour import NODE_CLASS_MAPPINGS as _FRAMECOL_NODES, NODE_DISPLAY_NAME_MAPPINGS as _FRAMECOL_NAMES
# ...and its Viggle engine: Viggle Remake's nodes under our own names (Apache-2.0, see LICENSE-Viggle-Remake). It imports
# ComfyUI internals (comfy.audio, comfy.nested_tensor): on a ComfyUI without them only Viggle goes, not the whole pack.
try:
    from .viggle_remake import NODE_CLASS_MAPPINGS as _VIGGLE_NODES, NODE_DISPLAY_NAME_MAPPINGS as _VIGGLE_NAMES
except Exception as e:  # noqa: BLE001
    print(f"[RaccoonVideo] Viggle Remake nodes not loaded: {e}")
    _VIGGLE_NODES, _VIGGLE_NAMES = {}, {}

NODE_CLASS_MAPPINGS = {
    **_PROMPT_NODES,
    **_LORA_NODES,
    **_DECODE_NODES,
    **_UPSAMPLER_NODES,
    **_REFCOND_NODES,
    **_REFEN_NODES,
    **_FACEID_NODES,
    **_H3MASK_NODES,
    **_H3AREA_NODES,
    **_REFMOD_NODES,
    **_SOUND_NODES,
    **_FRAMECOL_NODES,
    **_VIGGLE_NODES,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    **_PROMPT_NAMES,
    **_LORA_NAMES,
    **_DECODE_NAMES,
    **_UPSAMPLER_NAMES,
    **_REFCOND_NAMES,
    **_REFEN_NAMES,
    **_FACEID_NAMES,
    **_H3MASK_NAMES,
    **_H3AREA_NAMES,
    **_REFMOD_NAMES,
    **_SOUND_NAMES,
    **_FRAMECOL_NAMES,
    **_VIGGLE_NAMES,
}

# ASCII only, deliberately. This runs at import, and ComfyUI is launched with
# stdout redirected to a logfile -- on Windows that stream can be cp1252, where a
# single em-dash or a display name's decorative glyph raises UnicodeEncodeError.
# That exception propagates out of __init__, so ComfyUI registers NONE of this
# pack's nodes and video fails with `missing_node_type` and no obvious cause.
# The registered ids are ASCII by construction; the display names are not.
print("[RaccoonVideo] loaded: " + ", ".join(sorted(NODE_CLASS_MAPPINGS)))

# comfy-kitchen's Triton kernels index in int32: long H3 clips crash, long LTX
# clips silently lose their ending - see triton_int32.py. Guarded like the print
# above: a failure here must never drop the pack's nodes.
try:
    from .triton_int32 import install as _install_triton_int32
    _n = _install_triton_int32()
    if _n:
        print("[RaccoonVideo] triton int32 guard on %d comfy-kitchen functions" % _n)
except Exception as e:
    print("[RaccoonVideo] triton int32 guard not installed: %r" % (e,))

# Its model folder and GET /raccoon/refmods. Guarded like the guard above.
try:
    _register_refmod()
except Exception as e:
    print("[RaccoonVideo] RefMod route not registered: %r" % (e,))

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS"]
