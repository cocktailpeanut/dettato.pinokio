// The soundfonts the preview can play with: the built-in General MIDI font,
// plus any SF2, SF3 or DLS bank the user imports. Imported banks are kept in
// IndexedDB and the selection in localStorage, so both survive a reload.

export const BUILT_IN = "built-in";
export const EXTENSIONS = [".sf2", ".sf3", ".dls"];
const SELECTED_KEY = "dettato-soundfont";
const DB_NAME = "dettato";
const STORE = "soundfonts";

let fonts = [{id: BUILT_IN, name: "TimGM6mb", builtIn: true}];
let selected = BUILT_IN;
let builtInData = null;
const appliers = new Set();
export const events = new EventTarget();

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let database = null;
function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) return reject(new Error("This browser cannot store soundfonts."));
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, {keyPath: "id"});
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  }).catch(error => {
    database = null;
    throw error;
  });
  return database;
}

async function store(mode, action) {
  const db = await openDatabase();
  const transaction = db.transaction(STORE, mode);
  const result = await request(action(transaction.objectStore(STORE)));
  await new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
  return result;
}

function changed() {
  events.dispatchEvent(new Event("change"));
}

// Session-only fonts (when storage is unavailable or full) keep their data here.
const unsaved = new Map();

export const ready = (async () => {
  try {
    const saved = await store("readonly", objects => objects.getAll());
    fonts = [fonts[0], ...saved.map(({id, name, fileName, size}) => ({id, name, fileName, size}))];
  } catch { /* Without IndexedDB only the built-in font is listed. */ }
  try {
    const choice = localStorage.getItem(SELECTED_KEY);
    if (fonts.some(font => font.id === choice)) selected = choice;
  } catch { /* Storage can be disabled by the browser. */ }
  changed();
})();

export function list() {
  return fonts.slice();
}

export function current() {
  return fonts.find(font => font.id === selected);
}

// A fresh copy of the selected bank's bytes; the player hands it to the audio thread.
export async function data(id = selected) {
  if (id === BUILT_IN) {
    builtInData ??= fetch("/api/soundfont").then(response => {
      if (!response.ok) throw new Error("The instrument soundfont could not be loaded.");
      return response.arrayBuffer();
    }).catch(error => {
      builtInData = null;
      throw error;
    });
    return (await builtInData).slice(0);
  }
  if (unsaved.has(id)) return unsaved.get(id).slice(0);
  const record = await store("readonly", objects => objects.get(id));
  if (!record) throw new Error("This soundfont is no longer stored. Import it again.");
  return record.data;
}

// Players register here so a new selection is applied before it counts as chosen.
export function onSelect(apply, signal) {
  appliers.add(apply);
  signal?.addEventListener("abort", () => appliers.delete(apply), {once: true});
}

export async function select(id) {
  if (id === selected || !fonts.some(font => font.id === id)) return;
  const previous = selected;
  selected = id;
  changed();
  try {
    await Promise.all([...appliers].map(apply => apply()));
  } catch (error) {
    selected = previous;
    changed();
    await Promise.allSettled([...appliers].map(apply => apply()));
    throw error;
  }
  try {
    localStorage.setItem(SELECTED_KEY, id);
  } catch { /* The choice still applies to this tab. */ }
}

// Reads the bank's header and preset list (not its samples) to reject other files early.
async function describe(buffer, fileName) {
  const {SoundBankLoader, SpessaLog} = await import("./vendor/midi-synth/spessasynth-core-4.4.12.js");
  SpessaLog.setLogLevel(false, false, false);
  let bank;
  try {
    bank = SoundBankLoader.fromArrayBuffer(buffer, {sampleData: false});
  } catch {
    throw new Error(fileName + " isn’t a SoundFont (SF2, SF3) or DLS bank.");
  }
  if (!bank.presets.length) throw new Error(fileName + " has no instruments in it.");
  return (bank.soundBankInfo?.name || "").trim() || fileName.replace(/\.[^.]+$/, "");
}

/** Validates, stores and selects a soundfont file. Returns a note when it can't be kept after a reload. */
export async function importFile(file) {
  if (!EXTENSIONS.some(extension => file.name.toLowerCase().endsWith(extension))) {
    throw new Error("Choose a soundfont file: " + EXTENSIONS.join(", ") + ".");
  }
  const buffer = await file.arrayBuffer();
  const name = await describe(buffer, file.name);
  const id = (crypto.randomUUID?.() || String(Date.now()) + Math.random()).toString();
  const font = {id, name, fileName: file.name, size: file.size};
  let note = "";
  try {
    await store("readwrite", objects => objects.put({...font, data: buffer}));
  } catch {
    unsaved.set(id, buffer);
    note = "There isn’t room to keep " + file.name + " in the browser, so it lasts until you reload.";
  }
  fonts.push(font);
  changed();
  try {
    await select(id);
  } catch (error) {
    await remove(id);
    throw error;
  }
  return note;
}

export async function remove(id) {
  if (id === BUILT_IN) return;
  if (selected === id) await select(BUILT_IN);
  fonts = fonts.filter(font => font.id !== id);
  unsaved.delete(id);
  changed();
  try {
    await store("readwrite", objects => objects.delete(id));
  } catch { /* Nothing was stored for a session-only font. */ }
}
