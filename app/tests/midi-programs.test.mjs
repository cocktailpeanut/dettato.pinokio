import assert from "node:assert/strict";
import test from "node:test";
import {readMidi} from "../static/midi-reader.js";
import {setInstruments} from "../static/midi-programs.js";

function midiFile(...tracks) {
  const chunks = [Buffer.from("MThd"), Buffer.from([0, 0, 0, 6, 0, 1, 0, tracks.length, 0, 100])];
  for (const events of tracks) {
    const payload = Buffer.from([...events, 0, 0xff, 0x2f, 0]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(payload.length);
    chunks.push(Buffer.from("MTrk"), length, payload);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

// Dettato's actual export: one "electric guitar" track on program 26.
const dettato = new Uint8Array(Buffer.from(
  "TVRoZAAAAAYAAQACANxNVHJrAAAAEwD/UQMHoSAA/1gEBAIYCAH/LwBNVHJrAAAARQD/Aw9lbGVjdHJpYyBndWl0YXIAwBotkDxxggRAZgY8AIF9Q3UEQACCAEhnCEMAgXxDdAZIAIF+QGsIQwCCAEAAAf8vAA==",
  "base64"
));

test("reports the MIDI track and channel each instrument came from", () => {
  const [guitar] = readMidi(dettato).tracks;
  assert.equal(guitar.source, 1);
  assert.equal(guitar.channel, 0);
});

test("changes the program and track name of a Dettato export and keeps its notes", () => {
  const before = readMidi(dettato);
  const after = readMidi(setInstruments(dettato, [{source: 1, channel: 0, from: 26, to: 40, name: "Violin"}]));
  assert.equal(after.tracks[0].program, 40);
  assert.equal(after.tracks[0].name, "Violin");
  assert.deepEqual(after.tracks[0].notes, before.tracks[0].notes);
  assert.equal(after.duration, before.duration);
});

test("only touches the requested channel and program, and adds a missing program change", () => {
  const midi = midiFile(
    [0, 0xff, 3, 4, ...Buffer.from("Lead"), 0, 0xc0, 80, 0, 0xc1, 80,
      0, 0x90, 60, 100, 50, 0x80, 60, 0, 0, 0x91, 62, 90, 50, 0x81, 62, 0],
    [0, 0x92, 48, 70, 20, 48, 0] // no program change, running status note-off
  );
  const out = readMidi(setInstruments(midi, [
    {source: 0, channel: 0, from: 80, to: 0},
    {source: 1, channel: 2, from: 0, to: 33, name: "Electric Bass (finger)"},
  ]));
  assert.deepEqual(out.tracks.map(t => [t.name, t.program, t.channel]), [
    ["Lead", 0, 0], ["Lead", 80, 1], ["Electric Bass (finger)", 33, 2],
  ]);
  assert.deepEqual(out.tracks[2].notes, [{start: 0, end: 0.1, pitch: 48, velocity: 70}]);
});

test("returns identical bytes when nothing changes", () => {
  assert.deepEqual(setInstruments(dettato, []), dettato);
});
