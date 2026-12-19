"""Edit Video's New sound (spec 2026-11-30-edit-video-new-tasks-design.md): a new soundtrack on the ORIGINAL clip.

The render samples only H3's sound (its picture pinned to the source); this node puts that sound on the clip file the
user picked, the video stream copied bit for bit, so the picture keeps its own size, length, frame rate and rotation.
Replace: the new sound alone, padded with silence to the clip's length. Add: the original track, lowered to `keep`,
mixed with the new one (no normalising), as long as the original.

  python sound_mux.py --self-check
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

import numpy as np


def ffmpeg_exe():
    """VideoHelperSuite's order: imageio-ffmpeg's binary when installed, else the one on PATH."""
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        pass
    exe = shutil.which("ffmpeg")
    if not exe:
        raise RuntimeError("RaccoonMuxSound: ffmpeg not found (install imageio-ffmpeg or put ffmpeg on PATH)")
    return exe


def video_seconds(clip, ffmpeg):
    """The video stream's own length: ffprobe's stream duration (the app probes clips with it too); without ffprobe,
    the container's duration from ffmpeg's header. (ffmpeg's progress `time=` stops short: 1.91 on a 2.00 s stream.)"""
    probe = shutil.which("ffprobe") or os.path.join(os.path.dirname(ffmpeg), "ffprobe")
    try:
        out = subprocess.run([probe, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=duration:format=duration",
                              "-of", "default=nw=1:nk=1", clip], capture_output=True, text=True, timeout=60).stdout.split()
        for v in out:
            if v not in ("N/A", ""):
                return float(v)
    except (OSError, ValueError, subprocess.TimeoutExpired):
        pass
    head = subprocess.run([ffmpeg, "-hide_banner", "-i", clip], capture_output=True, timeout=60).stderr.decode(errors="replace")
    return header_seconds(head)


def header_seconds(head):
    """The `Duration: HH:MM:SS.ss` of ffmpeg's header; a clip whose length reads N/A (or nothing) says so."""
    try:
        h, m, s = head.split("Duration: ", 1)[1].split(",", 1)[0].split(":")
        return int(h) * 3600 + int(m) * 60 + float(s)
    except (IndexError, ValueError):
        raise RuntimeError("RaccoonMuxSound: could not read the clip's length") from None


def _ffmetadata(meta):
    """An ffmpeg metadata file: each value JSON, with `=`, `;`, `#`, `\\` and newlines escaped (a graph is too long for
    a Windows command line, 32,767 characters)."""
    def esc(v):
        return "".join("\\" + c if c in "=;#\\\n" else c for c in v)
    return ";FFMETADATA1\n" + "".join(f"{esc(k)}={esc(v if isinstance(v, str) else json.dumps(v))}\n" for k, v in meta.items())


def _ffmpeg_run(cmd, timeout):
    """subprocess.run(cmd, capture_output=True, timeout=...), but a Cancel in ComfyUI kills ffmpeg within half a second
    (a 30-minute re-encode otherwise runs on after Cancel). Outside ComfyUI (the self-check) nothing is polled."""
    try:
        import comfy.model_management as mm
    except ImportError:
        mm = None
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    end = time.monotonic() + timeout
    try:
        while True:
            try:
                out, err = p.communicate(timeout=0.5)
                return subprocess.CompletedProcess(cmd, p.returncode, out, err)
            except subprocess.TimeoutExpired:
                if mm is not None:
                    mm.throw_exception_if_processing_interrupted()
                if time.monotonic() > end:
                    raise
    finally:
        if p.poll() is None:
            p.kill()
            p.communicate()


def mux(clip, wave, rate, mode, keep, out, ffmpeg, meta=None):
    """`wave`: float32 [channels, samples] at `rate`. Writes `out` (mp4) with `meta` as its tags (this job's graph, as
    core SaveVideo writes it), never the source's: those described the clip it was made from."""
    with tempfile.TemporaryDirectory() as tmp:
        raw = os.path.join(tmp, "new.f32")
        np.ascontiguousarray(wave.T, dtype=np.float32).tofile(raw)
        tags = os.path.join(tmp, "tags.txt")
        with open(tags, "w", encoding="utf-8") as f:
            f.write(_ffmetadata(meta or {}))
        cmd = [ffmpeg, "-v", "error", "-y", "-i", clip, "-f", "f32le", "-ar", str(rate), "-ac", str(wave.shape[0]), "-i", raw,
               "-f", "ffmetadata", "-i", tags, "-map_metadata", "2"]
        if mode == "add":
            # The original's length decides; the new sound is padded with silence if it is shorter.
            graph = f"[0:a]volume={keep}[o];[1:a]apad[n];[o][n]amix=inputs=2:duration=first:normalize=0[a]"
            cmd += ["-filter_complex", graph, "-map", "0:v", "-map", "[a]"]
        else:
            # The picture's length decides: the new sound padded with silence or cut to it. Not `apad` + `-shortest`:
            # with the video stream copied that never ends.
            d = video_seconds(clip, ffmpeg)
            cmd += ["-map", "0:v", "-map", "1:a", "-af", f"apad=whole_dur={d:.3f},atrim=end={d:.3f}"]
        # Written beside `out` as `.part` and moved in whole: the Gallery never lists a half-written or failed mp4.
        part = out + ".part"
        tail = ["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart+use_metadata_tags", "-f", "mp4", part]
        try:
            done = _ffmpeg_run(cmd + ["-c:v", "copy"] + tail, 600)
            if done.returncode:
                # A stream an mp4 cannot hold (VP8 WebM, some ProRes MOV): the picture encoded once instead of copied.
                done = _ffmpeg_run(cmd + ["-c:v", "libx264", "-crf", "17", "-preset", "medium", "-pix_fmt", "yuv420p"] + tail, 1800)
            if done.returncode:
                raise RuntimeError("RaccoonMuxSound: ffmpeg failed: " + done.stderr.decode(errors="replace")[-600:])
            os.replace(part, out)
        finally:
            if os.path.exists(part):
                os.remove(part)


class RaccoonMuxSound:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "clip": ("STRING", {"default": "", "tooltip": "The clip as VHS_LoadVideo takes it, e.g. 'video/x.mp4 [output]'"}),
                "audio": ("AUDIO",),
                "mode": (["replace", "add"],),
                "keep": ("FLOAT", {"default": 0.7, "min": 0.0, "max": 1.0, "step": 0.05, "tooltip": "Add: the original's volume"}),
                "filename_prefix": ("STRING", {"default": "video/EditVideo/sound"}),
            },
            "hidden": {"prompt": "PROMPT", "extra_pnginfo": "EXTRA_PNGINFO"},
        }

    RETURN_TYPES = ()
    OUTPUT_NODE = True
    FUNCTION = "mux_sound"
    CATEGORY = "Raccoon/H3"

    def mux_sound(self, clip, audio, mode, keep, filename_prefix, prompt=None, extra_pnginfo=None):
        import folder_paths

        src = folder_paths.get_annotated_filepath(clip)
        folder, name, counter, subfolder, _ = folder_paths.get_save_image_path(filename_prefix, folder_paths.get_output_directory())
        file = f"{name}_{counter:05}_.mp4"
        wave = audio["waveform"][0].float().cpu().numpy()
        # This job's graph, as core SaveVideo tags its files.
        meta = {**({"prompt": prompt} if prompt is not None else {}), **(extra_pnginfo or {})}
        mux(src, wave, int(audio["sample_rate"]), mode, float(keep), os.path.join(folder, file), ffmpeg_exe(), meta)
        # Under `images`, like core SaveVideo: the app reads a video from the .mp4 name (resolveOutputMedia).
        return {"ui": {"images": [{"filename": file, "subfolder": subfolder, "type": "output"}], "animated": (True,)}}


