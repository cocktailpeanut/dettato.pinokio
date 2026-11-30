import * as soundfonts from "./soundfonts.js";

const workletURL = new URL("./midi-worklet.js", import.meta.url);

export class MidiTransport {
  constructor(song) {
    this.song = song;
    this.enabled = song.tracks.map(() => true);
    this.position = 0;
    this.origin = 0;
    this.running = false;
    this.revision = 0;
    this.abort = new AbortController();
    this.context = null;
    this.node = null;
    this.ready = null;
    this.fontId = null;
    this.fontRequests = new Map();
    this.fontRequest = 0;
    this.fontQueue = Promise.resolve();
    // Set by the view: a soundfont swap pauses and resumes playback on its own.
    this.onstatechange = null;
    soundfonts.onSelect(() => this.applyFont(), this.abort.signal);
  }

  get currentTime() {
    return this.running ? Math.min(this.song.duration, this.context.currentTime - this.origin) : this.position;
  }

  get playing() {
    return this.running && this.currentTime < this.song.duration;
  }

  async load() {
    const { signal } = this.abort;
    const context = this.context;
    if (!context.audioWorklet) throw new Error("MIDI playback needs a browser with AudioWorklet support on localhost or HTTPS.");
    await soundfonts.ready;
    const fontId = soundfonts.current().id;
    const [font] = await Promise.all([soundfonts.data(fontId), context.audioWorklet.addModule(workletURL)]);
    signal.throwIfAborted();
    const node = new AudioWorkletNode(context, "dettato-midi", {
      numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2]
    });
    this.node = node;
    node.connect(context.destination);
    await new Promise((resolve, reject) => {
      const cancel = () => reject(new DOMException("Player closed", "AbortError"));
      signal.addEventListener("abort", cancel, { once: true });
      node.onprocessorerror = () => {
        if (this.node !== node) return;
        signal.removeEventListener("abort", cancel);
        this.position = this.currentTime;
        this.running = false;
        node.disconnect();
        node.port.close();
        this.node = null;
        this.ready = null;
        reject(new Error("The MIDI synthesizer stopped unexpectedly."));
      };
      node.port.onmessage = ({ data }) => {
        if (data.type === "end" && data.revision === this.revision) {
          this.position = this.song.duration;
          this.running = false;
        } else if (data.type === "font-ready" || data.type === "font-error") {
          const request = this.fontRequests.get(data.request);
          this.fontRequests.delete(data.request);
          if (data.type === "font-ready") request?.resolve();
          else request?.reject(new Error(data.message));
        } else if (data.type === "ready" || data.type === "error") {
          signal.removeEventListener("abort", cancel);
          if (data.type === "ready") resolve();
          else reject(new Error(data.message));
        }
      };
      node.port.postMessage({ type: "load", song: this.song, font }, [font]);
    });
    this.fontId = fontId;
  }

  // Swaps the synth's sound bank for the selected soundfont. Playback pauses
  // while the new bank is read, then resumes where it was. Swaps run one at a
  // time, so the last soundfont picked is the one that stays loaded.
  applyFont() {
    const swap = this.fontQueue.then(() => this.swapFont());
    this.fontQueue = swap.catch(() => {});
    return swap;
  }

  async swapFont() {
    if (!this.ready) return;
    await this.ready.catch(() => {});
    const font = soundfonts.current();
    if (!this.node || !font || font.id === this.fontId) return;
    const bytes = await soundfonts.data(font.id);
    if (!this.node || this.abort.signal.aborted) return;
    const resume = this.playing ? this.currentTime : null;
    if (resume !== null) {
      this.pause();
      this.onstatechange?.();
    }
    const revision = this.revision;
    const request = ++this.fontRequest;
    try {
      await new Promise((resolve, reject) => {
        this.fontRequests.set(request, { resolve, reject });
        this.node.port.postMessage({ type: "font", font: bytes, request }, [bytes]);
      });
      this.fontId = font.id;
    } catch (error) {
      // A closed player keeps no font, so the user's pick still stands.
      if (!this.abort.signal.aborted) throw error;
    } finally {
      if (resume !== null && revision === this.revision && this.node && !this.abort.signal.aborted) {
        this.startAt(resume);
        this.onstatechange?.();
      }
    }
  }

  async play() {
    if (this.playing || this.abort.signal.aborted || !this.song.duration) return;
    const revision = ++this.revision;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) throw new Error("This browser does not support MIDI audio playback.");
    this.context ??= new Audio({ latencyHint: "interactive" });
    // Start/resume under the user's click, before any file or module loads.
    const resumed = this.context.resume();
    this.ready ??= this.load().catch(error => {
      this.node?.disconnect();
      this.node?.port.close();
      this.node = null;
      this.ready = null;
      throw error;
    });
    try {
      await Promise.all([resumed, this.ready]);
    } catch (error) {
      if (this.abort.signal.aborted || revision !== this.revision) return;
      throw error;
    }
    if (revision !== this.revision || this.abort.signal.aborted) return;
    this.startAt(this.currentTime >= this.song.duration ? 0 : this.currentTime);
  }

  startAt(seconds) {
    this.position = seconds;
    this.origin = this.context.currentTime - seconds;
    this.running = true;
    this.node.port.postMessage({
      type: "play", origin: this.origin, position: seconds, enabled: this.enabled, revision: ++this.revision
    });
  }

  pause() {
    this.revision++;
    this.position = this.currentTime;
    this.running = false;
    this.node?.port.postMessage({ type: "pause" });
  }

  seek(seconds) {
    if (!Number.isFinite(seconds)) return;
    const position = Math.max(0, Math.min(this.song.duration, seconds));
    if (this.playing && position < this.song.duration) {
      this.startAt(position);
    } else {
      if (this.running) this.pause();
      this.position = position;
    }
  }

  setAudible(enabledArray) {
    this.enabled = this.song.tracks.map((_, i) => Boolean(enabledArray[i]));
    this.node?.port.postMessage({ type: "audible", enabled: this.enabled });
  }

  setProgram(index, program) {
    // Later loads read the song, so an instrument picked before the first Play still applies.
    this.song.tracks[index].program = program;
    this.node?.port.postMessage({ type: "program", channel: index, program });
  }

  dispose() {
    if (this.abort.signal.aborted) return;
    this.pause();
    this.abort.abort();
    for (const { reject } of this.fontRequests.values()) reject(new DOMException("Player closed", "AbortError"));
    this.fontRequests.clear();
    this.node?.disconnect();
    this.node?.port.close();
    this.context?.close().catch(() => {});
  }
}
