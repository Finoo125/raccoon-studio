"""Clip reading and writing through ffmpeg pipes, for the file-to-file face swap (spec
2026-12-01-edit-video-face-swap-design.md, "Constraints"). Frames stream one at a time, so a clip of many minutes
never sits in memory.

Colour: frames are decoded to BGR with the source's own matrix and range (BT.601 / tv when untagged, as OpenCV reads
it) and encoded back with the same, the source's colour tags copied and no others, so the pixels nothing touched come
back within the load/save floor. HDR (HLG, PQ) is not tone-mapped: it takes the same path, BT.2020 and its tags
copied, as Video Editing's export does. Phone clips: ffmpeg's autorotate decodes them upright (the result carries no
rotation), and a variable frame rate is decoded at the stream's average rate so the copied sound stays in sync.
"""
import os
import shutil
import subprocess
import tempfile
from dataclasses import dataclass

import av
import numpy as np

# The app's Video Editing uses the same: exact rounding, chroma interpolated rather than picked.
ACCURATE = 'accurate_rnd+full_chroma_int+full_chroma_inp'

# ffmpeg's colour enums (libavutil/pixfmt.h) by name. A value not listed (unspecified, RGB, ICtCp...) counts as
# untagged.
_SPACE = {1: 'bt709', 4: 'fcc', 5: 'bt470bg', 6: 'smpte170m', 7: 'smpte240m', 9: 'bt2020nc', 10: 'bt2020c'}
_PRIMARIES = {1: 'bt709', 4: 'bt470m', 5: 'bt470bg', 6: 'smpte170m', 7: 'smpte240m', 8: 'film', 9: 'bt2020',
              11: 'smpte431', 12: 'smpte432'}
_TRC = {1: 'bt709', 4: 'bt470m', 5: 'bt470bg', 6: 'smpte170m', 7: 'smpte240m', 8: 'linear', 13: 'iec61966-2-1',
        14: 'bt2020-10', 15: 'bt2020-12', 16: 'smpte2084', 18: 'arib-std-b67'}
_RANGE = {1: 'tv', 2: 'pc'}
# The colorspace tag as ffmpeg's `scale` filter names the matrix.
_MATRIX = {'bt709': 'bt709', 'bt470bg': 'bt601', 'smpte170m': 'bt601', 'bt2020nc': 'bt2020', 'bt2020c': 'bt2020',
           'smpte240m': 'smpte240m', 'fcc': 'fcc'}


def ffmpeg_exe():
    """VideoHelperSuite's order: imageio-ffmpeg's binary when installed, else the one on PATH. (A copy of
    RaccoonVideoNodes/sound_mux.py's: the packs install separately.)"""
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        pass
    exe = shutil.which("ffmpeg")
    if not exe:
        raise RuntimeError("RaccoonSwapNodes: ffmpeg not found (install imageio-ffmpeg or put ffmpeg on PATH)")
    return exe


@dataclass
class ClipInfo:
    width: int            # display size (rotation applied), rounded down to even
    height: int
    fps: float            # the stream's average rate
    frames: int           # round(duration * fps); read_frames yields this many or one more (count them if it matters)
    matrix: str           # `scale`'s name for the source's matrix
    range: str            # tv / pc
    tags: dict            # the colour tags the source carries, to copy onto the result
    audio_codec: str | None
    hdr: bool             # HLG or PQ (not tone-mapped; for the caller to know)


def probe_clip(path):
    with av.open(path) as c:
        if not c.streams.video:
            raise RuntimeError(f'{path}: no video frames')
        s = c.streams.video[0]
        cc = s.codec_context
        tags = {k: table[v] for k, table, v in (('colorspace', _SPACE, cc.colorspace),
                                                ('color_primaries', _PRIMARIES, cc.color_primaries),
                                                ('color_trc', _TRC, cc.color_trc),
                                                ('color_range', _RANGE, cc.color_range)) if v in table}
        # PyAV reads the display matrix only off a decoded frame, so the first one is decoded.
        frame = next(c.decode(s), None)
        if frame is None:
            raise RuntimeError(f'{path}: no video frames')
        w, h = (frame.height, frame.width) if frame.rotation % 180 else (frame.width, frame.height)
        rate = s.average_rate or s.guessed_rate
        if s.duration and s.time_base is not None:
            seconds = float(s.duration * s.time_base)
        elif c.duration is not None:
            seconds = c.duration / av.time_base
        else:
            rate = None
        # A recording with no length in its header (a MediaRecorder .webm, a raw stream): said, not a TypeError.
        if not rate:
            raise RuntimeError(f"{path}: can't read the clip's length or frame rate - re-save it as an MP4")
        fps = float(rate)
        # A video that starts later than the file (its sound) gets that lead padded in front (decode_args): count it.
        if s.start_time is not None and c.start_time is not None and s.time_base is not None:
            seconds += float(s.start_time * s.time_base) - c.start_time / av.time_base
        # canonical_name: the codec's name ('mp3'), not its decoder's ('mp3float').
        audio = c.streams.audio[0].codec_context.codec.canonical_name if c.streams.audio else None
    trc = tags.get('color_trc')
    return ClipInfo(w - w % 2, h - h % 2, fps, round(seconds * fps), _MATRIX.get(tags.get('colorspace'), 'bt601'),
                    tags.get('color_range', 'tv'), tags, audio, trc in ('arib-std-b67', 'smpte2084'))