NODE_CLASS_MAPPINGS = {"RaccoonMuxSound": RaccoonMuxSound}
NODE_DISPLAY_NAME_MAPPINGS = {"RaccoonMuxSound": "Raccoon New Sound on the Clip"}


# ── Self-check ────────────────────────────────────────────────────────────────────────────────────


def _run(ffmpeg, *args):
    return subprocess.run([ffmpeg, "-v", "error", "-y", *args], check=True, capture_output=True)


def _video_md5(ffmpeg, f):
    return _run(ffmpeg, "-i", f, "-map", "0:v", "-c", "copy", "-f", "md5", "-").stdout.decode().strip()


def _audio(ffmpeg, f, rate=32000):
    raw = _run(ffmpeg, "-i", f, "-map", "0:a", "-ac", "1", "-ar", str(rate), "-f", "f32le", "-").stdout
    return np.frombuffer(raw, np.float32)


def _tone_share(sig, hz, rate=32000):
    """The share of the signal's spectral energy within 20 Hz of `hz`."""
    spec = np.abs(np.fft.rfft(sig)) ** 2
    freqs = np.fft.rfftfreq(len(sig), 1 / rate)
    return float(spec[np.abs(freqs - hz) < 20].sum() / spec.sum())


def _durations(f):
    probe = shutil.which("ffprobe") or os.path.join(os.path.dirname(ffmpeg_exe()), "ffprobe")
    out = subprocess.run([probe, "-v", "error", "-show_entries", "stream=codec_type,duration", "-of", "csv=p=0", f],
                         capture_output=True, text=True, check=True).stdout.split()
    return {t: float(d) for t, d in (line.split(",") for line in out)}


