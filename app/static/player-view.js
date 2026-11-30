import {MidiTransport} from "./midi-audio.js";
import {families, programNames} from "./gm-instruments.js";

const drumNames = [
  "Acoustic kick", "Kick", "Side stick", "Acoustic snare", "Hand clap", "Electric snare",
  "Low floor tom", "Closed hi-hat", "High floor tom", "Pedal hi-hat", "Low tom", "Open hi-hat",
  "Low-mid tom", "High-mid tom", "Crash 1", "High tom", "Ride 1", "China cymbal",
  "Ride bell", "Tambourine", "Splash", "Cowbell", "Crash 2", "Vibraslap", "Ride 2",
  "High bongo", "Low bongo", "Muted high conga", "Open high conga", "Low conga",
  "High timbale", "Low timbale", "High agogo", "Low agogo", "Cabasa", "Maracas",
  "Short whistle", "Long whistle", "Short güiro", "Long güiro", "Claves",
  "High wood block", "Low wood block", "Muted cuíca", "Open cuíca", "Muted triangle", "Open triangle"
];
const compactDrums = [
  "Ac kick", "Kick", "Stick", "Snare", "Clap", "El snare", "Lo floor", "Cl hat",
  "Hi floor", "Ped hat", "Lo tom", "Op hat", "LM tom", "HM tom", "Crash 1",
  "Hi tom", "Ride 1", "China", "Bell", "Tamb.", "Splash", "Cowbell", "Crash 2",
  "Vibra.", "Ride 2", "Hi bong.", "Lo bong.", "Mt conga", "Op conga", "Lo conga",
  "Hi timb.", "Lo timb.", "Hi agogo", "Lo agogo", "Cabasa", "Maracas", "Sh whist.",
  "Lg whist.", "Sh güiro", "Lg güiro", "Claves", "Hi block", "Lo block", "Mt cuíca",
  "Op cuíca", "Mt tri.", "Op tri."
];
const noteNames = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const noteName = pitch => noteNames[pitch % 12] + (Math.floor(pitch / 12) - 1);
const blackKeys = new Set([1, 3, 6, 8, 10]);
const byId = id => document.getElementById(id);

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function timeLabel(seconds, decimals = 0) {
  const scale = 10 ** decimals;
  const units = Math.floor(seconds * scale + 1e-8);
  const whole = Math.floor(units / scale);
  const minutes = Math.floor(whole / 60);
  const prefix = minutes >= 60
    ? Math.floor(minutes / 60) + ":" + String(minutes % 60).padStart(2, "0")
    : String(minutes);
  const time = prefix + ":" + String(whole % 60).padStart(2, "0");
  return decimals ? time + "." + String(units % scale).padStart(decimals, "0") : time;
}

// The track name doubles as an instrument menu: a transparent native <select>
// sits over the label, so the browser supplies the list, keyboard and screen reader support.
// Every track builds its own menu, so only that track's original instrument gets the star.
function makeInstrumentPicker(track, name, onChange) {
  const original = track.program;
  const picker = element("label", "instrument-picker");
  const label = element("span", "instrument-name", name);
  const chevron = element("span", "instrument-chevron");
  chevron.setAttribute("aria-hidden", "true");
  const select = element("select");
  select.setAttribute("aria-label", "Instrument for " + name);
  picker.title = "Change instrument";
  const note = element("span", "original-note", "Original: " + name);
  note.hidden = true;
  let originalOption;
  for (const [index, [family, names]] of families.entries()) {
    const group = element("optgroup");
    group.label = family;
    for (const [offset, instrument] of names.entries()) {
      const program = index * 8 + offset;
      const option = element("option", "", instrument + (program === original ? " · original" : ""));
      option.value = String(program);
      if (program === original) originalOption = option;
      group.append(option);
    }
    select.append(group);
  }
  select.value = String(original);
  select.addEventListener("change", () => {
    const program = Number(select.value);
    label.textContent = program === original ? name : programNames[program];
    const changed = program !== original;
    picker.classList.toggle("changed", changed);
    note.hidden = !changed;
    originalOption.classList.toggle("original-option", changed);
    originalOption.textContent = (changed ? "★ " : "") + programNames[original] + " · original";
    onChange(program);
  });
  picker.append(label, chevron, select);
  return {picker, note};
}

