"""RaccoonVideoFaceSwapFile: the video face swap from a clip file to a clip file, for clips of any length (spec
2026-12-01-edit-video-face-swap-design.md, "The engine"). Edit Video's Swap face posts a graph of this node alone.

The clip streams through ffmpeg twice, a frame at a time, so memory stays flat however long it is: pass 1 tracks
the faces and finds where the original must stay (the gate), pass 2 swaps and encodes. The per-frame work is
video_node's (`track_frames`, `swap_frame`), shared with RaccoonVideoFaceSwap. Beside the clip goes a report the app
reads after a reload: `report_path`.
"""
import json
import os
import shutil
import uuid
from contextlib import closing

import numpy as np

import comfy.model_management
import comfy.utils
import folder_paths

if __package__:
    from . import enhancer, swap_math, swapper, video_io
    from .node import _resolve_model
    from .video_node import (GATE_SCORE, GATE_YAW, NO_MATCH, OCCLUSION_OFF, RaccoonVideoFaceSwap, SwapContext,
                             _occluder_path, coverage_line, default_video_model, swap_frame, track_frames)
else:  # direct execution outside the package (tests)
    import enhancer
    import swap_math
    import swapper
    import video_io
    from node import _resolve_model
    from video_node import (GATE_SCORE, GATE_YAW, NO_MATCH, OCCLUSION_OFF, RaccoonVideoFaceSwap, SwapContext,
                            _occluder_path, coverage_line, default_video_model, swap_frame, track_frames)


def report_path(mp4_path):
    """The swap's report beside its clip, `x.mp4` -> `x.swap.json`:
    `{"fps", "frames", "faces": [{"slot", "swapped", "kept": [{"start", "end", "reason"}]}]}`, frames inclusive."""
    return os.path.splitext(mp4_path)[0] + '.swap.json'


def _clip_path(clip):
    """The clip a graph names, as LoadVideo resolves it, refused unless it is a file in ComfyUI's input, output or
    temp folder: the node reads whatever path a posted graph gives it."""
    path = folder_paths.get_annotated_filepath(clip)
    roots = (folder_paths.get_input_directory(), folder_paths.get_output_directory(),
             folder_paths.get_temp_directory())
    if not os.path.isfile(path) or not any(folder_paths.is_within_directory(r, path) for r in roots):
        raise ValueError(f"RaccoonVideoFaceSwapFile: no clip {clip!r} in ComfyUI's input, output or temp folder")
    return path


def _remove(*paths):
    for p in paths:
        if p and os.path.exists(p):
            os.remove(p)


