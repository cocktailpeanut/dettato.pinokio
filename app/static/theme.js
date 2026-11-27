(() => {
  const key = "dettato-theme";
  const system = matchMedia("(prefers-color-scheme: dark)");
  let saved;
  try {
    saved = document.cookie.split("; ").find(item => item.startsWith(key + "="))?.slice(key.length + 1)
      || localStorage.getItem(key);
  } catch { /* Storage can be disabled by the browser. */ }
  let preference = ["light", "dark"].includes(saved) ? saved : null;

  function apply() {
    const theme = preference || (system.matches ? "dark" : "light");
    document.documentElement.dataset.theme = theme;
    for (const option of ["light", "dark"]) {
      document.getElementById(option)?.setAttribute("aria-pressed", String(option === theme));
    }
  }
  apply();
  system.addEventListener("change", apply);
  document.addEventListener("DOMContentLoaded", () => {
    apply();
    for (const option of ["light", "dark"]) {
      document.getElementById(option).addEventListener("click", () => {
        preference = option;
        try {
          document.cookie = key + "=" + option + "; Max-Age=31536000; Path=/; SameSite=Strict";
          localStorage.setItem(key, option);
        } catch { /* The current tab still honors the selected theme. */ }
        apply();
      });
    }
  });
})();
