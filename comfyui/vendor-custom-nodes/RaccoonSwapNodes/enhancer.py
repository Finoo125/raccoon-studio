"""Face restorer over a swapped face: Edit Video's "Sharper face".

The swap comes out softer than the clip around it (measured 2026-12-02 on a 2016x1104 clip: Laplacian sharpness 507
on the swapped face against the clip's own 593). GPEN-BFR-1024 at half strength brought it to 616 and left likeness
where it was (0.770 -> 0.769 ArcFace), with the least added flicker of the restorers tried; CodeFormer cost likeness.

Runs per swapped face, on the swap's own landmarks, and pastes only where the swap pasted: a bystander, a kept
original and a hand in front of the face (the occlusion mask) are never "restored". GPEN's ONNX files are the ones
ReActor downloads into models/facerestore_models/, same pre/post-processing as ReActor's ONNX path.
"""
import os

import cv2
import numpy as np

if __package__:
    from . import swap_math
else:  # tests run this file outside the package
    import swap_math

RESTORE_OFF = 'off'
_RESTORE_DIR = 'facerestore_models'


def model_dirs(sub):
    """models/<sub>, then every other folder ComfyUI knows for <sub>. The app's Settings → Shared models folder writes
    extra_model_paths.yaml with one key per subfolder of the shared folder, so `alphaface`, `facefusion` and the rest
    are registered there; reading models_dir alone left a shared file "installed" on the Models page yet not found
    here (K1, 2.2.0 release test)."""
    import folder_paths
    own = os.path.join(folder_paths.models_dir, sub)
    try:
        extra = folder_paths.get_folder_paths(sub)
    except KeyError:
        extra = []
    key = lambda d: os.path.normcase(os.path.abspath(d))  # noqa: E731
    return [own] + [d for d in extra if key(d) != key(own)]


def model_files(sub, ext='.onnx'):
    """File names ending in `ext` across model_dirs(sub)."""
    return sorted({f for d in model_dirs(sub) if os.path.isdir(d) for f in os.listdir(d) if f.endswith(ext)})


def find_model(sub, filename):
    """Full path of `filename` in the first of model_dirs(sub) that has it, else None."""
    for d in model_dirs(sub):
        p = os.path.join(d, filename)
        if os.path.exists(p):
            return p
    return None


def restorer_files(names=None):
    """`off` plus the installed GPEN ONNX files. `names` is injectable for tests."""
    if names is None:
        names = model_files(_RESTORE_DIR)
    return [RESTORE_OFF] + sorted(n for n in names if n.lower().startswith('gpen') and n.endswith('.onnx'))


def restorer_path(filename):
    p = find_model(_RESTORE_DIR, filename)
    if p is None:
        raise FileNotFoundError(f'restore is set to {filename}, which is not in models/{_RESTORE_DIR}/ — '
                                'download it from the Models page, or set restore to off')
    return p


def enhance_face(frame, kps, session, strength, region):
    """`frame` with the face at `kps` restored by GPEN `session`, blended in at `strength` (0..1) and only where
    `region` (HxW 0..1, the swap's paste mask) is set. Degenerate landmarks or strength 0: the frame as it was."""
    if strength <= 0:
        return frame
    size = session.get_inputs()[0].shape[2]
    matrix = swap_math.estimate_affine(np.asarray(kps, np.float32), size, swap_math.FFHQ_512)
    if matrix is None:
        return frame
    crop = cv2.warpAffine(frame, matrix, (size, size), borderMode=cv2.BORDER_REPLICATE)
    x = ((crop[:, :, ::-1] / 255.0 - 0.5) / 0.5).transpose(2, 0, 1)[np.newaxis].astype(np.float32)
    out = session.run(None, {session.get_inputs()[0].name: x})[0][0]
    restored = ((np.clip(out, -1, 1) + 1) * 127.5).transpose(1, 2, 0)[:, :, ::-1].astype(np.float32)

    inverse = cv2.invertAffineTransform(matrix)
    h, w = frame.shape[:2]
    warped = cv2.warpAffine(restored, inverse, (w, h), borderMode=cv2.BORDER_REPLICATE)
    alpha = (cv2.warpAffine(swap_math.box_mask(size), inverse, (w, h)) * region * strength)[:, :, np.newaxis]
    return (frame.astype(np.float32) * (1 - alpha) + warped * alpha).round().clip(0, 255).astype(np.uint8)
