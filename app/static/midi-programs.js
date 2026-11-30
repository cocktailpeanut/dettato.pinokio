// Rewrites the instrument (program change) and track name of tracks in a
// standard MIDI file, copying every other byte through unchanged.

function readVlq(bytes, at) {
  let value = 0;
  for (let i = 0; i < 4; i++) {
    const byte = bytes[at++];
    if (byte === undefined) throw new Error("Truncated MIDI data");
    value = value * 128 + (byte & 127);
    if (byte < 128) return [value, at];
  }
  throw new Error("Invalid MIDI length");
}

function writeVlq(value) {
  const out = [value & 127];
  while ((value = Math.floor(value / 128)) > 0) out.unshift((value & 127) | 128);
  return out;
}

// Positions of every program change data byte and track-name event in one MTrk body.
function scanTrack(bytes, start, end) {
  const programs = [];
  let name = null;
  let status = null;
  let i = start;
  while (i < end) {
    [, i] = readVlq(bytes, i);
    const byte = bytes[i];
    if (byte === 0xff) {
      const type = bytes[i + 1];
      const [length, data] = readVlq(bytes, i + 2);
      if (type === 3 && name === null) name = {start: i, end: data + length};
      i = data + length;
    } else if (byte === 0xf0 || byte === 0xf7) {
      const [length, data] = readVlq(bytes, i + 1);
      i = data + length;
    } else {
      if (byte & 0x80) {
        status = byte;
        i++;
      }
      if (status === null) throw new Error("MIDI running status without a status byte");
      const kind = status >> 4;
      if (kind === 0xc) programs.push({channel: status & 15, at: i});
      i += kind === 0xc || kind === 0xd ? 1 : 2;
    }
  }
  return {programs, name};
}

/**
 * changes: [{source, channel, from, to, name?}]
 *   source  – zero-based MTrk index the track was read from
 *   channel – MIDI channel of the track inside that MTrk
 *   from/to – original and new General MIDI program
 *   name    – optional new track name (written to the MTrk's track-name event)
 */
export function setInstruments(bytes, changes) {
  const chunks = [];
  let i = 0;
  let track = -1;
  while (i < bytes.length) {
    const length = new DataView(bytes.buffer, bytes.byteOffset + i + 4, 4).getUint32(0);
    const id = String.fromCharCode(...bytes.subarray(i, i + 4));
    const body = bytes.subarray(i + 8, i + 8 + length);
    if (body.length !== length) throw new Error("Truncated MIDI chunk");
    i += 8 + length;
    if (id === "MTrk") track++;
    const edits = id === "MTrk" ? changes.filter(change => change.source === track) : [];
    if (!edits.length) {
      chunks.push(bytes.subarray(i - 8 - length, i));
      continue;
    }

    const {programs, name} = scanTrack(body, 0, body.length);
    const splices = [];
    for (const {channel, from, to, name: newName} of edits) {
      const onChannel = programs.filter(program => program.channel === channel);
      // A channel with no program change plays program 0, so give it an explicit one.
      if (!onChannel.length) splices.push({start: 0, end: 0, insert: [0, 0xc0 | channel, to]});
      for (const {at} of onChannel) {
        if (body[at] === from) splices.push({start: at, end: at + 1, insert: [to]});
      }
      if (newName !== undefined) {
        const text = [...new TextEncoder().encode(newName)];
        const event = [0xff, 3, ...writeVlq(text.length), ...text];
        if (name) splices.push({start: name.start, end: name.end, insert: event});
        else splices.push({start: 0, end: 0, insert: [0, ...event]});
      }
    }

    splices.sort((a, b) => a.start - b.start);
    const parts = [];
    let cursor = 0;
    for (const {start, end, insert} of splices) {
      parts.push(body.subarray(cursor, start), Uint8Array.from(insert));
      cursor = end;
    }
    parts.push(body.subarray(cursor));
    const size = parts.reduce((total, part) => total + part.length, 0);
    const header = new Uint8Array(8);
    header.set(bytes.subarray(i - 8 - length, i - length - 4));
    new DataView(header.buffer).setUint32(4, size);
    chunks.push(header, ...parts);
  }

  const out = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
