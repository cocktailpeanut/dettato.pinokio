import * as soundfonts from "./soundfonts.js";

// The Export menu: the MIDI file (the #download link app.js keeps up to date) plus
// audio renders of that same file with the current soundfont.
const byId = id => document.getElementById(id);
const button = byId("export-button");
const label = button.querySelector("span");
const menu = byId("export-list");
const download = byId("download");
const cancelItem = byId("export-cancel");
const renderItems = [...menu.querySelectorAll("[data-format]")];
const alertBox = byId("preview-error");
const SAMPLE_RATE = 44100;
let job = null;

function items() {
  return [...menu.querySelectorAll("[role=menuitem]")].filter(item => !item.hidden);
}

function syncState() {
  const ready = download.hasAttribute("href");
  button.disabled = !ready;
  if (!ready) {
    close();
    job?.cancel();
  }
  for (const item of renderItems) item.setAttribute("aria-disabled", String(!ready || Boolean(job)));
  cancelItem.hidden = !job;
}

function open(focusLast = false) {
  if (button.disabled) return;
  menu.hidden = false;
  button.setAttribute("aria-expanded", "true");
  const list = items();
  (focusLast ? list.at(-1) : list[0])?.focus();
}

function close(returnFocus = false) {
  if (menu.hidden) return;
  menu.hidden = true;
  button.setAttribute("aria-expanded", "false");
  if (returnFocus) button.focus();
}

function showError(message) {
  alertBox.textContent = message;
  alertBox.hidden = false;
}

function save(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function setLabel(text) {
  label.textContent = text;
  button.toggleAttribute("aria-busy", text !== "Export");
}

async function render(format) {
  if (job || !download.href) return;
  const controller = new AbortController();
  let worker = null;
  job = {
    cancel() {
      controller.abort();
      worker?.terminate();
    },
  };
  syncState();
  alertBox.hidden = true;
  setLabel("Rendering…");
  const stem = (download.download || "transcription.mid").replace(/\.midi?$/i, "");
  try {
    await soundfonts.ready;
    const font = soundfonts.current();
    const [midi, fontBytes] = await Promise.all([
      fetch(download.href, { signal: controller.signal }).then(response => response.arrayBuffer()),
      soundfonts.data(font.id),
    ]);
    controller.signal.throwIfAborted();
    worker = new Worker(new URL("./render-worker.js", import.meta.url), { type: "module" });
    const wav = await new Promise((resolve, reject) => {
      controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
      worker.onerror = event => reject(new Error(event.message || "The renderer stopped unexpectedly."));
      worker.onmessage = ({ data }) => {
        if (data.type === "progress") setLabel("Rendering " + Math.round(data.fraction * 100) + "%");
        else if (data.type === "done") resolve(data.wav);
        else reject(new Error(data.message));
      };
      worker.postMessage({ midi, font: fontBytes, sampleRate: SAMPLE_RATE }, [midi, fontBytes]);
    });
    worker.terminate();
    let blob = new Blob([wav], { type: "audio/wav" });
    if (format === "mp3") {
      setLabel("Encoding MP3…");
      const response = await fetch("/api/encode/mp3", {
        method: "POST", body: blob, headers: { "Content-Type": "audio/wav" }, signal: controller.signal,
      });
      if (!response.ok) {
        const reason = await response.json().catch(() => ({}));
        throw new Error(reason.error || "The MP3 couldn’t be encoded. Try rendering a WAV instead.");
      }
      blob = await response.blob();
    }
    save(blob, stem + "." + format);
  } catch (error) {
    if (!controller.signal.aborted) {
      showError(error instanceof TypeError && format === "mp3"
        ? "Couldn’t reach Dettato to encode the MP3. Check that it’s running, or render a WAV instead."
        : "Rendering failed: " + (error.message || "try again."));
    }
  } finally {
    worker?.terminate();
    job = null;
    setLabel("Export");
    syncState();
  }
}

button.addEventListener("click", () => menu.hidden ? open() : close());
button.addEventListener("keydown", event => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    open(event.key === "ArrowUp");
  }
});
menu.addEventListener("keydown", event => {
  const list = items();
  const at = list.indexOf(document.activeElement);
  const move = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[event.key];
  if (move !== undefined) {
    event.preventDefault();
    list[(move + list.length) % list.length].focus();
  } else if (event.key === "Escape") {
    event.preventDefault();
    close(true);
  } else if (event.key === "Tab") {
    close();
  } else if ((event.key === " " || event.key === "Enter") && document.activeElement === download) {
    event.preventDefault();
    download.click();
  }
});
menu.addEventListener("click", event => {
  const item = event.target.closest("[role=menuitem]");
  if (!item) return;
  if (item.getAttribute("aria-disabled") === "true") {
    event.preventDefault();
    return;
  }
  close(true);
  if (item === cancelItem) job?.cancel();
  else if (item.dataset.format) render(item.dataset.format);
});
document.addEventListener("pointerdown", event => {
  if (!menu.hidden && !menu.contains(event.target) && !button.contains(event.target)) close();
});
new MutationObserver(syncState).observe(download, { attributes: true, attributeFilter: ["href"] });
syncState();
