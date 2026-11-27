module.exports = {
  version: "7.0",
  menu: async (kernel, info) => {
    for (const [script, label] of [["install.js", "Installing"], ["update.js", "Updating"], ["reset.js", "Resetting"]]) {
      if (info.running(script)) {
        return [{ default: true, icon: "fa-solid fa-terminal", text: label, href: script }]
      }
    }
    if (info.running("start.js")) {
      const local = info.local("start.js")
      const terminal = { icon: "fa-solid fa-terminal", text: "Terminal", href: "start.js" }
      if (local && local.url) {
        return [{ default: true, icon: "fa-solid fa-music", text: "Open Web UI", href: local.url }, terminal]
      }
      return [{ ...terminal, default: true }]
    }

    const install = { icon: "fa-solid fa-plug", text: "Install", href: "install.js" }
    const reset = { icon: "fa-solid fa-rotate-left", text: "Reset", href: "reset.js" }
    if (info.exists("app/env/.dettato-ready")) {
      return [
        { default: true, icon: "fa-solid fa-play", text: "Start", href: "start.js" },
        { icon: "fa-solid fa-rotate", text: "Update", href: "update.js" },
        install,
        reset
      ]
    }
    return info.exists("app/env") || info.exists("app/models")
      ? [{ ...install, default: true }, reset]
      : [{ ...install, default: true }]
  }
}
