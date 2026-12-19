"""Edit Video's Mark an area (spec docs/superpowers/specs/2026-11-29-edit-video-mark-area-design.md).

RaccoonFollowMark follows a mark drawn on one or more frames ("keys") through a clip with core SAM 3.1:
forwards from each key and, on the reversed frames, backwards. Every frame takes its nearest key. A drawn
shape keeps its shape (owner, 2026-11-29: "your shape, moved"): each frame is SAM's outline of the tracked
object united with the room the user drew beyond that object, moved and scaled with it; the key frame is the
mark as drawn. A Click to select mark has no such room, so it simply bends with the object.

RaccoonH3MaskedRegion regenerates only the marked area of an H3 edit: it writes the source clip's video latent
into the H3 latent and gives it a per-token denoise mask (1 = regenerate), the mechanism RaccoonH3MaskedPrefix
uses for a time span. A mask the latent already carries (a later part's frozen head) wins where it is stricter.
Measured 2026-11-29 (PRISM, the part 2 test round): drift outside the mark ~5/255, the VAE round trip only.

RaccoonSoftMask is the paste-back's Grow + Soft edge over the whole clip, a few frames at a time: core GrowMask and
ImageBlur on each chunk, the values of GrowMask -> MaskToImage -> ImageBlur -> ImageToMask. ImageBlur moves its
whole batch to the GPU (~10 GB for 15 s at the high tier, review 2026-11-29); a chunk is a few hundred MB.

Run this file for its self-check: python h3_marked_area.py
"""

import torch
import torch.nn.functional as F


def slot_frames(slot, frames):
    """The frames one H3 latent slot covers: 5 frames -> 2 slots, then every 17 frames -> 5 slots."""
    if slot < 2:
        return 0, min(5, frames)
    k, j = divmod(slot - 2, 5)
    start = 5 + 17 * k
    return start + (j * 17) // 5, min(frames, start + -(-((j + 1) * 17) // 5))


def nearest_key(frame, keys):
    """The key frame closest to `frame`; a tie goes to the earlier key."""
    return min(keys, key=lambda k: (abs(frame - k), k))


def key_span(key, keys, frames):
    """(first, last) frame, inclusive, that `key` is the nearest key for (`nearest_key`'s rule, ties to the earlier
    key): the only frames its follow is read on, so the only frames it is tracked over."""
    ks = sorted(set(keys))
    i = ks.index(key)
    first = 0 if i == 0 else (ks[i - 1] + key) // 2 + 1
    last = frames - 1 if i == len(ks) - 1 else (key + ks[i + 1]) // 2
    return first, last


def mask_box(mask):
    """(x0, y0, x1, y1) of the pixels above 0.5, end-exclusive; None when nothing is marked."""
    ys, xs = torch.nonzero(mask > 0.5, as_tuple=True)
    if len(xs) == 0:
        return None
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def move_mask(mask, box_from, box_to):
    """`mask` moved and scaled so that `box_from` lands on `box_to` (nearest sampling, same size)."""
    h, w = mask.shape
    fx0, fy0, fx1, fy1 = box_from
    tx0, ty0, tx1, ty1 = box_to
    sx = (fx1 - fx0) / max(tx1 - tx0, 1)
    sy = (fy1 - fy0) / max(ty1 - ty0, 1)
    ys = torch.arange(h, dtype=torch.float32)
    xs = torch.arange(w, dtype=torch.float32)
    src_y = ((ys + 0.5 - ty0) * sy + fy0 - 0.5).round().long()
    src_x = ((xs + 0.5 - tx0) * sx + fx0 - 0.5).round().long()
    inside = ((src_y >= 0) & (src_y < h))[:, None] & ((src_x >= 0) & (src_x < w))[None, :]
    out = mask[src_y.clamp(0, h - 1)][:, src_x.clamp(0, w - 1)]
    return torch.where(inside, out, torch.zeros_like(out))


def extra_room(mark, outline, margin=5):
    """What the user drew beyond the object SAM found on the key frame (the outline grown by `margin` px, so its
    edge is not counted). A Click to select mark has none; a rectangle around a cup has the rectangle's rim."""
    k = 2 * margin + 1
    grown = F.max_pool2d(outline.to(torch.float32)[None, None], k, stride=1, padding=margin)[0, 0]
    return ((mark > 0.5) & (grown < 0.5)).to(torch.float32)


