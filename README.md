# Dettato

Turn a recording into a multi-track MIDI file on your computer. Dettato identifies notes, groups them by instrument, and transcribes drums. The MIDI preserves the timing of the performance. [Upstream project](https://github.com/kobimusic/dettato)

![Dettato in dark mode showing transcribed instrument and drum tracks on the MIDI timeline](screenshot.png)

## Use with Pinokio

The launcher has install paths for macOS, Windows, and Linux. A clean install and transcription have been verified on Apple Silicon macOS. Native end-to-end testing is pending for Windows, Linux, and Intel macOS.

1. Open **Dettato** in Pinokio and click **Install**. Setup downloads the Python packages and all four model files. After installation you can transcribe offline.
2. Click **Start**, then **Open Web UI**. Drop one audio or video file onto the timeline, or click **Open** in the toolbar.
3. The timeline confirms your filename. Click **Transcribe** below it or press **Enter** to start. The current stage and elapsed time appear in the same spot. During **Finding notes**, the progress bar counts completed sections of the recording. Later stages identify instruments and, when applicable, detect drums.
4. Click **Play** to hear the transcription. Each instrument has its own row. Melodic bars show pitch and duration, and drum hits are grouped by sound. Click the time ruler or a track to seek. Use **Solo** or **Mute** in the track’s left-hand controls to change what you hear.
5. To hear a track with another instrument, hover its name and click it. A menu lists all 128 General MIDI instruments, grouped by family. The instrument Dettato detected is marked “original”. After you change it, that track’s menu shows its original with a yellow ★, and a yellow “Original: …” note appears under the track name. The new instrument plays straight away, even during playback. Drum tracks keep their kit.
6. To change how the whole preview sounds, click **Import soundfont** next to Play. Choose **Import from file…** and pick a SoundFont (`.sf2`, `.sf3`) or DLS bank from your computer. Dettato switches to it at once, even during playback. Imported soundfonts are kept in your browser, so they’re still listed after a reload. Pick one from the same menu to switch back and forth, or click × to remove it. **TimGM6mb** is the built-in font.
7. Click **Export** in the toolbar and choose a format:
   - **Export as MIDI** saves the full transcription for your music software. Playback uses the notes in that same file. The exported file uses the instruments you picked, and each changed track is renamed after its new instrument.
   - **Render as .mp3** or **Render as .wav** turns that same MIDI file into a music file, played with the soundfont you selected and the instruments you picked. Rendering runs on your computer and takes about a second for a three-minute song; the button shows its progress, and **Cancel rendering** in the same menu stops it.

   Mute and Solo apply only to the preview: every export contains all tracks.

Supported audio formats include WAV, MP3, FLAC, OGG, M4A, AIFF, AIF, and Opus. You can also upload **MP4, MOV, MKV, and WebM** videos. Dettato extracts the default audio track, or the first audio track when the video has no default. Drum detection runs when the selected audio was recorded at 40 kHz or higher.

The first transcription after starting the app loads the models into memory.

On first play, the browser loads Tim Brechbill’s TimGM6mb sound bank from the local app at `GET /api/soundfont`. This GPL-2 sound bank ships with `pretty_midi`. SpessaSynth Core uses it to play the instrument and drum parts offline. [SpessaSynth Core](https://github.com/spessasus/spessasynth_core) · [TimGM6mb source and license](https://github.com/arbruijn/TimGM6mb)

The light/dark switch remembers your choice. On your first visit, the interface follows your system preference. Audio is processed locally. Download your MIDI before closing or reloading the page.

## Manage the installation

Stop the running app in Pinokio to access **Update** or **Reset**. Update refreshes Dettato and the model files, and pulls launcher changes when the project has a tracked Git branch. Reset removes the app’s Python environment and downloaded models. Click **Install** to set them up again. MIDI files you downloaded stay in your chosen download folder.

## Local API

Send one audio or video file to `POST /api/transcribe` as multipart form data in the `file` field. Use the address shown by Pinokio. The response contains the suggested MIDI `filename`, the file bytes in `midi_base64`, and a `tracks` array. Each track includes its `name`, integer `notes` count, and `is_drum` flag. A video without an audio track returns HTTP 422. Errors include an `error` message.

For live progress, send a fresh UUID in the optional `X-Progress-ID` request header. While the POST is pending, poll `GET /api/progress/<uuid>` using the same UUID. HTTP 200 returns the current `stage`. During note detection, `completed` and `total` count sections in that stage. HTTP 204 means there is no active progress for that ID. The MIDI and track list arrive in the original POST response.

### JavaScript

Run this in a browser module on the app’s origin, with a `File` from a file picker or drop event.

```javascript
async function transcribe(file) {
  const form = new FormData();
  form.append("file", file);
  const response = await fetch("/api/transcribe", { method: "POST", body: form });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);

  const bytes = Uint8Array.from(atob(result.midi_base64), c => c.charCodeAt(0));
  return {
    filename: result.filename,
    tracks: result.tracks,
    midi: new Blob([bytes], { type: "audio/midi" })
  };
}
```

### Python

This example uses the `requests` package. Pass the app URL and a recording as arguments to the script.

```python
import base64
import sys
from pathlib import Path

import requests

base_url, recording = sys.argv[1:]
with open(recording, "rb") as audio:
    response = requests.post(
        f"{base_url.rstrip('/')}/api/transcribe",
        files={"file": (Path(recording).name, audio)},
    )
response.raise_for_status()
result = response.json()
Path(result["filename"]).write_bytes(base64.b64decode(result["midi_base64"]))
for track in result["tracks"]:
    print(track["name"], track["notes"])
```

### curl

Set `APP_URL` to the address shown by Pinokio. This shell example writes the MIDI to `recording.mid`.

```sh
curl --fail-with-body --silent --show-error \
  -F 'file=@recording.wav' "$APP_URL/api/transcribe" -o result.json && \
python - <<'PY'
import base64
import json
from pathlib import Path

result = json.loads(Path("result.json").read_text())
Path("recording.mid").write_bytes(base64.b64decode(result["midi_base64"]))
PY
```

### Encode a WAV to MP3

`POST /api/encode/mp3` takes a WAV file as the raw request body and returns it encoded as an MP3 (`audio/mpeg`, LAME VBR quality 2). Dettato's **Render as .mp3** uses it, because browsers can't encode MP3 themselves. A body that isn't a WAV returns HTTP 400.

```sh
curl --fail-with-body --silent --show-error \
  -H 'Content-Type: audio/wav' --data-binary @song.wav "$APP_URL/api/encode/mp3" -o song.mp3
```
