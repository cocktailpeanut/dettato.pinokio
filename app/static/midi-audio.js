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
    const [font] = await Promise.all([
      fetch("/api/soundfont", { signal }).then(response => {
        if (!response.ok) throw new Error("The instrument soundfont could not be loaded.");
        return response.arrayBuffer();
      }),
      context.audioWorklet.addModule(workletURL)
    ]);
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
        } else if (data.type === "ready" || data.type === "error") {
          signal.removeEventListener("abort", cancel);
          if (data.type === "ready") resolve();
          else reject(new Error(data.message));
        }
      };
      node.port.postMessage({ type: "load", song: this.song, font }, [font]);
    });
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
    this.node?.disconnect();
    this.node?.port.close();
    this.context?.close().catch(() => {});
  }
}