def soft_mask(mask, grow, blur_radius, sigma, grow_fn, blur_fn, chunk=16):
    """Grow then blur each frame of a [T, H, W] mask, `chunk` frames at a time (both work frame by frame, so
    chunking changes no value). `grow_fn(mask, grow)` and `blur_fn(image [B, H, W, 1], radius, sigma)` are core's."""
    out = torch.empty(mask.shape, dtype=torch.float32)
    for a in range(0, mask.shape[0], chunk):
        m = mask[a:a + chunk]
        if grow:
            m = grow_fn(m, grow)
        if blur_radius > 0:
            m = blur_fn(m[..., None], blur_radius, sigma)[..., 0]
        out[a:a + chunk] = m.to("cpu", torch.float32)
    return out


def region_masks(mask_frames, t, h, w, prior):
    """Per-frame pixel masks [N, H, W] -> the H3 video denoise mask [t, h, w]: a latent cell regenerates when any
    pixel it covers is marked, a slot when any of its frames is; `prior` [t, h, w] wins where it is stricter."""
    cells = F.adaptive_max_pool2d(mask_frames.to(torch.float32)[:, None], (h, w))[:, 0]
    n = cells.shape[0]
    slots = torch.stack([cells[a:b].amax(0) for a, b in (slot_frames(s, n) for s in range(t))])
    return slots if prior is None else torch.minimum(slots, prior.to(slots))


class RaccoonH3MaskedRegion:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"latent": ("LATENT",), "vae": ("VAE",), "images": ("IMAGE",), "mask": ("MASK",)}}

    RETURN_TYPES = ("LATENT",)
    FUNCTION = "build"
    CATEGORY = "Raccoon/video"
    DESCRIPTION = "Regenerate only the marked area of an H3 edit; the rest keeps the source clip's latent."

    def build(self, latent, vae, images, mask):
        import comfy.nested_tensor
        from comfy_extras.nodes_minimax_h3 import _resize

        samples = latent["samples"]
        if not isinstance(samples, comfy.nested_tensor.NestedTensor):
            raise ValueError("RaccoonH3MaskedRegion needs an H3 audio-video latent")
        target_v, target_a = samples.unbind()
        _, _, t, h, w = target_v.shape
        frames = _resize(images, w * 16, h * 16, "center")
        src = vae.encode(frames)
        if src.shape[2] != t:
            raise ValueError("the clip encodes to %d latent frames, the latent has %d" % (src.shape[2], t))
        m = mask.to(torch.float32)
        if m.shape[0] < images.shape[0]:
            m = torch.cat([m, m[-1:].expand(images.shape[0] - m.shape[0], -1, -1)])
        # the mask crops like the frames, so the two line up
        m = _resize(m[..., None].expand(-1, -1, -1, 3), w * 16, h * 16, "center")[..., 0]

        prior_v = prior_a = None
        if latent.get("noise_mask") is not None:
            prior_v, prior_a = latent["noise_mask"].unbind()
        vm = region_masks(m, t, h, w, None if prior_v is None else prior_v[0, 0])
        src = src.to(target_v.device, target_v.dtype)
        v = src if prior_v is None else torch.where(prior_v.to(target_v.device) == 0, target_v, src)
        vmask = vm[None, None].to(target_v.device)
        amask = prior_a if prior_a is not None else torch.ones(
            (target_a.shape[0], 1) + tuple(target_a.shape[2:]), device=target_a.device)
        out = dict(latent)
        out["samples"] = comfy.nested_tensor.NestedTensor((v, target_a.clone()))
        out["noise_mask"] = comfy.nested_tensor.NestedTensor((vmask, amask))
        return (out,)


