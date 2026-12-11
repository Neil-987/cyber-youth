const KEY = "cyber-youth:settings:v1";
const DEFAULT = { size: "md", typewriter: false };

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT };
    const data = JSON.parse(raw);
    return {
      size: data.size === "sm" || data.size === "lg" ? data.size : "md",
      typewriter: data.typewriter === true
    };
  } catch {
    return { ...DEFAULT };
  }
}

export function persistSettings(settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
}

export function applySettings(settings) {
  document.documentElement.dataset.size = settings.size;
}
