"""Edit Video's Follow an edited frame (spec docs/superpowers/specs/2026-11-30-edit-video-new-tasks-design.md, part 3).

RaccoonFollowFrameColour fixes the colour of a first-frame edit. The edit carries the edited frame's change through
the clip, but off in hue from the first frame (the round of 2026-11-29: a cherry jacket against the edit's brick red,
a*b* 9-12 away). This node:
1. finds the changed area: the source's frame 0 against the edited frame, a Lab difference over `threshold`, cleaned
   (specks and small holes removed) and grown a little. An empty or near-full change (nothing changed, or a Relight
   that changed everything) skips the match and leaves the frames untouched;
2. computes ONE Lab transfer (mean/std per channel) at frame 0, the render's region onto the edited frame's region;
3. finds the changed area again on EVERY frame, the render against the same source frame (an Exactly edit keeps the
   take's motion), and applies the transfer there through a soft edge. Fixed at frame 0 on purpose: matching each frame
   would erase the clip's own shading.
Following the frame-0 area with SAM 3.1 (RaccoonFollowMark, the first build) lost it mid-clip on every seed of the
2026-11-30 measurement (frames 68-72 of 124: the colour jumped back); the per-frame difference holds to the last frame.
Ported from the round's app/live/edit-new-tasks-colormatch.py (numpy, offline), here in torch, one frame at a time.

Run this file for its self-check: python follow_frame_colour.py
"""

import torch
import torch.nn.functional as F

_M = torch.tensor([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]])
_WHITE = _M.sum(1)

# The changed area's defaults (tuned on the round's jacket, hair and a Relight edit: see the spec, "Measured (Plan 2)").
THRESHOLD = 12.0
CLEAN = 3
GROW = 8
SOFT = 6
# A changed region smaller than this share of the largest one is a redraw (leaves, a grille), not the edit.
KEEP = 0.1
# A change outside these shares of the frame is no single region: nothing changed, or everything did.
MIN_SHARE, MAX_SHARE = 0.005, 0.6
# How far (px) a region may move between two frames and still count as the same one.
REACH = 32
# How far (a*b*) a region's mean in the render may be from the edit's own render colour at frame 0 and still be the
# edit: shading moves a*b* little (the round's jacket 1.3-1.5), a redraw of another thing far more (leaves vs hair ~30+).
EDIT_AB = 25.0
# A near-uniform region has std ~0: its ratio would blow the colours up.
STD_RATIO = (0.5, 2.0)


def to_lab(rgb):
    """sRGB [..., 3] in 0-1 -> CIE Lab (D65)."""
    c = rgb.to(torch.float32)
    c = torch.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
    xyz = (c @ _M.T.to(c)) / _WHITE.to(c)
    f = torch.where(xyz > 0.008856, xyz.clamp_min(0) ** (1 / 3), 7.787 * xyz + 16 / 116)
    return torch.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def to_rgb(lab):
    """CIE Lab (D65) -> sRGB [..., 3] in 0-1, clamped."""
    fy = (lab[..., 0] + 16) / 116
    f = torch.stack([fy + lab[..., 1] / 500, fy, fy - lab[..., 2] / 200], -1)
    xyz = torch.where(f ** 3 > 0.008856, f ** 3, (f - 16 / 116) / 7.787) * _WHITE.to(lab)
    c = (xyz @ torch.linalg.inv(_M).T.to(lab)).clamp(0, 1)
    return torch.where(c > 0.0031308, 1.055 * c ** (1 / 2.4) - 0.055, 12.92 * c).clamp(0, 1)


def cover(image, width, height):
    """[B, H, W, 3] scaled to cover width x height, then centre-cropped ((src - dst) // 2), as VideoHelperSuite crops."""
    h, w = image.shape[1], image.shape[2]
    if (w, h) == (width, height):
        return image
    s = max(width / w, height / h)
    sw, sh = max(width, round(w * s)), max(height, round(h * s))
    scaled = F.interpolate(image.movedim(-1, 1), size=(sh, sw), mode="bilinear", antialias=True, align_corners=False)
    left, top = (sw - width) // 2, (sh - height) // 2
    return scaled.movedim(1, -1)[:, top:top + height, left:left + width].clamp(0, 1)


