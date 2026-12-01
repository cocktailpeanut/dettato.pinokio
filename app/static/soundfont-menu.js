import * as soundfonts from "./soundfonts.js";

const byId = id => document.getElementById(id);
const button = byId("soundfont-button");
const panel = byId("soundfont-panel");
const list = byId("soundfont-list");
const status = byId("soundfont-status");
const fileInput = byId("soundfont-file");
const importButton = byId("soundfont-import");
const sizeFormat = new Intl.NumberFormat(undefined, {maximumFractionDigits: 1});
let busy = false;

function megabytes(bytes) {
  return sizeFormat.format(bytes / 1048576) + " MB";
}

function say(message, isError = false) {
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function render() {
  const active = soundfonts.current()?.id;
  const rows = soundfonts.list().map(font => {
    const row = document.createElement("div");
    row.className = "soundfont-option";
    const label = document.createElement("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "soundfont";
    radio.value = font.id;
    radio.checked = font.id === active;
    radio.disabled = busy;
    radio.addEventListener("change", () => choose(font));
    const name = document.createElement("span");
    name.className = "soundfont-name";
    name.textContent = font.name;
    const detail = document.createElement("span");
    detail.className = "soundfont-detail";
    detail.textContent = font.builtIn ? "Built-in General MIDI" : font.fileName + " · " + megabytes(font.size);
    label.title = font.builtIn ? font.name : font.fileName;
    label.append(radio, name, detail);
    row.append(label);
    if (!font.builtIn) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "soundfont-remove";
      remove.disabled = busy;
      remove.setAttribute("aria-label", "Remove " + font.name);
      remove.title = "Remove";
      remove.innerHTML = '<svg aria-hidden="true"><use href="#remove-icon"/></svg>';
      remove.addEventListener("click", () => run("Removing " + font.name + "…", () => soundfonts.remove(font.id),
        () => "Removed " + font.name + "."));
      row.append(remove);
    }
    return row;
  });
  list.replaceChildren(...rows);
  button.title = "Import soundfont · now playing with " + (soundfonts.current()?.name || "TimGM6mb");
}

// Runs one soundfont action at a time and reports how it went in the panel.
async function run(pending, action, done) {
  if (busy) return;
  busy = true;
  importButton.disabled = true;
  render();
  say(pending);
  try {
    const result = await action();
    say(done(result));
  } catch (error) {
    say(error.message || "That didn’t work. Try again.", true);
  } finally {
    busy = false;
    importButton.disabled = false;
    render();
  }
}

function choose(font) {
  run("Loading " + font.name + "…", () => soundfonts.select(font.id), () => "Playing with " + font.name + ".");
}

function open() {
  panel.hidden = false;
  button.setAttribute("aria-expanded", "true");
  (list.querySelector("input:checked") || importButton).focus();
}

function close(returnFocus = false) {
  if (panel.hidden) return;
  panel.hidden = true;
  button.setAttribute("aria-expanded", "false");
  if (returnFocus) button.focus();
}

button.addEventListener("click", () => panel.hidden ? open() : close());
importButton.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  const [file] = fileInput.files;
  fileInput.value = "";
  if (!file) return;
  run("Reading " + file.name + "…", () => soundfonts.importFile(file),
    note => note || "Imported " + soundfonts.current().name + ". It’s kept for next time.");
});
panel.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    event.stopPropagation();
    close(true);
  }
});
document.addEventListener("pointerdown", event => {
  if (!panel.hidden && !panel.contains(event.target) && !button.contains(event.target)) close();
});
document.addEventListener("focusin", event => {
  if (!panel.hidden && !panel.contains(event.target) && event.target !== button) close();
});

soundfonts.events.addEventListener("change", render);
render();
