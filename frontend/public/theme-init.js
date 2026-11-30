// Sets the theme before first paint so a saved light/dark choice never flashes.
// A separate file because the CSP allows only same-origin scripts.
// Keep the key in sync with THEME_KEY in src/components/theme.ts.
(function () {
  var theme = null;
  try {
    var saved = localStorage.getItem("tailor.theme");
    if (saved === "light" || saved === "dark") theme = saved;
  } catch (e) {}
  if (!theme) theme = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", theme);
})();