def _dilate(m, r):
    return m if r <= 0 else F.max_pool2d(m[None, None].float(), 2 * r + 1, 1, r)[0, 0] > 0.5


def _erode(m, r):
    return m if r <= 0 else ~_dilate(~m, r)


def _main_regions(m, keep=KEEP):
    """Only the connected regions of at least `keep` x the largest one's area (scipy ships with ComfyUI core)."""
    from scipy import ndimage

    labels, n = ndimage.label(m.cpu().numpy())
    if n <= 1:
        return m
    sizes = torch.from_numpy(ndimage.sum_labels(m.cpu().numpy(), labels, range(1, n + 1)))
    kept = torch.cat([torch.zeros(1, dtype=torch.bool), sizes >= keep * sizes.max()])
    return kept[torch.from_numpy(labels).long()].to(m.device)


def touching(m, ref):
    """The connected regions of `m` that overlap `ref` (both bool [H, W])."""
    from scipy import ndimage

    labels, n = ndimage.label(m.cpu().numpy())
    if n == 0:
        return m
    hit = torch.zeros(n + 1, dtype=torch.bool)
    hit[torch.from_numpy(labels)[ref.cpu()].long().unique()] = True
    hit[0] = False
    return hit[torch.from_numpy(labels).long()].to(m.device)


def like_colour(m, lab, ref_ab, prev, tol=None):
    """The connected regions of `m` whose mean a*b* in `lab` ([H, W, 3]) is within `tol` of `ref_ab`: the edit's own
    colour. A redraw beside the edit (leaves by the hair) can be bigger than it and within reach; its colour is not.
    The region overlapping `prev` most IS the edit and is never gated: in shade a saturated colour's a*b* falls towards
    0 (a red at 60 % brightness is ~29 away), and dropping it let the colour pop back (final review #2)."""
    from scipy import ndimage

    tol = EDIT_AB if tol is None else tol
    labels, n = ndimage.label(m.cpu().numpy())
    if n == 0:
        return m
    idx = range(1, n + 1)
    ab = lab[..., 1:].cpu().numpy()
    means = torch.tensor([[float(v) for v in ndimage.mean(ab[..., c], labels, idx)] for c in (0, 1)], dtype=torch.float32).T
    kept = torch.cat([torch.zeros(1, dtype=torch.bool), (means - ref_ab.cpu().float()).norm(dim=-1) <= tol])
    overlap = torch.from_numpy(ndimage.sum_labels(prev.cpu().numpy(), labels, idx))
    if float(overlap.max()) > 0:
        kept[1 + int(overlap.argmax())] = True
    return kept[torch.from_numpy(labels).long()].to(m.device)


def changed_area(src, edited, threshold=THRESHOLD, clean=CLEAN, grow=GROW, main=True):
    """Bool [H, W]: where `edited` differs from `src` (both [H, W, 3], 0-1) by more than `threshold` (Lab dE76),
    opened (specks gone) and closed (small holes filled) by `clean` px, with `main` only its main regions (edit models
    redraw a little everywhere: leaves, a grille), then grown by `grow` px."""
    m = (to_lab(src) - to_lab(edited)).norm(dim=-1) > threshold
    m = _dilate(_erode(m, clean), clean)
    m = _erode(_dilate(m, clean), clean)
    return _dilate(_main_regions(m) if main else m, grow)


def colour_transfer(render0, edited, mask):
    """One Lab mean/std transfer, the render's frame-0 region onto the edited frame's; returns lab -> lab.
    The std ratio is held to STD_RATIO, so a near-uniform region cannot blow the colours up."""
    a, b = to_lab(render0)[mask], to_lab(edited)[mask]
    ms, mr = a.mean(0), b.mean(0)
    ratio = (b.std(0) / a.std(0).clamp_min(1e-6)).clamp(*STD_RATIO)

    def move(lab):
        return (lab - ms.to(lab)) * ratio.to(lab) + mr.to(lab)
    move.ratio = ratio
    return move