def _tag(f, key):
    probe = shutil.which("ffprobe") or os.path.join(os.path.dirname(ffmpeg_exe()), "ffprobe")
    return subprocess.run([probe, "-v", "error", "-show_entries", f"format_tags={key}", "-of", "default=nw=1:nk=1", f],
                          capture_output=True, text=True, check=True).stdout.strip()


def _rotation(f):
    probe = shutil.which("ffprobe") or os.path.join(os.path.dirname(ffmpeg_exe()), "ffprobe")
    return subprocess.run([probe, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream_side_data=rotation",
                           "-of", "csv=p=0", f], capture_output=True, text=True, check=True).stdout.strip()


def self_check():
    ffmpeg = ffmpeg_exe()
    rate = 32000
    with tempfile.TemporaryDirectory() as tmp:
        src = os.path.join(tmp, "src.mp4")
        # 2 s, 24 fps, a 440 Hz tone: the "original" clip.
        _run(ffmpeg, "-f", "lavfi", "-i", "testsrc=size=320x240:rate=24:duration=2", "-f", "lavfi", "-i",
             f"aevalsrc=0.5*sin(2*PI*440*t):s={rate}:d=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", src)
        t = np.arange(int(2 * rate)) / rate
        new = (0.5 * np.sin(2 * np.pi * 1000 * t)).astype(np.float32)[None].repeat(2, 0)

        # replace keeps the video stream bit for bit
        out = os.path.join(tmp, "replace.mp4")
        mux(src, new, rate, "replace", 0.7, out, ffmpeg)
        assert _video_md5(ffmpeg, out) == _video_md5(ffmpeg, src), "replace: the video stream changed"
        a = _audio(ffmpeg, out)
        assert _tone_share(a, 1000) > 0.8 and _tone_share(a, 440) < 0.05, "replace: not the new sound alone"

        # add keeps the original under
        out = os.path.join(tmp, "add.mp4")
        mux(src, new, rate, "add", 0.7, out, ffmpeg)
        assert _video_md5(ffmpeg, out) == _video_md5(ffmpeg, src), "add: the video stream changed"
        a = _audio(ffmpeg, out)
        assert _tone_share(a, 1000) > 0.2 and _tone_share(a, 440) > 0.1, "add: the original or the new sound is missing"

        # pads a short sound to the clip's length
        out = os.path.join(tmp, "short.mp4")
        mux(src, new[:, : rate], rate, "replace", 0.7, out, ffmpeg)
        d = _durations(out)
        assert abs(d["audio"] - d["video"]) < 0.05, f"short sound: audio {d['audio']} vs video {d['video']}"
        assert _video_md5(ffmpeg, out) == _video_md5(ffmpeg, src), "short sound: the video stream changed"

        # keeps a rotated 30 fps stream bit for bit
        flat = os.path.join(tmp, "flat30.mp4")
        _run(ffmpeg, "-f", "lavfi", "-i", "testsrc=size=320x240:rate=30:duration=2", "-f", "lavfi", "-i",
             f"aevalsrc=0.5*sin(2*PI*440*t):s={rate}:d=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", flat)
        phone = os.path.join(tmp, "phone.mp4")
        _run(ffmpeg, "-display_rotation", "90", "-i", flat, "-c", "copy", phone)
        assert _rotation(phone), "self-check setup: the test clip has no rotation"
        out = os.path.join(tmp, "phone-out.mp4")
        mux(phone, new, rate, "replace", 0.7, out, ffmpeg)
        assert _video_md5(ffmpeg, out) == _video_md5(ffmpeg, phone), "phone clip: the video stream changed"
        assert _rotation(out) == _rotation(phone), f"phone clip: rotation {_rotation(out)!r} vs {_rotation(phone)!r}"

        # a VP8 WebM cannot go into an mp4 by stream copy: re-encoded, same length (Plan 1 review)
        webm = os.path.join(tmp, "src.webm")
        _run(ffmpeg, "-f", "lavfi", "-i", "testsrc=size=320x240:rate=24:duration=2", "-f", "lavfi", "-i",
             f"aevalsrc=0.5*sin(2*PI*440*t):s=48000:d=2", "-c:v", "libvpx", "-b:v", "1M", "-c:a", "libvorbis", "-shortest", webm)
        out = os.path.join(tmp, "webm-out.mp4")
        mux(webm, new, rate, "replace", 0.7, out, ffmpeg)
        d = _durations(out)
        assert abs(d["video"] - 2.0) < 1 / 24 + 1e-3, f"webm: video {d['video']}"
        assert abs(d["audio"] - d["video"]) < 0.05, f"webm: audio {d['audio']} vs video {d['video']}"

        # the source's own tags (its embedded graph) are not carried over; this job's graph is written instead
        tagged = os.path.join(tmp, "tagged.mp4")
        _run(ffmpeg, "-i", src, "-c", "copy", "-metadata", 'prompt={"source": 1}', "-movflags", "use_metadata_tags", tagged)
        assert _tag(tagged, "prompt") == '{"source": 1}', "self-check setup: the source has no prompt tag"
        out = os.path.join(tmp, "tagged-out.mp4")
        mux(tagged, new, rate, "replace", 0.7, out, ffmpeg, meta={"prompt": {"job": "a=b;c#d\\e"}})
        assert _tag(out, "prompt") == '{"job": "a=b;c#d\\\\e"}', f"tags: {_tag(out, 'prompt')!r}"

        # a mux that fails leaves nothing in the output folder (no half-written mp4 in the Gallery)
        out = os.path.join(tmp, "broken.mp4")
        try:
            mux(os.path.join(tmp, "missing.mp4"), new, rate, "add", 0.7, out, ffmpeg)
            raise AssertionError("a mux of a missing clip succeeded")
        except RuntimeError as e:
            assert "ffmpeg failed" in str(e), e
        assert not os.path.exists(out) and not os.path.exists(out + ".part"), "a failed mux left a file behind"

    # a header that has no length says so, not a bare ValueError (Plan 1 review)
    try:
        header_seconds("  Duration: N/A, start: 0.000000, bitrate: N/A")
        raise AssertionError("Duration: N/A was read as a length")
    except RuntimeError as e:
        assert "could not read the clip's length" in str(e)
    assert header_seconds("  Duration: 00:01:02.50, start: 0") == 62.5
    print("sound_mux: ok")


if __name__ == "__main__" and "--self-check" in sys.argv:
    self_check()
