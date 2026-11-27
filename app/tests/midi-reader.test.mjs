import assert from "node:assert/strict";
import test from "node:test";
import {readMidi} from "../static/midi-reader.js";

// Build small standard MIDI chunks from their event bytes at 100 ticks per beat.
function midiFile(...tracks) {
  const chunks = [Buffer.from("MThd"), Buffer.from([0, 0, 0, 6, 0, 1, 0, tracks.length, 0, 100])];
  for (const events of tracks) {
    const payload = Buffer.from([...events, 0, 0xff, 0x2f, 0]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(payload.length);
    chunks.push(Buffer.from("MTrk"), length, payload);
  }
  return Buffer.concat(chunks);
}

test("reads Dettato's actual six-note MIDI export and its empty export", () => {
  const music = Buffer.from(
    "TVRoZAAAAAYAAQACANxNVHJrAAAAEwD/UQMHoSAA/1gEBAIYCAH/LwBNVHJrAAAARQD/Aw9lbGVjdHJpYyBndWl0YXIAwBotkDxxggRAZgY8AIF9Q3UEQACCAEhnCEMAgXxDdAZIAIF+QGsIQwCCAEAAAf8vAA==",
    "base64"
  );
  const {duration, tracks} = readMidi(music);
  assert.equal(tracks.length, 1);
  const [guitar] = tracks;
  assert.equal(guitar.name, "electric guitar");
  assert.equal(guitar.program, 26);
  assert.equal(guitar.isDrum, false);
  assert.deepEqual(guitar.notes.map(n => n.pitch), [60, 64, 67, 72, 67, 64]);
  assert.equal(guitar.notes[0].velocity, 113);
  assert.ok(Math.abs(guitar.notes[0].start - 0.10227272727272727) < 1e-10);
  assert.ok(Math.abs(duration - 3.6545454545454543) < 1e-10);
  const empty = Buffer.from("TVRoZAAAAAYAAQABANxNVHJrAAAAEwD/UQMHoSAA/1gEBAIYCAH/LwA=", "base64");
  assert.deepEqual(readMidi(empty), {duration: 0, tracks: []});
});

test("uses a shared tempo map and pairs overlapping notes per physical track and channel", () => {
  const midi = midiFile(
    [100, 0xff, 0x51, 3, 0x0f, 0x42, 0x40], // change from 120 to 60 BPM
    [0, 0xff, 3, 4, ...Buffer.from("Lead"), 0, 0xc0, 80,
      50, 0x90, 60, 100, 25, 60, 70, 25, 60, 0, 50, 0x80, 60, 0],
    [0, 0xff, 3, 4, ...Buffer.from("Bass"), 0, 0xc0, 33, 0, 0x90, 60, 55, 125, 0x80, 60, 0],
    [0, 0x99, 36, 110, 20, 0x89, 36, 0]
  );
  const {duration, tracks} = readMidi(midi);
  assert.equal(duration, 1);
  assert.deepEqual(tracks.map(t => [t.name, t.program, t.isDrum]), [
    ["Lead", 80, false], ["Bass", 33, false], ["Drums", 0, true],
  ]);
  assert.deepEqual(tracks[0].notes, [
    {start: 0.25, end: 0.5, pitch: 60, velocity: 100},
    {start: 0.375, end: 1, pitch: 60, velocity: 70},
  ]);
  assert.deepEqual(tracks[1].notes, [{start: 0, end: 0.75, pitch: 60, velocity: 55}]);
  assert.deepEqual(tracks[2].notes, [{start: 0, end: 0.1, pitch: 36, velocity: 110}]);
});

test("rejects invalid headers, truncated chunks and malformed note events", () => {
  assert.throws(() => readMidi(Buffer.from("not MIDI")));
  assert.throws(() => readMidi(midiFile([]).subarray(0, -2)));
  assert.throws(() => readMidi(midiFile([0, 0x90, 60, 0xff])));
});
