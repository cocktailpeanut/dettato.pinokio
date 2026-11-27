import subprocess
import tempfile
import unittest
from pathlib import Path

from server import app, load_video_audio


def make_video(path, second_track_disposition=None):
    command = [
        "ffmpeg", "-nostdin", "-v", "error",
        "-f", "lavfi", "-i", "color=size=16x16:rate=4:duration=0.5",
    ]
    if second_track_disposition is not None:
        command.extend([
            "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono:d=0.5",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=0.5",
            "-map", "0:v:0", "-map", "1:a:0", "-map", "2:a:0", "-c:a", "pcm_s16le",
            "-disposition:a:0", "0", "-disposition:a:1", second_track_disposition,
        ])
    subprocess.run([*command, "-c:v", "ffv1", str(path)], check=True)


class VideoAudioTest(unittest.TestCase):
    def test_uses_default_audio_track_or_first_track_at_its_native_rate(self):
        for disposition, rate in [("default", 48000), ("0", 16000)]:
            with self.subTest(disposition=disposition), tempfile.TemporaryDirectory() as folder:
                path = Path(folder) / "two-tracks.mkv"
                make_video(path, disposition)
                audio = load_video_audio(path)
                self.assertEqual(audio.rate, rate)
                self.assertEqual(audio.samples.shape, (rate // 2,))
                peak = abs(audio.samples).max()
                if disposition == "default":
                    self.assertGreater(peak, 0.1)
                else:
                    self.assertEqual(peak, 0)

    def test_reports_video_without_audio(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "picture-only.mkv"
            make_video(path)
            with path.open("rb") as video:
                response = app.test_client().post("/api/transcribe", data={"file": (video, path.name)})
        self.assertEqual(response.status_code, 422)
        self.assertIn("no audio track", response.get_json()["error"])