def _soften(mask, soft):
    """[H, W] float mask blurred by a Gaussian of radius `soft` (sigma soft / 2)."""
    if soft <= 0:
        return mask
    x = torch.arange(-soft, soft + 1, dtype=torch.float32, device=mask.device)
    k = torch.exp(-0.5 * (x / max(soft / 2, 0.1)) ** 2)
    k = k / k.sum()
    m = F.pad(mask[None, None], (soft, soft, soft, soft), mode="replicate")
    m = F.conv2d(m, k.view(1, 1, 1, -1))
    return F.conv2d(m, k.view(1, 1, -1, 1))[0, 0]


def match_frames(images, masks, move, soft=SOFT, device="cpu"):
    """Each frame [T, H, W, 3]: `move` inside its mask (soft edge `soft` px), the frame itself outside. Only the box
    around the soft mask is converted (on `device`); a frame whose mask is empty is passed through."""
    out = images.clone()
    for i in range(images.shape[0]):
        s = _soften(masks[i].to(device, torch.float32), soft)
        ys, xs = torch.nonzero(s > 0, as_tuple=True)
        if len(xs) == 0:
            continue
        y0, y1, x0, x1 = int(ys.min()), int(ys.max()) + 1, int(xs.min()), int(xs.max()) + 1
        frame = images[i, y0:y1, x0:x1, :3].to(device, torch.float32)
        w = s[y0:y1, x0:x1, None]
        moved = to_rgb(move(to_lab(frame)))
        out[i, y0:y1, x0:x1, :3] = torch.where(w > 0, frame * (1 - w) + moved * w, frame).to(out)
    return out


def _device():
    """ComfyUI's device when running inside it; the GPU or the CPU for the self-check."""
    try:
        import comfy.model_management

        return comfy.model_management.get_torch_device()
    except ImportError:
        return "cuda" if torch.cuda.is_available() else "cpu"


class RaccoonFollowFrameColour:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "images": ("IMAGE", {"tooltip": "The rendered clip, after the parts are joined"}),
            "source": ("IMAGE", {"tooltip": "The clip as loaded for the edit, as long as the render"}),
            "edited": ("IMAGE", {"tooltip": "The edited first frame"}),
            "threshold": ("FLOAT", {"default": THRESHOLD, "min": 1.0, "max": 100.0, "step": 0.5}),
            "grow": ("INT", {"default": GROW, "min": 0, "max": 128}),
            "soft": ("INT", {"default": SOFT, "min": 0, "max": 64}),
        }}

    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "run"
    CATEGORY = "Raccoon/video"
    DESCRIPTION = "Bring a first-frame edit's changed region back to the edited frame's colour, on every frame."

    def run(self, images, source, edited, threshold, grow, soft):
        n, h, w = images.shape[0], images.shape[1], images.shape[2]
        device = _device()
        frame_of = lambda clip, i: cover(clip[i:i + 1, ..., :3].to(device, torch.float32), w, h)[0]
        edited = frame_of(edited, 0)
        key = changed_area(frame_of(source, 0), edited, threshold, CLEAN, grow)
        share = float(key.float().mean())
        if not MIN_SHARE <= share <= MAX_SHARE:
            print("[RaccoonVideo] colour match skipped: the changed area is %.1f%% of the frame" % (share * 100))
            return (images,)
        render0 = frame_of(images, 0)
        move = colour_transfer(render0, edited, key)
        # The edit's own colour in the render: a redraw beside it is changed too, in another colour. Read off the TIGHT
        # change, as each frame's regions are: the grown key's ring of background diluted it until a small saturated
        # edit failed its own gate (final review #1).
        tight = changed_area(frame_of(source, 0), edited, threshold, CLEAN, 0)
        ref_ab = to_lab(render0)[tight if tight.any() else key][:, 1:].mean(0)
        # Each frame's region: the render against the same source frame (an Exactly edit keeps the take's motion),
        # only the parts that touch the previous frame's region, starting from the edit itself: what the render
        # redrew elsewhere (a tree, a grille) is changed too, but is not the edit. An empty frame keeps the last region.
        # The size rule only among the regions that touch: over the whole frame, a redraw ten times the edit's size
        # elsewhere dropped the edit there; with no size rule, small redraws beside it were pulled in and grew. And
        # only regions in the edit's colour: a redraw bigger than the edit beside it was kept, then spread (re-review #2).
        masks, prev = [], key
        for i in range(n):
            frame = frame_of(images, i)
            m = changed_area(frame_of(source, min(i, source.shape[0] - 1)), frame, threshold, CLEAN, 0, main=False)
            m = _dilate(_main_regions(like_colour(touching(m, _dilate(prev, REACH)), to_lab(frame), ref_ab, prev)), grow)
            masks.append(m)
            if m.any():
                prev = m
        masks = torch.stack(masks)
        print("[RaccoonVideo] colour match: changed area %.1f%% of frame 0, %d frames" % (share * 100, n))
        return (match_frames(images, masks, move, soft, device),)


