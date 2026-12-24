import { SoundBankLoader, SpessaLog, SpessaSynthProcessor } from "./vendor/midi-synth/spessasynth-core-4.4.12.js";

function firstAtOrAfter(items, time, field) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (items[middle][field] < time) low = middle + 1;
    else high = middle;
  }
  return low;
}

class DettatoMidi extends AudioWorkletProcessor {
  constructor() {
    super();
    this.playing = false;
    this.port.onmessage = ({ data }) => {
      if (data.type === "load") {
        try {
          this.load(data.song, data.font);
          this.port.postMessage({ type: "ready" });
        } catch (error) {
          this.port.postMessage({ type: "error", message: "The MIDI instruments could not be prepared. " + error.message });
        }
      } else if (data.type === "play") {
        this.synth.stopAll(true);
        this.playing = true;
        this.origin = data.origin;
        this.revision = data.revision;
        this.enabled = data.enabled;
        this.cursor = firstAtOrAfter(this.events, data.position, "time");
        this.tracks.forEach((_, channel) => {
          if (this.enabled[channel]) this.resumeNotes(channel, data.position);
        });
      } else if (data.type === "pause") {
        this.playing = false;
        this.synth?.stopAll(true);
      } else if (data.type === "program" && this.synth) {
        // Sounding notes keep their old voice; the next notes use the new instrument.
        this.tracks[data.channel].program = data.program;
        this.synth.programChange(data.channel, data.program);
      } else if (data.type === "font" && this.synth) {
        // The old bank stays in place if the new one cannot be read.
        try {
          const bank = SoundBankLoader.fromArrayBuffer(data.font);
          this.synth.stopAll(true);
          this.synth.soundBankManager.addSoundBank(bank, "General MIDI");
          this.tracks.forEach(({ isDrum, program }, channel) => {
            this.synth.midiChannels[channel].setDrums(isDrum);
            this.synth.programChange(channel, program);
          });
          this.port.postMessage({ type: "font-ready", request: data.request });
        } catch (error) {
          this.port.postMessage({ type: "font-error", request: data.request,
            message: "This soundfont could not be loaded. " + (error.message || error) });
        }
      } else if (data.type === "audible" && this.synth) {
        data.enabled.forEach((enabled, channel) => {
          if (this.playing && enabled !== this.enabled[channel]) {
            if (enabled) this.resumeNotes(channel, currentTime - this.origin);
            else this.synth.midiChannels[channel].stopAllNotes(true);
          }
        });
        this.enabled = data.enabled;
      }
    };
  }

  load(song, font) {
    SpessaLog.setLogLevel(false, true, false);
    this.synth = new SpessaSynthProcessor(sampleRate, { effectsEnabled: false, eventsEnabled: false });
    this.synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(font), "General MIDI");
    this.duration = song.duration;
    this.events = [];
    this.tracks = song.tracks.map((track, channel) => {
      while (this.synth.midiChannels.length <= channel) this.synth.createMIDIChannel();
      this.synth.midiChannels[channel].setDrums(track.isDrum);
      this.synth.programChange(channel, track.program);

      // A channel per file track keeps programs and mute independent even after
      // the MIDI file's original pool of sixteen channels has been reused.
      const notes = track.notes.sort((a, b) => a.start - b.start);
      const latestEnd = new Float64Array(notes.length);
      let maximum = 0;
      notes.forEach((note, i) => {
        latestEnd[i] = maximum = Math.max(maximum, note.end);
        this.events.push({ time: note.start, channel, pitch: note.pitch, velocity: note.velocity });
        this.events.push({ time: note.end, channel, pitch: note.pitch, velocity: 0 });
      });
      return { notes, latestEnd, isDrum: track.isDrum, program: track.program };
    });
    this.events.sort((a, b) => a.time - b.time || Number(a.velocity > 0) - Number(b.velocity > 0));
    this.enabled = this.tracks.map(() => true);
  }

  resumeNotes(channel, position) {
    const { notes, latestEnd } = this.tracks[channel];
    // Skip all earlier notes as soon as none can sustain through the seek.
    for (let i = firstAtOrAfter(notes, position, "start") - 1; i >= 0 && latestEnd[i] > position; i--) {
      const note = notes[i];
      if (note.end > position) this.synth.noteOn(channel, note.pitch, note.velocity);
    }
  }

  render(left, right, from, to) {
    // The synth accepts at most 128 frames per call, even on browsers with larger blocks.
    for (let i = from; i < to; i += 128) this.synth.process(left, right, i, Math.min(to - i, 128));
  }

  process(inputs, outputs) {
    if (!this.playing) return true;
    const [left, right] = outputs[0];
    const position = currentTime - this.origin;
    const frames = Math.max(0, Math.min(left.length, Math.ceil((this.duration - position) * sampleRate)));
    const end = position + frames / sampleRate;
    let rendered = 0;
    while (this.cursor < this.events.length && this.events[this.cursor].time < end) {
      const event = this.events[this.cursor++];
      if (!this.enabled[event.channel]) continue;
      const frame = Math.max(0, Math.min(frames, Math.round((event.time - position) * sampleRate)));
      this.render(left, right, rendered, frame);
      rendered = frame;
      if (event.velocity) this.synth.noteOn(event.channel, event.pitch, event.velocity);
      else this.synth.noteOff(event.channel, event.pitch);
    }
    this.render(left, right, rendered, frames);
    if (frames < left.length) {
      this.playing = false;
      this.synth.stopAll(true);
      this.port.postMessage({ type: "end", revision: this.revision });
    }
    return true;
  }
}

registerProcessor("dettato-midi", DettatoMidi);