class RaccoonFollowMark:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "images": ("IMAGE",),
                "masks": ("MASK", {"tooltip": "One mask per key, in the order of key_frames"}),
                "key_frames": ("STRING", {"default": "0"}),
                "follow": ("BOOLEAN", {"default": True}),
            },
            "optional": {"model": ("MODEL", {"tooltip": "The SAM 3 checkpoint; needed when follow is on"})},
        }

    RETURN_TYPES = ("MASK",)
    FUNCTION = "follow_mark"
    CATEGORY = "Raccoon/video"
    DESCRIPTION = "Follow marks drawn on some frames through the whole clip with SAM 3.1 (or hold them still)."

    def follow_mark(self, images, masks, key_frames, follow, model=None):
        keys = [int(k) for k in key_frames.split(",") if k.strip()]
        if len(keys) != masks.shape[0] or not keys:
            raise ValueError("%d key frames for %d masks" % (len(keys), masks.shape[0]))
        n, height, width = images.shape[0], images.shape[1], images.shape[2]
        keys = [min(max(k, 0), n - 1) for k in keys]
        drawn = (F.interpolate(masks.to(torch.float32)[:, None], size=(height, width), mode="nearest")[:, 0] > 0.5)
        drawn = drawn.to(torch.float32)
        key_index = {k: i for i, k in enumerate(keys)}
        out = torch.zeros(n, height, width)
        if not follow:
            for f in range(n):
                out[f] = drawn[key_index[nearest_key(f, keys)]]
            return (out,)
        if model is None:
            raise ValueError("Follow it needs the SAM 3 model")

        # Each key is tracked forwards and backwards over its own span only: the frames nearer to it than to any
        # other key (8 keys on a 15 s clip used to track the whole clip 8 times). The tracker is memory-based and
        # walks frame by frame, so a span's outlines are the ones the whole-clip track gave on those frames.
        outlines = {}
        for k in sorted(set(keys)):
            mark = drawn[key_index[k]]
            first, last = key_span(k, keys, n)
            fwd = self._track(images[k:last + 1], model, mark)
            bwd = self._track(images[first:k + 1].flip(0), model, mark).flip(0)[:-1] if first < k else fwd[:0]
            outlines[k] = (first, torch.cat([bwd, fwd]) > 0.5)
        for f in range(n):
            k = nearest_key(f, keys)
            mark = drawn[key_index[k]]
            if f == k:
                out[f] = mark
                continue
            first, span = outlines[k]
            outline = span[f - first].to(torch.float32).cpu()
            key_outline = span[k - first].to(torch.float32).cpu()
            b_key, b_f = mask_box(key_outline), mask_box(outline)
            if b_f is None:
                continue
            # Only the room drawn beyond the object rides along: the selected object itself bends with SAM's
            # outline (a rigidly moved copy of it spilled onto her chest as the hoodie opened, 2026-11-29).
            room = extra_room(mark, key_outline)
            moved = move_mask(room, b_key, b_f) if b_key and room.any() else torch.zeros_like(mark)
            out[f] = torch.maximum(outline, moved)
        return (out,)

    @staticmethod
    def _track(frames, model, mark):
        from comfy_extras.nodes_sam3 import SAM3_TrackToMask, SAM3_VideoTrack

        track = SAM3_VideoTrack.execute(frames, model, initial_mask=mark[None], detection_threshold=0.5,
                                        max_objects=1, detect_interval=1).result[0]
        return SAM3_TrackToMask.execute(track).result[0].to(torch.float32).cpu()


class RaccoonSoftMask:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "mask": ("MASK",),
            "grow": ("INT", {"default": 16, "min": 0, "max": 512, "tooltip": "Pixels the mask grows by (core GrowMask)."}),
            "blur_radius": ("INT", {"default": 12, "min": 0, "max": 31, "tooltip": "Soft edge (core ImageBlur); 0 = none."}),
            "sigma": ("FLOAT", {"default": 6.0, "min": 0.1, "max": 10.0, "step": 0.1}),
        }}

    RETURN_TYPES = ("MASK",)
    FUNCTION = "soften"
    CATEGORY = "Raccoon/video"

    def soften(self, mask, grow, blur_radius, sigma):
        from comfy_extras.nodes_mask import GrowMask
        from comfy_extras.nodes_post_processing import Blur

        mask = mask.reshape((-1, mask.shape[-2], mask.shape[-1]))
        return (soft_mask(mask, grow, blur_radius, sigma,
                          lambda m, g: GrowMask.execute(m, g, True).result[0],
                          lambda im, r, sg: Blur.execute(im, r, sg).result[0]),)


NODE_CLASS_MAPPINGS = {"RaccoonFollowMark": RaccoonFollowMark, "RaccoonH3MaskedRegion": RaccoonH3MaskedRegion,
                       "RaccoonSoftMask": RaccoonSoftMask}
NODE_DISPLAY_NAME_MAPPINGS = {
    "RaccoonFollowMark": "Follow a Mark Through a Clip (SAM 3.1)",
    "RaccoonH3MaskedRegion": "H3 Masked Region (edit only the mark)",
    "RaccoonSoftMask": "Grow + Soften a Mask Clip (in chunks)",
}