NODE_CLASS_MAPPINGS = {"RaccoonFollowFrameColour": RaccoonFollowFrameColour}
NODE_DISPLAY_NAME_MAPPINGS = {"RaccoonFollowFrameColour": "Match an Edited Frame's Colours"}


def self_check():
    g = torch.Generator().manual_seed(0)
    rgb = torch.randint(0, 256, (64, 64, 3), generator=g).float() / 255
    back = (to_rgb(to_lab(rgb)) * 255).round()
    assert (back - (rgb * 255).round()).abs().max() <= 1, "Lab round trip"
    red = to_lab(torch.tensor([[1.0, 0.0, 0.0]]))
    assert torch.allclose(red, torch.tensor([[53.24, 80.09, 67.20]]), atol=0.1), "pure red in Lab"

    # A recoloured square is found; faint noise and single changed pixels (specks) are not.
    noisy = (rgb + (torch.rand(rgb.shape, generator=g) - 0.5) * 4 / 255).clamp(0, 1)
    edited = noisy.clone()
    edited[20:40, 20:40] = torch.tensor([150, 40, 30]) / 255
    for y, x in ((3, 5), (55, 50), (10, 58)):
        edited[y, x] = torch.tensor([20, 200, 220]) / 255
    mask = changed_area(rgb, edited, threshold=12.0, clean=1, grow=2)
    assert bool(mask[20:40, 20:40].all()), "the square is changed"
    room = torch.zeros(64, 64, dtype=torch.bool)
    room[17:43, 17:43] = True
    assert not bool((mask & ~room).any()), "nothing beyond the grown square (specks and noise are not changes)"

    # Edit models redraw a little everywhere (leaves, a car grille): a blob well under the main region is dropped,
    # a second real region (a tenth of the main one or more) is kept.
    big = torch.zeros(96, 96, 3)
    changed = big.clone()
    changed[10:40, 10:40] = 0.8   # the main change, 900 px
    changed[70:76, 70:76] = 0.8   # a blob, 36 px: 4 %
    changed[60:72, 10:22] = 0.8   # a second region, 144 px: 16 %
    mask = changed_area(big, changed, threshold=12.0, clean=1, grow=0)
    assert bool(mask[10:40, 10:40].all()) and bool(mask[60:72, 10:22].all()), "both regions kept"
    assert not bool(mask[70:76, 70:76].any()), "the blob dropped"

    # The node skips an empty or near-full change and returns the frames untouched.
    clip = torch.rand(5, 32, 32, 3, generator=g)
    node = RaccoonFollowFrameColour()
    brighter = to_rgb(to_lab(clip[:1]) + torch.tensor([40.0, 0, 0]))
    for frame in (clip[:1], brighter):
        (out,) = node.run(clip, clip, frame, 12.0, 2, 2)
        assert out is clip, "skipped"

    # A change that moves: found again on EVERY frame (the render against the same source frame), each frame's region
    # brought to the edited colour, everything else bit-exact. No tracking to lose it.
    src = torch.rand(6, 96, 160, 3, generator=g) * 0.3 + 0.35   # a dull, noisy background
    render = src.clone()
    for i in range(6):
        src[i, 14:30, 6 + 6 * i:22 + 6 * i] = 0.5                              # the grey hoodie, walking right
        render[i, 14:30, 6 + 6 * i:22 + 6 * i] = torch.tensor([0.85, 0.05, 0.12])   # rendered cherry
    # Something the render redrew far from the edit (a tree, a grille): changed against the source, never the edit's.
    render[:, 70:80, 140:150] = torch.tensor([0.2, 0.6, 0.25])
    edited = src[:1].clone()                                                   # frame 0 of the SOURCE, edited:
    edited[0, 14:30, 6:22] = torch.tensor([0.62, 0.16, 0.1])                   # the edit's brick red
    (out,) = node.run(render, src, edited, 12.0, 0, 2)
    brick = to_lab(torch.tensor([0.62, 0.16, 0.1]))
    for i in range(6):
        inside = to_lab(out[i, 16:28, 8 + 6 * i:20 + 6 * i]).reshape(-1, 3).mean(0)
        assert (inside - brick).norm() < 3, ("frame %d not brought to the edit's colour" % i, inside, brick)
    keep = torch.ones(6, 96, 160, dtype=torch.bool)
    for i in range(6):
        keep[i, 11:33, 3 + 6 * i:25 + 6 * i] = False   # the region and its 2 px soft edge
    assert torch.equal(out[keep], render[keep]), "outside the moving region: bit-exact"

    # Frame 0's region lands on the edited frame's mean; pixels outside the soft edge stay bit-exact.
    region = torch.zeros(32, 32, dtype=torch.bool)
    region[8:24, 8:24] = True
    target = clip[0].clone()
    target[region] = torch.tensor([0.6, 0.15, 0.1])
    move = colour_transfer(clip[0], target, region)
    moved = move(to_lab(clip[0]))[region]
    assert torch.allclose(moved.mean(0), to_lab(target)[region].mean(0), atol=1e-3), "frame 0 lands on the edit's mean"
    masks = region[None].float().repeat(5, 1, 1)
    out = match_frames(clip, masks, move, soft=2)
    far = torch.ones(32, 32, dtype=torch.bool)
    far[4:28, 4:28] = False
    assert torch.equal(out[:, far], clip[:, far]), "outside the soft edge: bit-exact"
    assert not torch.equal(out[:, region], clip[:, region]), "inside: moved"

    # A small edit and, on some frames, a much bigger redraw far away (a whole tree H3 drew anew): the edit is still
    # matched on those frames (final review #1: the size rule dropped it there, and the colour flickered back).
    src = torch.rand(4, 200, 260, 3, generator=g) * 0.3 + 0.35
    render = src.clone()
    src[:, 20:60, 20:60] = 0.5                                        # the edit: 1,600 px
    render[:, 20:60, 20:60] = torch.tensor([0.85, 0.05, 0.12])
    render[2:4, 0:200, 130:260] = torch.tensor([0.2, 0.6, 0.25])      # a redraw 16x its size, far away, frames 2-3
    # ...and leaves redrawn right next to the edit, within reach: 64 px, small beside it, so not the edit either
    # (without a size rule among the touching regions they were pulled in and grew frame by frame).
    render[:, 72:80, 30:38] = torch.tensor([0.3, 0.55, 0.2])   # 12 px below it: closing (3 px) does not merge them
    edited = src[:1].clone()
    edited[0, 20:60, 20:60] = torch.tensor([0.62, 0.16, 0.1])
    (out,) = node.run(render, src, edited, 12.0, 0, 0)
    for i in range(4):
        inside = to_lab(out[i, 24:56, 24:56]).reshape(-1, 3).mean(0)
        assert (inside - brick).norm() < 3, ("the small edit is dropped on frame %d" % i, inside)
    assert torch.equal(out[2:4, 0:200, 130:260], render[2:4, 0:200, 130:260]), "the far redraw is left alone"
    assert torch.equal(out[:, 72:80, 30:38], render[:, 72:80, 30:38]), "the small redraw beside the edit is left alone"

    # A redraw BIGGER than the edit, beside it within reach (leaves behind blonde hair, Plan 2 re-review #2): it became
    # the largest touching region, was kept and tinted, then pulled in its own neighbours frame by frame. A region is the
    # edit's only in the edit's colour.
    src = torch.rand(6, 200, 260, 3, generator=g) * 0.3 + 0.35
    render = src.clone()
    src[:, 20:60, 20:60] = 0.5                                             # the edit: 1,600 px
    render[:, 20:60, 20:60] = torch.tensor([0.85, 0.05, 0.12])
    render[:, 20:100, 70:130] = torch.tensor([0.2, 0.6, 0.25])            # leaves: 4,800 px, 10 px to its right
    render[:, 110:140, 70:110] = torch.tensor([0.25, 0.55, 0.2])           # more leaves, touching those, not the edit
    edited = src[:1].clone()
    edited[0, 20:60, 20:60] = torch.tensor([0.62, 0.16, 0.1])
    (out,) = node.run(render, src, edited, 12.0, 0, 0)
    for i in range(6):
        inside = to_lab(out[i, 24:56, 24:56]).reshape(-1, 3).mean(0)
        assert (inside - brick).norm() < 3, ("the edit is not matched on frame %d" % i, inside)
    assert torch.equal(out[:, 20:100, 70:130], render[:, 20:100, 70:130]), "the big redraw beside the edit is left alone"
    assert torch.equal(out[:, 110:140, 70:110], render[:, 110:140, 70:110]), "and so are its neighbours"

    # At the app's own grow (8): a small saturated edit is matched on every frame (final review #1: the reference colour
    # was taken over the GROWN key, background ring and all, and the tight region failed its own gate: no match at all).
    src = torch.rand(6, 200, 260, 3, generator=g) * 0.3 + 0.35
    render = src.clone()
    src[:, 40:100, 40:100] = 0.5                                           # a 60 x 60 edit on a grey background
    render[:, 40:100, 40:100] = torch.tensor([0.85, 0.05, 0.12])
    # ...and on frames 3-5 it walks into shade (60 % brightness): still the edit (final review #2: darkening pulls
    # a*b* towards 0, and the gate dropped it).
    render[3:, 40:100, 40:100] *= 0.6
    edited = src[:1].clone()
    edited[0, 40:100, 40:100] = torch.tensor([0.62, 0.16, 0.1])
    (out,) = node.run(render, src, edited, 12.0, 8, 6)
    for i in range(3):
        inside = to_lab(out[i, 50:90, 50:90]).reshape(-1, 3).mean(0)
        assert (inside - brick).norm() < 3, ("a small edit at grow 8 is not matched on frame %d" % i, inside)
    for i in range(3, 6):
        # Matched = inside the frame's mask (the gate's job); what colour the frame-0 transfer gives a shade is its own.
        assert not torch.equal(out[i, 50:90, 50:90], render[i, 50:90, 50:90]), "the shaded edit is not matched on frame %d" % i

    # A flat render region (std ~0) is held to the ratio cap instead of blowing up.
    flat = clip[0].clone()
    flat[region] = 0.5
    move = colour_transfer(flat, clip[0], region)
    assert float(move.ratio.max()) == STD_RATIO[1], move.ratio
    out = match_frames(flat[None], region[None].float(), move, soft=0)
    assert bool(torch.isfinite(out).all()) and float(out.min()) >= 0 and float(out.max()) <= 1
    print("follow_frame_colour: ok")


if __name__ == "__main__":
    self_check()
