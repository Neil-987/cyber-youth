/** 自动存档：只存到哪个场景，回来时从该场景开头重读。 */
const KEY = "cyber-youth:save:v1";

export function loadSave() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data.sceneId !== "string") return null;
    return { sceneId: data.sceneId, lineIndex: 0, stats: data.stats ?? {} };
  } catch {
    return null;
  }
}

export function writeSave(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...state, lineIndex: 0 }));
  } catch {
    /* 隐私模式下写不了就算了 */
  }
}

export function clearSave() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
