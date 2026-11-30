import parseMidi from "./vendor/midi-reader/parse-midi.js";

function secondsPerTick(header, microsecondsPerBeat) {
  if (header.ticksPerBeat > 0) return microsecondsPerBeat / 1e6 / header.ticksPerBeat;
  const {framesPerSecond, ticksPerFrame} = header;
  if (![24, 25, 29, 30].includes(framesPerSecond) || !ticksPerFrame) {
    throw new Error("Invalid MIDI time division");
  }
  const frames = framesPerSecond === 29 ? 30000 / 1001 : framesPerSecond;
  return 1 / (frames * ticksPerFrame);
}

function instrument(source, channel) {
  const program = source.programs[channel];
  const key = channel * 128 + program;
  let track = source.instruments.get(key);
  if (!track) {
    const isDrum = channel === 9;
    const name = source.name || (isDrum ? "Drums" : `Track ${source.number}`);
    track = {name, program, isDrum, source: source.number - 1, channel, notes: []};
    source.instruments.set(key, track);
  }
  return track;
}

export function readMidi(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError("Expected MIDI bytes");
  let file;
  try {
    file = parseMidi(bytes);
  } catch (error) {
    throw new Error(`Could not read MIDI: ${error.message || error}`);
  }
  const {header, tracks} = file;
  if (!tracks.length || ![0, 1].includes(header.format) || (header.format === 0 && tracks.length !== 1)) {
    throw new Error("Expected a format 0 or 1 MIDI file with at least one track");
  }

  // Each MTrk keeps its own channel state. Large Dettato arrangements reuse
  // channels across tracks, so channel numbers alone cannot identify an instrument.
  const timeline = [];
  const sources = tracks.map((events, index) => {
    if (events.at(-1)?.type !== "endOfTrack") throw new Error("Missing MIDI end-of-track event");
    const source = {
      number: index + 1,
      name: events.find(e => e.type === "trackName")?.text || events.find(e => e.type === "instrumentName")?.text,
      programs: new Uint8Array(16),
      instruments: new Map(),
      pending: new Map(),
    };
    let tick = 0;
    for (const event of events) {
      tick += event.deltaTime;
      if (["setTempo", "programChange", "noteOn", "noteOff"].includes(event.type)) {
        timeline.push({tick, event, source});
      }
    }
    return source;
  });
  timeline.sort((a, b) => a.tick - b.tick);

  let tickLength = secondsPerTick(header, 500000);
  let tempoTick = 0;
  let tempoSeconds = 0;
  let duration = 0;
  for (const {tick, event, source} of timeline) {
    const seconds = tempoSeconds + (tick - tempoTick) * tickLength;
    if (event.type === "setTempo") {
      if (!event.microsecondsPerBeat) throw new Error("Invalid MIDI tempo");
      tempoTick = tick;
      tempoSeconds = seconds;
      tickLength = secondsPerTick(header, event.microsecondsPerBeat);
    } else if (event.type === "programChange") {
      source.programs[event.channel] = event.programNumber;
    } else {
      const pitch = event.noteNumber;
      const key = event.channel * 128 + pitch;
      const pending = source.pending.get(key);
      if (event.type === "noteOn") {
        const entry = {track: instrument(source, event.channel), start: seconds, velocity: event.velocity};
        if (pending) pending.push(entry);
        else source.pending.set(key, [entry]);
      } else if (pending) {
        // MIDI note-offs carry a channel and pitch, but no individual note ID.
        const {track, start, velocity} = pending.shift();
        if (!pending.length) source.pending.delete(key);
        track.notes.push({start, end: seconds, pitch, velocity});
        duration = Math.max(duration, seconds);
      }
    }
  }
  const instruments = sources.flatMap(source => [...source.instruments.values()]);
  for (const track of instruments) track.notes.sort((a, b) => a.start - b.start);
  return {duration, tracks: instruments.filter(track => track.notes.length)};
}
