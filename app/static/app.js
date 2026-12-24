"use strict";

const byId = id => document.getElementById(id);
const form = byId("transcriber");
const input = byId("file");
const zone = byId("drop-zone");
const browse = byId("browse");
const emptyOpen = byId("empty-open");
const clear = byId("clear");
const submit = byId("submit");
const readySubmit = byId("ready-submit");
const download = byId("download");
const result = byId("result");
const error = byId("error");
const formats = input.accept.toLowerCase().split(",").map(extension => extension.trim()).filter(Boolean);
const fileHint = formats.map(extension => extension.replace(/^\./, "").toUpperCase()).join(", ");
const numberFormat = new Intl.NumberFormat();
let selected = null;
let busy = false;
let midiUrl = null;
let disposePlayer = null;

function status(state, message) {
  form.dataset.state = state;
  submit.disabled = readySubmit.disabled = state !== "ready" && state !== "retry";
  const label = byId("status-label");
  if (state === "ready") {
    const filename = document.createElement("bdi");
    filename.textContent = filename.title = message;
    label.replaceChildren(filename, " is ready");
  } else if (label.textContent !== message) {
    label.textContent = message;
  }
}
function showError(message = "") {
  error.hidden = !message;
  error.textContent = message;
}
function clearResult() {
  disposePlayer?.();
  disposePlayer = null;
  byId("preview-error").hidden = true;
  result.hidden = true;
  if (midiUrl) URL.revokeObjectURL(midiUrl);
  midiUrl = null;
  download.removeAttribute("href");
  download.removeAttribute("download");
  download.setAttribute("aria-disabled", "true");
  byId("track-count").textContent = "0";
  byId("tracks").replaceChildren();
}
function select(file) {
  clearResult();
  showError();
  selected = file;
  const fileTitle = byId("file-title");
  fileTitle.textContent = file ? file.name : "No file open";
  fileTitle.title = file?.name || "";
  clear.hidden = !file;
  clear.disabled = !file;
  status(file ? "ready" : "empty", file ? file.name : "Waiting for a file");
}
function acceptFiles(files) {
  if (busy || !files.length) return;
  if (files.length !== 1) {
    showError("Choose one recording at a time.");
    return;
  }
  const file = files[0];
  if (!formats.some(extension => file.name.toLowerCase().endsWith(extension))) {
    showError("Choose a supported audio or video file. " + fileHint + ".");
    return;
  }
  if (!file.size) {
    showError("This file is empty. Choose a recording with audio.");
    return;
  }
  select(file);
  readySubmit.focus({preventScroll: true});
}
function chooseFile() {
  if (!busy) input.click();
}
browse.addEventListener("click", chooseFile);
emptyOpen.addEventListener("click", chooseFile);
input.addEventListener("change", () => {
  acceptFiles(input.files);
  input.value = "";
});
clear.addEventListener("click", () => {
  select(null);
  browse.focus();
});
for (const eventName of ["dragover", "drop"]) {
  window.addEventListener(eventName, event => {
    if (event.dataTransfer.types.includes("Files")) event.preventDefault();
  });
}
zone.addEventListener("dragover", event => {
  if (busy || !event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
  zone.classList.add("dragging");
});
zone.addEventListener("dragleave", event => {
  if (!zone.contains(event.relatedTarget)) zone.classList.remove("dragging");
});
zone.addEventListener("drop", event => {
  event.preventDefault();
  zone.classList.remove("dragging");
  acceptFiles(event.dataTransfer.files);
});

function showResult(data) {
  const midiBytes = Uint8Array.from(atob(data.midi_base64), char => char.charCodeAt(0));
  midiUrl = URL.createObjectURL(new Blob([midiBytes], {type: "audio/midi"}));
  download.href = midiUrl;
  download.download = data.filename;
  download.setAttribute("aria-disabled", "false");
  const tracks = data.tracks.filter(track => track.notes > 0);
  byId("track-count").textContent = numberFormat.format(tracks.length);
  status(tracks.length ? "done" : "empty-result", tracks.length ? "Transcription complete" : "No notes detected");
  result.hidden = false;
  result.focus({preventScroll: true});
  if (tracks.length) loadPreview(midiBytes, midiUrl, tracks);
}

async function loadPreview(bytes, resultUrl, tracks) {
  try {
    const [{readMidi}, {mountPlayer}, {setInstruments}, {programNames}] = await Promise.all([
      import("./midi-reader.js"), import("./player-view.js"), import("./midi-programs.js"), import("./gm-instruments.js")
    ]);
    if (midiUrl !== resultUrl) return;
    const song = readMidi(bytes);
    if (song.tracks.some(track => track.notes.length)) {
      const originals = song.tracks.map(({source, channel, program}) => ({source, channel, program}));
      const perSource = new Map();
      for (const {source} of originals) perSource.set(source, (perSource.get(source) || 0) + 1);
      const picked = new Map();
      disposePlayer = mountPlayer(song, {onInstrumentChange(index, program) {
        const {source, channel, program: from} = originals[index];
        if (program === from) picked.delete(index);
        // Rename the exported track too, unless its MIDI track also holds other instruments.
        else picked.set(index, {source, channel, from, to: program,
          name: perSource.get(source) === 1 ? programNames[program] : undefined});
        const message = byId("preview-error");
        let exported;
        try {
          exported = picked.size ? setInstruments(bytes, [...picked.values()]) : bytes;
        } catch {
          message.textContent = "The new instrument plays in the preview, but couldn’t be saved to the exported MIDI.";
          message.hidden = false;
          return;
        }
        const url = URL.createObjectURL(new Blob([exported], {type: "audio/midi"}));
        URL.revokeObjectURL(midiUrl);
        midiUrl = download.href = url;
      }});
      return;
    }
    throw new Error("The MIDI preview has no playable tracks.");
  } catch {
    if (midiUrl !== resultUrl) return;
    const message = byId("preview-error");
    message.textContent = "The preview could not be opened. You can still export the MIDI file.";
    message.hidden = false;
  }
  const list = byId("tracks");
  list.replaceChildren();
  for (const track of tracks) {
    const item = document.createElement("li");
    item.className = "track-fallback";
    const name = document.createElement("span");
    name.className = "track-name";
    name.textContent = track.name;
    const count = document.createElement("span");
    count.className = "note-count";
    count.textContent = numberFormat.format(track.notes) + (track.notes === 1 ? " note" : " notes");
    item.append(name, count);
    list.append(item);
  }
}

function newProgressId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function watchProgress(id) {
  const controller = new AbortController();
  const elapsed = byId("elapsed");
  const sections = byId("section-progress");
  const bar = byId("progress-bar");
  const started = performance.now();
  let nextPoll;

  function tick() {
    const seconds = Math.floor((performance.now() - started) / 1000);
    elapsed.textContent = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0") + " elapsed";
  }
  function render(snapshot) {
    status("busy", snapshot.stage || "Transcribing…");
    const {completed, total} = snapshot;
    sections.hidden = !(Number.isInteger(total) && total > 0 && Number.isInteger(completed) && completed >= 0 && completed <= total);
    if (sections.hidden) return;
    const count = numberFormat.format(completed) + " of " + numberFormat.format(total) + (total === 1 ? " section" : " sections");
    bar.max = total;
    bar.value = completed;
    bar.setAttribute("aria-valuetext", count);
    byId("section-count").textContent = count;
  }
  async function poll() {
    try {
      const response = await fetch("/api/progress/" + id, {signal: controller.signal, cache: "no-store"});
      if (!response.ok) throw new Error("Progress unavailable");
      const snapshot = response.status === 204 ? {} : await response.json();
      if (!controller.signal.aborted) render(snapshot);
    } catch {
      if (!controller.signal.aborted) render({stage: "Transcribing… progress unavailable"});
    }
    if (!controller.signal.aborted) nextPoll = setTimeout(poll, 500);
  }

  tick();
  elapsed.hidden = false;
  const clock = setInterval(tick, 1000);
  nextPoll = setTimeout(poll, 500);
  return () => {
    controller.abort();
    clearTimeout(nextPoll);
    clearInterval(clock);
    elapsed.hidden = sections.hidden = true;
  };
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!selected || busy) return;
  busy = true;
  browse.disabled = emptyOpen.disabled = clear.disabled = true;
  zone.classList.remove("dragging");
  clearResult();
  showError();
  status("busy", "Transcribing…");
  let stopProgress;
  try {
    const id = newProgressId();
    stopProgress = watchProgress(id);
    const request = new FormData();
    request.append("file", selected);
    const response = await fetch("/api/transcribe", {method: "POST", headers: {"X-Progress-ID": id}, body: request});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Transcription failed. Try again.");
    if (!Array.isArray(data.tracks) || !data.midi_base64 || !data.filename) {
      throw new Error("The transcription result was incomplete. Try again.");
    }
    showResult(data);
  } catch (reason) {
    clearResult();
    showError(reason instanceof TypeError
      ? "Couldn’t reach Dettato. Check that it’s running and try again."
      : reason.message || "Transcription failed. Try again.");
    status("retry", "Ready to retry");
  } finally {
    stopProgress?.();
    busy = false;
    browse.disabled = emptyOpen.disabled = false;
    clear.disabled = !selected;
    if (!readySubmit.disabled) readySubmit.focus({preventScroll: true});
  }
});

select(null);