if __name__ == "__main__":
    spans = [slot_frames(s, 124) for s in range(37)]
    assert spans[-1][1] == 124 and all(b > a for a, b in spans)
    assert {f for a, b in spans for f in range(a, b)} == set(range(124))
    assert slot_frames(0, 124) == slot_frames(1, 124) == (0, 5)

    assert nearest_key(28, [0, 57]) == 0
    assert nearest_key(29, [0, 57]) == 57
    assert nearest_key(5, [0, 10]) == 0  # a tie goes to the earlier key
    assert nearest_key(40, [0, 57]) == 57

    # A key's span is exactly the frames it is the nearest key for: together the spans cover the clip once.
    for ks, n in (([0], 124), ([0, 57], 124), ([10, 11, 60, 123], 124), ([5, 30, 31, 90], 100), ([7], 8)):
        for k in ks:
            a, b = key_span(k, ks, n)
            assert [f for f in range(n) if nearest_key(f, ks) == k] == list(range(a, b + 1)), (ks, k, a, b)
    assert key_span(57, [0, 57], 124) == (29, 123)

    # follow_mark reads each frame's outline off its nearest key's span, and tracks each frame about once. A stub
    # tracker answers each frame's own red channel, where frame f holds one blob at column f.
    n = 40
    clip_images = torch.zeros(n, 8, 48, 3)
    for f in range(n):
        clip_images[f, 2:6, f:f + 4, 0] = 1
    tracked = []
    real_track = RaccoonFollowMark._track
    RaccoonFollowMark._track = staticmethod(lambda frames, model, mark: tracked.append(len(frames)) or frames[..., 0])
    key_masks = clip_images[[3, 20, 21], ..., 0]
    (followed,) = RaccoonFollowMark().follow_mark(clip_images, key_masks, "3,20,21", True, model=object())
    RaccoonFollowMark._track = real_track
    assert torch.equal(followed, clip_images[..., 0])
    assert sum(tracked) <= n + 3, tracked  # every frame once, a key frame at most once more (the old way: 3 × 41)

    block = torch.zeros(80, 80)
    block[10:20, 10:20] = 1
    moved = move_mask(block, (10, 10, 20, 20), (30, 40, 50, 60))
    assert abs(float(moved.sum()) - 400) <= 4, float(moved.sum())
    assert float(moved[40:60, 30:50].mean()) > 0.98
    assert mask_box(torch.zeros(8, 8)) is None
    assert mask_box(block) == (10, 10, 20, 20)

    # Only what was drawn outside the object rides along: a selected object adds nothing, a rectangle its room.
    obj = torch.zeros(80, 80)
    obj[30:50, 30:50] = 1
    assert float(extra_room(obj, obj).sum()) == 0
    rect = torch.zeros(80, 80)
    rect[20:60, 20:60] = 1
    room = extra_room(rect, obj)
    assert float(room[40, 40]) == 0 and float(room[22, 22]) == 1
    assert 0 < float(room.sum()) < float(rect.sum() - obj.sum())

    t, h, w = 37, 4, 4
    empty = region_masks(torch.zeros(124, 64, 64), t, h, w, None)
    assert empty.shape == (t, h, w) and float(empty.max()) == 0
    prior = torch.ones(t, h, w)
    prior[0] = 0
    strict = region_masks(torch.ones(124, 64, 64), t, h, w, prior)
    assert float(strict[0].max()) == 0 and float(strict[1:].min()) == 1

    # Chunks change no value: a per-frame grow and blur over 40 frames in chunks of 16 equal one pass over all.
    clip = (torch.rand(40, 24, 24) > 0.8).float()
    g = lambda m, n: F.max_pool2d(m[:, None], 2 * n + 1, 1, n)[:, 0]
    bl = lambda im, r, s: F.avg_pool2d(im.permute(0, 3, 1, 2), 2 * r + 1, 1, r, count_include_pad=False).permute(0, 2, 3, 1)
    whole = soft_mask(clip, 2, 3, 1.5, g, bl, chunk=40)
    assert torch.equal(soft_mask(clip, 2, 3, 1.5, g, bl, chunk=16), whole)
    assert torch.equal(soft_mask(clip, 0, 0, 1.0, g, bl), clip)
    print("h3_marked_area: ok")
