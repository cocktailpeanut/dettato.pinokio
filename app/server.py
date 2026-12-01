import base64
import io
import json
import mimetypes
import os
import subprocess
import tempfile
import threading
from functools import cache
from importlib.resources import files
from pathlib import Path
from uuid import UUID

import numpy as np
from dettato import Dettato
from dettato.audio import EXTENSIONS, load
from flask import Flask, jsonify, request, send_from_directory
from werkzeug.exceptions import HTTPException, ServiceUnavailable, UnprocessableEntity

from progress import transcribe_with_progress

# On Windows, mimetypes reads the registry, where .js is often mapped to text/plain.
# Browsers refuse to run module scripts and workers served that way, so pin the type.
mimetypes.add_type("text/javascript", ".js")

app = Flask(__name__)
inference_lock = threading.Lock()
progress_lock = threading.Lock()
active_progress = {}
VIDEO_DEMUXERS = {".mp4": "mov", ".mov": "mov", ".mkv": "matroska", ".webm": "matroska"}


@cache
def get_model():
    return Dettato.from_pretrained()


def run_media_tool(command):
    try:
        return subprocess.run(command, capture_output=True, check=True)
    except FileNotFoundError as error:
        raise ServiceUnavailable(f"{command[0]} is unavailable. Start Dettato through Pinokio to decode this file.") from error


def load_video_audio(source):
    # These container headers describe the tracks; probing frames would also run the video decoder.
    input_options = ["-v", "error", "-nofind_stream_info", "-protocol_whitelist", "file", "-f", VIDEO_DEMUXERS[source.suffix]]
    probe = run_media_tool(
        ["ffprobe", *input_options, "-select_streams", "a", "-show_entries",
         "stream=index:stream_disposition=default", "-of", "json", str(source)]
    )
    tracks = json.loads(probe.stdout)["streams"]
    if not tracks:
        raise UnprocessableEntity("This video has no audio track.")
    track = next((track for track in tracks if track["disposition"]["default"]), tracks[0])
    wav = source.with_suffix(".wav")
    # With no requested sample rate, PCM retains the selected track's native rate.
    run_media_tool(
        ["ffmpeg", "-nostdin", "-xerror", *input_options, "-vn", "-i", str(source), "-map", f"0:{track['index']}",
         "-ac", "1", "-c:a", "pcm_f32le", str(wav)]
    )
    return load(str(wav))


@app.get("/")
def index():
    return app.send_static_file("index.html")


@app.get("/api/soundfont")
def soundfont():
    return send_from_directory(
        str(files("pretty_midi")), "TimGM6mb.sf2", mimetype="application/octet-stream"
    )


@app.post("/api/encode/mp3")
def encode_mp3():
    # The browser renders the preview to WAV; it can't encode MP3, so ffmpeg does that here.
    wav = request.get_data(cache=False)
    if len(wav) < 44 or wav[:4] != b"RIFF" or wav[8:12] != b"WAVE":
        return jsonify(error="Send a WAV file to encode."), 400
    with tempfile.TemporaryDirectory(prefix="dettato-mp3-") as folder:
        source, target = Path(folder) / "render.wav", Path(folder) / "render.mp3"
        source.write_bytes(wav)
        try:
            run_media_tool(["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file", "-f", "wav",
                            "-i", str(source), "-codec:a", "libmp3lame", "-q:a", "2", str(target)])
        except subprocess.CalledProcessError:
            app.logger.exception("MP3 encoding failed")
            return jsonify(error="The MP3 couldn’t be encoded. Try rendering a WAV instead."), 500
        return app.response_class(target.read_bytes(), mimetype="audio/mpeg")


@app.errorhandler(HTTPException)
def http_error(error):
    if request.path.startswith("/api/"):
        response = error.get_response()
        response.data = app.json.dumps({"error": error.description})
        response.content_type = "application/json"
        return response
    return error


@app.get("/api/progress/<uuid:progress_id>")
def transcription_progress(progress_id):
    with progress_lock:
        snapshot = active_progress.get(progress_id)
    response = jsonify(snapshot) if snapshot is not None else app.response_class(status=204)
    response.cache_control.no_store = True
    return response


@app.post("/api/transcribe")
def transcribe():
    progress_id = request.headers.get("X-Progress-ID")
    if progress_id is not None:
        try:
            progress_id = UUID(progress_id)
        except ValueError:
            return jsonify(error="X-Progress-ID must be a UUID."), 400

    def report(stage, completed=None, total=None):
        if progress_id is not None:
            snapshot = {"stage": stage}
            if total is not None and completed is not None:
                snapshot.update(completed=completed, total=total)
            with progress_lock:
                active_progress[progress_id] = snapshot

    if not inference_lock.acquire(blocking=False):
        return jsonify(error="A recording is already being transcribed. Try again when it finishes."), 409
    try:
        report("Receiving file")
        uploads = request.files.getlist("file")
        if len(uploads) != 1 or not uploads[0].filename:
            return jsonify(error="Choose one audio or video file."), 400
        upload = uploads[0]
        name = Path(upload.filename.replace("\\", "/")).name
        extension = Path(name).suffix.lower()
        if extension not in EXTENSIONS and extension not in VIDEO_DEMUXERS:
            return jsonify(error="Choose an audio file or an MP4, MOV, MKV, or WebM video."), 415

        with tempfile.TemporaryDirectory(prefix="dettato-") as folder:
            source = Path(folder) / ("recording" + extension)
            upload.save(source)
            report("Extracting audio" if extension in VIDEO_DEMUXERS else "Reading audio")
            try:
                audio = load_video_audio(source) if extension in VIDEO_DEMUXERS else load(str(source))
            except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
                if extension in VIDEO_DEMUXERS:
                    return jsonify(error="This video could not be decoded. Try another copy or export its audio as WAV."), 422
                return jsonify(error="This recording could not be decoded. Try exporting it as WAV."), 422

        if not audio.samples.size or not np.isfinite(audio.samples).all():
            return jsonify(error="This file contains no usable audio samples."), 422
        # A tiny clip can resample to zero samples at the note model's rate.
        if audio.seconds < 1 / 16000 and not audio.at(16000).size:
            return jsonify(error="This recording is too short to analyze. Choose a longer clip."), 422
        report("Preparing model")
        try:
            model = get_model()
        except Exception:
            app.logger.exception("Failed to load Dettato")
            return jsonify(error="Could not load the models. Check the Pinokio terminal for details."), 503

        try:
            if progress_id is None:
                result = model.transcribe(audio.samples, rate=audio.rate)
            else:
                result = transcribe_with_progress(model, audio, report)
            report("Writing MIDI")
            midi = io.BytesIO()
            result.to_midi().write(midi)
        except Exception:
            app.logger.exception("Transcription failed")
            return jsonify(error="Could not finish this transcription. Check the Pinokio terminal for details."), 500

        return jsonify(
            filename=Path(name).stem + ".mid",
            tracks=result.summary()["tracks"],
            midi_base64=base64.b64encode(midi.getvalue()).decode("ascii"),
        )
    finally:
        if progress_id is not None:
            with progress_lock:
                active_progress.pop(progress_id, None)
        inference_lock.release()


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", 0)))
