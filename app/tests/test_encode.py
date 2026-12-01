import io
import math
import struct
import unittest
import wave

from server import app


def make_wav(seconds=0.5, rate=44100):
    frames = b"".join(
        struct.pack("<hh", sample, sample)
        for sample in (int(12000 * math.sin(2 * math.pi * 440 * i / rate)) for i in range(int(seconds * rate)))
    )
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as out:
        out.setnchannels(2)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(frames)
    return buffer.getvalue()


class EncodeMp3Test(unittest.TestCase):
    def setUp(self):
        self.client = app.test_client()

    def test_encodes_a_wav_render_to_mp3(self):
        response = self.client.post("/api/encode/mp3", data=make_wav(), content_type="audio/wav")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.mimetype, "audio/mpeg")
        mp3 = response.get_data()
        # An ID3 tag or an MPEG audio frame sync starts every MP3 ffmpeg writes.
        self.assertTrue(mp3[:3] == b"ID3" or (mp3[0] == 0xFF and mp3[1] & 0xE0 == 0xE0))
        self.assertGreater(len(mp3), 1000)

    def test_rejects_anything_that_is_not_a_wav(self):
        for body in [b"", b"not audio at all", b"RIFF\0\0\0\0AVI " + bytes(40)]:
            with self.subTest(body=body[:12]):
                response = self.client.post("/api/encode/mp3", data=body)
                self.assertEqual(response.status_code, 400)
                self.assertIn("WAV", response.get_json()["error"])


if __name__ == "__main__":
    unittest.main()
