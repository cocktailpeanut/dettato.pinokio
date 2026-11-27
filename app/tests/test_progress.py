import base64
import io
import threading
import unittest
import wave
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

import numpy as np
import torch
from dettato.audio import Audio
from dettato.pipeline import Transcription
from dettato.transcriber.core import HEADS, Transcriber

import server
from progress import transcribe_with_progress


def upload(progress_id=None):
    audio = io.BytesIO()
    with wave.open(audio, "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", ""))
        wav.writeframes(bytes(3200))
    audio.seek(0)
    headers = {} if progress_id is None else {"X-Progress-ID": str(progress_id)}
    return server.app.test_client().post(
        "/api/transcribe", data={"file": (audio, "private recording.wav")}, headers=headers
    )


class ProgressAPITest(unittest.TestCase):
    def test_only_active_request_can_poll_and_competitors_cannot_clear_its_progress(self):
        started, finish = threading.Event(), threading.Event()
        owner, other = uuid4(), uuid4()
        client = server.app.test_client()

        def transcribe(model, audio, report):
            report("Finding notes", 2, 5)
            started.set()
            if not finish.wait(timeout=10):
                raise TimeoutError("Test did not release the transcription")
            return Transcription("test", audio.seconds, [])

        with patch.object(server, "get_model"), patch.object(server, "transcribe_with_progress", transcribe):
            with ThreadPoolExecutor(max_workers=1) as worker:
                future = worker.submit(upload, owner)
                try:
                    self.assertTrue(started.wait(timeout=5))
                    for competing_id in [other, owner]:
                        self.assertEqual(upload(competing_id).status_code, 409)
                    self.assertEqual(client.get(f"/api/progress/{other}").status_code, 204)
                    snapshot = client.get(f"/api/progress/{owner}")
                    self.assertEqual(snapshot.status_code, 200)
                    self.assertEqual(snapshot.get_json(), {"stage": "Finding notes", "completed": 2, "total": 5})
                finally:
                    finish.set()
                self.assertEqual(future.result().status_code, 200)
        self.assertEqual(client.get(f"/api/progress/{owner}").status_code, 204)

    def test_failed_request_releases_progress_and_legacy_upload_still_works(self):
        owner = uuid4()
        with patch.object(server, "get_model") as get_model:
            with patch.object(server, "transcribe_with_progress", side_effect=RuntimeError("inference failed")) as adapter:
                with self.assertLogs(server.app.logger, level="ERROR"):
                    self.assertEqual(upload(owner).status_code, 500)
                self.assertEqual(server.app.test_client().get(f"/api/progress/{owner}").status_code, 204)
                get_model.return_value.transcribe.return_value = Transcription("test", 0.1, [])
                response = upload()
                adapter.assert_called_once()
            get_model.return_value.transcribe.assert_called_once()
        self.assertEqual(response.status_code, 200)
        result = response.get_json()
        self.assertEqual(result["filename"], "private recording.mid")
        self.assertEqual(result["tracks"], [])
        self.assertTrue(base64.b64decode(result["midi_base64"]).startswith(b"MThd"))


class WindowProgressTest(unittest.TestCase):
    def test_counts_consumed_windows_and_restores_hooks_after_success_or_failure(self):
        class TinyNetwork(torch.nn.Module):
            hop_out = 0.01

            def forward(self, samples, taps):
                return {head: samples[:, :1] for head in HEADS}

        audio = Audio(np.zeros(5 * 16000, dtype=np.float32), 16000)
        transcriber = Transcriber(TinyNetwork(), {})
        # Keep a pre-existing instance override to check that cleanup restores it.
        transcriber.windows = transcriber.windows
        original_attributes = vars(transcriber).copy()
        for fail in (False, True):
            with self.subTest(fail=fail):
                counts = []

                def report(stage, completed=None, total=None):
                    if stage == "Finding notes" and total is not None:
                        counts.append((completed, total))

                def transcribe(samples, rate):
                    consumed = 0
                    for starts, _, _ in transcriber.windows(samples, batch=2, pad_batch=True):
                        self.assertEqual(counts[-1][0], consumed)
                        if fail:
                            raise RuntimeError("interrupted while consuming the batch")
                        consumed += len(starts)
                    return consumed

                model = SimpleNamespace(transcriber=transcriber, transcribe=transcribe)
                if fail:
                    with self.assertRaisesRegex(RuntimeError, "interrupted"):
                        transcribe_with_progress(model, audio, report)
                    self.assertEqual(counts, [(0, 5)])
                else:
                    self.assertEqual(transcribe_with_progress(model, audio, report), 5)
                    self.assertEqual(counts, [(0, 5), (2, 5), (4, 5), (5, 5)])
                self.assertEqual(vars(transcriber), original_attributes)
