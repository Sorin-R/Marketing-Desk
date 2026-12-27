// Runs before the first picture of the page, so that a dark app never flashes white. Everything else is in look.ts.
try {
  const { mode } = JSON.parse(localStorage.getItem("look") ?? "{}") ?? {};
  if (mode === "light" || mode === "dark") document.documentElement.style.colorScheme = mode;
} catch { /* the computer's own setting */ }