class RaccoonVideoFaceSwapFile:
    CATEGORY = 'RaccoonStudio'
    FUNCTION = 'execute'
    RETURN_TYPES = ()
    OUTPUT_NODE = True

    @classmethod
    def INPUT_TYPES(cls):
        # RaccoonVideoFaceSwap's specs for every input the two share, so they cannot drift apart.
        base = RaccoonVideoFaceSwap.INPUT_TYPES()
        return {
            'required': {
                'clip': ('STRING', {'default': '', 'tooltip': "As LoadVideo takes it: 'x.mp4' or 'sub/x.mp4 [output]'"}),
                'filename_prefix': ('STRING', {'default': 'video/EditVideo/swap'}),
                **{k: v for k, v in base['required'].items() if k != 'image'},
                # On here, unlike RaccoonVideoFaceSwap. The app's two checkboxes: "something covers it" off sends
                # gate_score 0 (no detector score is below it), "the head turns past" off sends gate_yaw 180
                # (track_frames skips the turn check from 90 up).
                'gate': ('BOOLEAN', {'default': True}),
                'gate_score': ('FLOAT', {'default': GATE_SCORE, 'min': 0.0, 'max': 1.0, 'step': 0.01}),
                'gate_yaw': ('FLOAT', {'default': GATE_YAW, 'min': 0.0, 'max': 180.0, 'step': 1.0}),
                # Seconds, so a 60 fps clip fades as long as a 24 fps one; 0.25 is RaccoonVideoFaceSwap's curve.
                'gate_fade': ('FLOAT', {'default': 0.25, 'min': 0.0, 'max': 2.0, 'step': 0.01}),
            },
            # swap_model optional for the reason RaccoonVideoFaceSwap gives; no `strict`: a file swap always is.
            'optional': {**{k: v for k, v in base['optional'].items() if k not in ('strict', 'gate')},
                         # "Sharper face": GPEN over each swapped face (enhancer.py). A combo of what is installed,
                         # like occlusion; optional, so a graph from before it swaps as it did.
                         'restore': (enhancer.restorer_files(), {'default': enhancer.RESTORE_OFF}),
                         'restore_strength': ('FLOAT', {'default': 0.5, 'min': 0.0, 'max': 1.0, 'step': 0.05})},
        }

    @classmethod
    def IS_CHANGED(cls, clip, **_):
        """The clip's mtime and size, so a clip re-uploaded under the same name is not answered from ComfyUI's cache.
        A path `_clip_path` refuses fingerprints as '' (execute raises on it, and a failure is never cached)."""
        try:
            st = os.stat(_clip_path(clip))
        except (ValueError, OSError):
            return ''
        return f'{st.st_mtime_ns}:{st.st_size}'

    def execute(self, clip, filename_prefix, pixel_boost, identity, match_threshold, min_score, smooth, occlusion,
                gate, gate_score, gate_yaw, gate_fade, swap_model=None, restore=None, restore_strength=0.5, **slots):
        src = _clip_path(clip)
        swap_model = swap_model or default_video_model()
        cfg = swapper.model_config(swap_model)
        boost = int(pixel_boost.split('x')[0])
        model_path = _resolve_model(swap_model)
        occluder = None if occlusion in (OCCLUSION_OFF, None, '') else _occluder_path(occlusion)
        # Slots before the swapper and the clip: a bad slot should not cost an ONNX load or a pass first.
        characters = RaccoonVideoFaceSwap()._characters(slots, model_path, cfg, min_score)
        session = swapper.get_session(model_path)
        restorer = (None if restore in (enhancer.RESTORE_OFF, None, '')
                    else (swapper.get_session(enhancer.restorer_path(restore)), restore_strength))
        info = video_io.probe_clip(src)
        pbar = comfy.utils.ProgressBar(2 * info.frames)

        def tick():
            comfy.model_management.throw_exception_if_processing_interrupted()
            pbar.update(1)

        # closing(): a generator's `finally` (which stops its ffmpeg) runs only once the generator is collected,
        # and a cancel's traceback keeps it alive.
        with closing(video_io.read_frames(src, info)) as frames:
            plan, reasons = track_frames(frames, characters, match_threshold, min_score, smooth, gate,
                                         gate_score, gate_yaw, on_frame=tick)
        if not any(plan):  # said now, not after a second pass over a long clip
            raise ValueError(NO_MATCH)
        total = len(plan)  # counted, not info.frames: the decode can give one more
        weights = (np.stack([swap_math.gate_weights_fps(np.not_equal(reasons[:, c], None), info.fps, gate_fade)
                             for c in range(len(characters))], axis=1)
                   if gate else np.ones((total, len(characters)), np.float32))

        counts, kept = [0] * len(characters), [0] * len(characters)
        ctx = SwapContext(session, cfg, boost, swap_math.box_mask(boost), occluder, identity, restorer)
        os.makedirs(folder_paths.get_temp_directory(), exist_ok=True)
        # Written in temp and moved when whole: the Gallery lists the output folder.
        tmp = os.path.join(folder_paths.get_temp_directory(), f'raccoon_swap_{uuid.uuid4().hex}.mp4')
        mp4 = None
        try:
            with video_io.ClipWriter(info, src, tmp) as writer, closing(video_io.read_frames(src, info)) as frames:
                n = 0
                for frame in frames:
                    tick()
                    if n < total:
                        writer.write(swap_frame(frame, plan[n], weights[n], characters, ctx, counts, kept))
                    n += 1
                if n != total:  # the plan would slide off the frames
                    raise RuntimeError(f'RaccoonVideoFaceSwapFile: {src} read as {total} frames, then as {n}')
                if not any(counts) and not any(kept):  # every face's landmarks degenerate
                    raise ValueError(NO_MATCH)
            folder, name, counter, subfolder, _ = folder_paths.get_save_image_path(
                filename_prefix, folder_paths.get_output_directory())
            file = f'{name}_{counter:05}_.mp4'
            mp4 = os.path.join(folder, file)
            # Across filesystems (RunPod: output on the volume, temp not) the move is a copy: made under a name the
            # Gallery does not list, then renamed in place.
            shutil.move(tmp, mp4 + '.part')
            os.replace(mp4 + '.part', mp4)
            report = {'fps': info.fps, 'frames': total, 'faces': [
                {'slot': c['slot'], 'swapped': counts[i], 'kept': swap_math.kept_runs(weights[:, i], reasons[:, i])}
                for i, c in enumerate(characters)]}
            with open(report_path(mp4), 'w') as f:
                json.dump(report, f)
        except BaseException:
            _remove(tmp, mp4, mp4 and mp4 + '.part', mp4 and report_path(mp4))
            raise

        line = coverage_line(total, characters, counts, kept)
        print(f'[RaccoonSwapNodes] {line}')
        # Under `images` with `animated`, like core SaveVideo: the app reads a video off the .mp4 name.
        return {'ui': {'images': [{'filename': file, 'subfolder': subfolder, 'type': 'output'}],
                       'animated': (True,), 'text': [line]}}