const intervals = [.001, .002, .005, .01, .02, .05, .1, .2, .5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600, 43200, 86400];

function makeRoll(track, duration) {
  const roll = element("div", "lane-roll");
  const labels = element("div", "roll-labels");
  const plot = element("div", "roll-plot");
  const canvas = element("canvas");
  plot.append(canvas);
  roll.append(labels, plot);

  const pitches = new Set();
  for (const note of track.notes) pitches.add(note.pitch);
  if (!pitches.size) return {roll, canvas, draw() {}};
  const used = [...pitches].sort((a, b) => a - b);
  let keys = used;
  if (!track.isDrum) {
    const low = Math.floor(used[0] / 12) * 12;
    const high = Math.min(127, Math.floor(used.at(-1) / 12) * 12 + 11);
    keys = Array.from({length: high - low + 1}, (_, i) => high - i);
  }
  const rowForPitch = new Map(keys.map((key, row) => [key, row]));
  const height = track.isDrum ? Math.max(32, keys.length * 20) : Math.max(68, Math.min(260, keys.length * 4));
  roll.style.height = height + "px";

  for (const [row, pitch] of keys.entries()) {
    if (!track.isDrum && pitch % 12 !== 0 && row !== 0) continue;
    const name = track.isDrum ? drumNames[pitch - 35] || "Key " + pitch : noteName(pitch);
    const label = element("span", "", name);
    label.title = name;
    label.style.top = "clamp(7px, " + (row + .5) / keys.length * 100 + "%, calc(100% - 7px))";
    labels.append(label);
  }
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "slider");
  canvas.setAttribute("aria-valuemin", "0");
  canvas.setAttribute("aria-valuemax", String(duration));
  canvas.setAttribute("aria-valuenow", "0");
  canvas.setAttribute("aria-label", track.isDrum
    ? "Seek in " + track.name + " hit pattern by percussion instrument"
    : "Seek in " + track.name + " piano roll, " + noteName(used[0]) + " to " + noteName(used.at(-1)));
  plot.title = "Click or use the arrow keys to seek";

  let compact;
  function draw(interval) {
    const width = plot.clientWidth;
    const height = plot.clientHeight;
    if (width < 1 || height < 1) return;
    const narrow = labels.clientWidth < 60;
    if (track.isDrum && narrow !== compact) {
      compact = narrow;
      for (const [i, pitch] of keys.entries()) {
        const label = labels.children[i];
        label.textContent = narrow ? compactDrums[pitch - 35] || label.title : label.title;
        label.setAttribute("aria-label", label.title);
      }
    }
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(canvas.width / width, canvas.height / height);
    const style = getComputedStyle(roll);
    const rowHeight = height / keys.length;
    ctx.fillStyle = style.getPropertyValue("--signal-grid");
    for (const [row, key] of keys.entries()) {
      if (track.isDrum) {
        ctx.fillRect(0, row * rowHeight, width, 1);
      } else if (blackKeys.has(key % 12)) {
        ctx.globalAlpha = .4;
        ctx.fillRect(0, row * rowHeight, width, rowHeight);
      }
    }
    ctx.globalAlpha = .8;
    for (let i = 1; i * interval < duration; i++) {
      ctx.fillRect(i * interval / duration * width, 0, 1, height);
    }
    ctx.fillStyle = style.getPropertyValue("--track-color");
    for (const note of track.notes) {
      const x = note.start / duration * width;
      const y = rowForPitch.get(note.pitch) * rowHeight;
      ctx.globalAlpha = .55 + .45 * note.velocity / 127;
      if (track.isDrum) {
        const size = Math.min(9, rowHeight - 3);
        ctx.fillRect(x, y + (rowHeight - size) / 2, Math.max(2, Math.min(5, width / 120)), size);
      } else {
        const noteWidth = (note.end - note.start) / duration * width;
        ctx.fillRect(x, y + .4, Math.max(1, noteWidth), Math.max(1, rowHeight - .8));
      }
    }
  }
  return {roll, canvas, draw};
}