def decode_args(path, info):
    """ffmpeg arguments that write `path` to stdout as raw BGR frames of `info`'s size, at its constant rate.

    The rate comes from the `fps` filter, not `-fps_mode cfr -r`: that lets the picture trail its sound by up to two
    frames wherever the source runs faster than its average (38 ms on an iPhone's 60 fps stretch); the filter keeps
    each frame within half a frame of its moment. start_time=0 pads a video that starts after its sound with its first
    frame, so frame k is the file's moment k / fps, the timeline the copied sound keeps. eof_action=pass keeps the last
    slot the source still covers (rounding dropped it: 1228 of the iPhone clip's 1229 frames)."""
    vf = (f'fps={info.fps}:start_time=0:eof_action=pass,crop={info.width}:{info.height}:0:0,'
          f'scale=in_color_matrix={info.matrix}:in_range={info.range}:flags={ACCURATE},format=bgr24')
    return ['-v', 'error', '-nostdin', '-i', path, '-map', '0:v:0', '-vf', vf, '-fps_mode', 'passthrough',
            '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-']


def audio_args(codec):
    if codec is None:
        return []
    return ['-c:a', 'copy'] if codec in ('aac', 'mp3', 'alac') else ['-c:a', 'aac', '-b:a', '256k']


def encode_args(info, source, out):
    """ffmpeg arguments that encode raw BGR frames from stdin into `out` (H.264 mp4) with `source`'s first sound track.
    Its global metadata (a phone's location) is not copied."""
    t = info.tags
    # setparams, not -color_primaries etc.: ffmpeg 7.1 takes those from the frames, and `scale` tags what it writes.
    tag = (f"setparams=colorspace={t.get('colorspace', 'unknown')}:color_primaries={t.get('color_primaries', 'unknown')}"
           f":color_trc={t.get('color_trc', 'unknown')}:range={t.get('color_range', 'unknown')}")
    vf = f'scale=out_color_matrix={info.matrix}:out_range={info.range}:flags={ACCURATE},format=yuv420p,{tag}'
    sound = ['-i', source] if info.audio_codec else []
    # 1:a:0, not 1:a: audio_args fits the first track's codec, and a phone's other tracks are not wanted.
    sound_map = ['-map', '1:a:0'] if info.audio_codec else []
    return ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', f'{info.width}x{info.height}',
            '-r', str(info.fps), '-i', '-', *sound, '-map', '0:v', *sound_map, *audio_args(info.audio_codec),
            '-vf', vf, '-c:v', 'libx264', '-preset', 'medium', '-crf', '12', '-pix_fmt', 'yuv420p',
            '-map_metadata', '-1', '-movflags', '+faststart', out]


def _tail(err):
    err.seek(0)
    return err.read().decode(errors='replace')[-600:]


def read_frames(path, info):
    """The clip's frames, one at a time: uint8 BGR arrays of (info.height, info.width, 3)."""
    err = tempfile.TemporaryFile()
    proc = subprocess.Popen([ffmpeg_exe(), *decode_args(path, info)], stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=err)
    try:
        while True:
            frame = np.empty((info.height, info.width, 3), np.uint8)
            if proc.stdout.readinto(frame) < frame.nbytes:
                break
            yield frame
        if proc.wait():
            raise RuntimeError(f'ffmpeg could not read {path}: {_tail(err)}')
    finally:
        proc.kill()  # a no-op once it has exited; stops it when the caller stops early
        proc.wait()
        proc.stdout.close()
        err.close()


class ClipWriter:
    """Frames in (uint8 BGR, `info`'s size), an H.264 mp4 with `source`'s sound out. finish() when done (a `with`
    block does it on leaving); abort(), or an exception in the `with` block, stops ffmpeg and deletes `out_path`."""

    def __init__(self, info, source, out_path):
        self.out_path = out_path
        self._shape = (info.height, info.width, 3)
        self._err = tempfile.TemporaryFile()
        self._proc = subprocess.Popen([ffmpeg_exe(), *encode_args(info, source, out_path)], stdin=subprocess.PIPE,
                                      stdout=subprocess.DEVNULL, stderr=self._err)

    def write(self, frame):
        if frame.shape != self._shape or frame.dtype != np.uint8:
            raise ValueError(f'ClipWriter: a {frame.dtype} frame of {frame.shape}, wants uint8 {self._shape}')
        try:
            self._proc.stdin.write(np.ascontiguousarray(frame))
        except OSError:
            self.finish()  # ffmpeg stopped: this raises with its own words
            raise

    def finish(self):
        try:
            self._proc.stdin.close()
        except OSError:
            pass
        if self._proc.wait():
            message = f'ffmpeg could not write {self.out_path}: {_tail(self._err)}'
            self.abort()
            raise RuntimeError(message)
        self._err.close()

    def abort(self):
        self._proc.kill()
        self._proc.wait()
        try:
            self._proc.stdin.close()
        except OSError:
            pass
        self._err.close()
        try:
            os.remove(self.out_path)
        except FileNotFoundError:
            pass

    def __enter__(self):
        return self

    def __exit__(self, exc_type, *_):
        if exc_type:
            self.abort()
        else:
            self.finish()
