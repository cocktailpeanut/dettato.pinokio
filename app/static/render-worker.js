// Renders a MIDI file to a 16-bit stereo WAV with a soundfont, faster than real time.
// It plays the file exactly like the preview does (midi-worklet.js): one synth channel
// per track, the same synth settings, note-offs before note-ons at the same instant.
import { SoundBankLoader, SpessaLog, SpessaSynthProcessor } from "./vendor/midi-synth/spessasynth-core-4.4.12.js";
import { readMidi } from "./midi-reader.js";

const BLOCK = 128;           // the synth renders at most 128 frames per call
const TAIL_MAX = 6;          // seconds allowed for releases to ring out after the last note
const SILENCE = 1 / 32768;   // below one 16-bit step counts as silence

function render(midi, font, sampleRate, progress) {
  SpessaLog.setLogLevel(false, false, false);
  const song = readMidi(new Uint8Array(midi));
  if (!song.tracks.length) throw new Error("This MIDI file has no notes to render.");
  const synth = new SpessaSynthProcessor(sampleRate, { effectsEnabled: false, eventsEnabled: false });
  synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(font), "General MIDI");

  const events = [];
  song.tracks.forEach((track, channel) => {
    while (synth.midiChannels.length <= channel) synth.createMIDIChannel();
    synth.midiChannels[channel].setDrums(track.isDrum);
    synth.programChange(channel, track.program);
    for (const note of track.notes) {
      events.push({ time: note.start, channel, pitch: note.pitch, velocity: note.velocity });
      events.push({ time: note.end, channel, pitch: note.pitch, velocity: 0 });
    }
  });
  events.sort((a, b) => a.time - b.time || Number(a.velocity > 0) - Number(b.velocity > 0));

  const capacity = Math.ceil((song.duration + TAIL_MAX) * sampleRate);
  const left = new Float32Array(capacity);
  const right = new Float32Array(capacity);
  const renderTo = (from, to) => {
    for (let i = from; i < to; i += BLOCK) synth.process(left, right, i, Math.min(to - i, BLOCK));
  };

  let frame = 0;
  let reported = 0;
  for (const event of events) {
    const at = Math.min(capacity, Math.round(event.time * sampleRate));
    if (at > frame) {
      renderTo(frame, at);
      frame = at;
    }
    if (event.velocity) synth.noteOn(event.channel, event.pitch, event.velocity);
    else synth.noteOff(event.channel, event.pitch);
    if (frame - reported > sampleRate / 2) {
      reported = frame;
      progress(frame / capacity);
    }
  }

  // Let releases ring out, then stop at the first quarter second of silence.
  let quiet = 0;
  while (frame < capacity && quiet < sampleRate / 4) {
    const to = Math.min(capacity, frame + BLOCK);
    renderTo(frame, to);
    let loud = false;
    for (let i = frame; i < to; i++) {
      if (Math.abs(left[i]) > SILENCE || Math.abs(right[i]) > SILENCE) { loud = true; break; }
    }
    quiet = loud ? 0 : quiet + (to - frame);
    frame = to;
  }
  return { left: left.subarray(0, frame), right: right.subarray(0, frame) };
}

function encodeWav({ left, right }, sampleRate) {
  // Scale down only if the mix would clip; a quiet render keeps its level.
  let peak = 0;
  for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const gain = peak > 0.999 ? 0.999 / peak : 1;
  const bytes = left.length * 4;
  const view = new DataView(new ArrayBuffer(44 + bytes));
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + bytes, true); text(8, "WAVE");
  text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, bytes, true);
  for (let i = 0, at = 44; i < left.length; i++, at += 4) {
    view.setInt16(at, Math.round(Math.max(-1, Math.min(1, left[i] * gain)) * 32767), true);
    view.setInt16(at + 2, Math.round(Math.max(-1, Math.min(1, right[i] * gain)) * 32767), true);
  }
  return view.buffer;
}

self.onmessage = ({ data: { midi, font, sampleRate } }) => {
  try {
    const audio = render(midi, font, sampleRate, fraction => self.postMessage({ type: "progress", fraction }));
    self.postMessage({ type: "progress", fraction: 1 });
    const wav = encodeWav(audio, sampleRate);
    self.postMessage({ type: "done", wav, seconds: audio.left.length / sampleRate }, [wav]);
  } catch (error) {
    self.postMessage({ type: "error", message: error.message || String(error) });
  }
};