export function mountPlayer(song, {onInstrumentChange} = {}) {
  const duration = song.duration;
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("No playable MIDI duration");
  const transport = new MidiTransport(song);
  const events = new AbortController();
  const options = {signal: events.signal};
  const list = byId("tracks");
  const play = byId("play-preview");
  const playText = play.querySelector("span");
  const playIcon = play.querySelector("use");
  const arrangement = byId("arrangement");
  const ticks = byId("ruler-ticks");
  const slider = byId("preview-seek");
  const position = byId("preview-position");
  const alert = byId("preview-error");
  const clock = byId("preview-duration");
  const idlePosition = position.textContent;
  const idleDuration = clock.textContent;
  const idleMax = slider.max;
  const idleTicks = Array.from(ticks.childNodes);
  const decimals = duration < 10 ? Math.min(3, Math.max(1, -Math.floor(Math.log10(duration)))) : 0;
  const endLabel = timeLabel(duration, decimals);
  const lanes = [];
  const painters = new Map();
  let frame = 0;
  let starting = false;
  let gridInterval;

  function updateRuler() {
    const width = ticks.clientWidth;
    const minGap = Math.max(52, endLabel.length * 7 + 18);
    const target = duration / Math.max(2, Math.floor(width / minGap));
    gridInterval = intervals.find(interval => interval >= target) || Math.ceil(target / 86400) * 86400;
    const stepPercent = 100 * gridInterval / duration;
    arrangement.style.setProperty("--grid-step", stepPercent + "%");
    const labels = document.createDocumentFragment();
    const precision = Math.max(0, -Math.floor(Math.log10(gridInterval)));
    for (let i = 0; i * gridInterval <= duration; i++) {
      const tick = element("span", "ruler-tick", timeLabel(i * gridInterval, precision));
      const percent = i * stepPercent;
      if (i && width * (1 - percent / 100) < tick.textContent.length * 7 + 4) break;
      tick.style.left = percent + "%";
      labels.append(tick);
    }
    ticks.replaceChildren(labels);
  }

  function updateFrame() {
    cancelAnimationFrame(frame);
    const seconds = Math.max(0, Math.min(duration, transport.currentTime));
    slider.value = seconds;
    arrangement.style.setProperty("--cursor-position", (100 * seconds / duration) + "%");
    const label = timeLabel(seconds, decimals);
    if (position.textContent !== label) {
      position.textContent = label;
      slider.setAttribute("aria-valuetext", label + " of " + endLabel);
      for (const canvas of painters.keys()) {
        canvas.setAttribute("aria-valuenow", seconds.toFixed(3));
        canvas.setAttribute("aria-valuetext", label + " of " + endLabel);
      }
    }
    const action = transport.playing ? "Pause" : "Play";
    if (!starting && playText.textContent !== action) {
      playText.textContent = action;
      playIcon.setAttribute("href", "#" + action.toLowerCase() + "-icon");
      play.setAttribute("aria-label", action + " MIDI preview");
    }
    if (transport.playing) frame = requestAnimationFrame(updateFrame);
  }
  function seek(seconds) {
    transport.seek(Math.max(0, Math.min(duration, seconds)));
    updateFrame();
  }
  function seekWithKeys(event) {
    const step = Math.min(1, duration / 20) * (event.shiftKey ? 5 : 1);
    const now = transport.currentTime;
    const targets = {Home: 0, End: duration, ArrowLeft: now - step, ArrowRight: now + step,
      ArrowDown: now - step, ArrowUp: now + step};
    if (Object.hasOwn(targets, event.key)) {
      event.preventDefault();
      seek(targets[event.key]);
    }
  }
  function syncMix() {
    const soloed = lanes.some(lane => lane.solo);
    const audible = lanes.map(lane => !lane.mute && (!soloed || lane.solo));
    for (const [index, lane] of lanes.entries()) lane.row.dataset.audible = String(audible[index]);
    transport.setAudible(audible);
  }

  for (const [index, track] of song.tracks.entries()) {
    const row = element("li", "midi-track");
    const name = track.name || (track.isDrum ? "Drums" : "Track " + (index + 1));
    const info = element("div", "lane-info");
    const count = track.notes.length;
    const noun = track.isDrum ? "hit" : "note";
    const title = element("h3");
    info.append(title);
    if (track.isDrum) {
      title.textContent = name;
    } else {
      const {picker, note} = makeInstrumentPicker(track, name, program => {
        transport.setProgram(index, program);
        onInstrumentChange?.(index, program);
      });
      title.append(picker);
      info.append(note);
    }
    info.append(element("span", "note-count", count.toLocaleString() + " " + noun + (count === 1 ? "" : "s")));
    const head = element("div", "lane-head");
    const actions = element("div", "lane-actions");
    const lane = {row, mute:false, solo:false};
    lanes.push(lane);
    for (const text of ["Mute", "Solo"]) {
      const prop = text.toLowerCase();
      const button = element("button", "", text);
      button.type = "button";
      button.setAttribute("aria-label", text + " " + name);
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", () => {
        lane[prop] = !lane[prop];
        button.setAttribute("aria-pressed", String(lane[prop]));
        syncMix();
      }, options);
      actions.append(button);
    }
    head.append(info, actions);
    const {roll, canvas, draw} = makeRoll(track, duration);
    canvas.addEventListener("click", event => {
      const bounds = canvas.getBoundingClientRect();
      if (bounds.width > 0) seek((event.clientX - bounds.left) / bounds.width * duration);
    }, options);
    canvas.addEventListener("keydown", seekWithKeys, options);
    painters.set(canvas, draw);
    row.append(head, roll);
  }

  list.replaceChildren(...lanes.map(lane => lane.row));
  updateRuler();
  const resize = new ResizeObserver(entries => {
    if (entries.some(entry => entry.target === ticks)) {
      updateRuler();
      for (const draw of painters.values()) draw(gridInterval);
    } else {
      for (const {target} of entries) painters.get(target)?.(gridInterval);
    }
  });
  resize.observe(ticks);
  for (const [canvas, draw] of painters) {
    draw(gridInterval);
    resize.observe(canvas);
  }
  const theme = new MutationObserver(() => {
    for (const draw of painters.values()) draw(gridInterval);
  });
  theme.observe(document.documentElement, {attributes: true, attributeFilter: ["data-theme"]});

  slider.max = duration;
  slider.setAttribute("aria-valuetext", timeLabel(0, decimals) + " of " + endLabel);
  clock.textContent = endLabel;
  play.disabled = slider.disabled = false;
  play.addEventListener("click", async () => {
    if (starting) return;
    if (transport.playing) {
      transport.pause();
      updateFrame();
      return;
    }
    starting = true;
    play.setAttribute("aria-busy", "true");
    play.setAttribute("aria-label", "Loading MIDI preview");
    playText.textContent = "Loading…";
    alert.hidden = true;
    try {
      if (transport.currentTime >= duration) transport.seek(0);
      await transport.play();
    } catch {
      if (!events.signal.aborted) {
        alert.textContent = "Audio playback couldn’t start. Try Play again or download the MIDI.";
        alert.hidden = false;
      }
    } finally {
      if (!events.signal.aborted) {
        starting = false;
        play.removeAttribute("aria-busy");
        updateFrame();
      }
    }
  }, options);
  transport.onstatechange = updateFrame;
  slider.addEventListener("input", () => seek(slider.valueAsNumber), options);
  slider.addEventListener("keydown", seekWithKeys, options);
  updateFrame();

  return () => {
    events.abort();
    cancelAnimationFrame(frame);
    resize.disconnect();
    theme.disconnect();
    transport.dispose();
    play.disabled = slider.disabled = true;
    playText.textContent = "Play";
    playIcon.setAttribute("href", "#play-icon");
    play.setAttribute("aria-label", "Play MIDI preview");
    play.removeAttribute("aria-busy");
    position.textContent = idlePosition;
    clock.textContent = idleDuration;
    slider.max = idleMax;
    slider.value = 0;
    slider.removeAttribute("aria-valuetext");
    ticks.replaceChildren(...idleTicks);
    arrangement.style.removeProperty("--cursor-position");
    arrangement.style.removeProperty("--grid-step");
  };
}
