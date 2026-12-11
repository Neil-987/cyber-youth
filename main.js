import { Game, parseStory } from "./engine.js";
import { clearSave, loadSave, writeSave } from "./save.js";
import { applySettings, loadSettings, persistSettings } from "./settings.js";

const app = document.getElementById("app");

/** @type {any} */
let story;
try {
  const response = await fetch("./story.json", { cache: "no-store" });
  if (!response.ok) throw new Error(`读取剧本失败：HTTP ${response.status}`);
  story = parseStory(await response.json());
} catch (error) {
  const pre = document.createElement("pre");
  pre.className = "fatal";
  pre.textContent =
    "剧本读不出来，页面停在这里是为了先修剧本\n\n" +
    (error && error.message ? error.message : String(error)) +
    "\n\n（如果是第一次打开：先跑 pnpm dev，不要直接双击 index.html）";
  app.appendChild(pre);
  throw error;
}

let settings = loadSettings();
applySettings(settings);

let mode = "title";
/** @type {Game | null} */
let game = null;
/** @type {{ el: HTMLElement, text: string, index: number, done?: () => void } | null} */
let typing = null;
let typingTimer = 0;
let pendingTimer = 0;
let choiceOpen = false;
let shifting = false;
let showHint = true;

// 预览参数（只给自己看效果用）：?from=phone&instant=1 直达某场景并一次铺开台词
const params = new URLSearchParams(location.search);
const debugFrom = params.get("at") ?? params.get("from");
const instant = params.get("at") !== null || params.get("instant") === "1";

app.innerHTML = `
  <div class="stage" id="stage">
    <div class="passage" id="passage"></div>
  </div>
  <div class="hud"><span class="clock" id="clock"></span></div>
  <button class="aa" id="aa" type="button" aria-label="阅读设置">Aa</button>
  <p class="hint" id="hint">轻触继续</p>
  <div class="sheet" id="sheet" hidden></div>
`;

const stage = document.getElementById("stage");
const passage = document.getElementById("passage");
const clockEl = document.getElementById("clock");
const hintEl = document.getElementById("hint");
const aaBtn = document.getElementById("aa");
const sheet = document.getElementById("sheet");

/* ---------------- 工具 ---------------- */

function clearTimers() {
  window.clearTimeout(typingTimer);
  window.clearTimeout(pendingTimer);
  typing = null;
  choiceOpen = false;
  shifting = false;
}

function scrollDown(smooth = true) {
  stage.scrollTo({ top: stage.scrollHeight, behavior: smooth ? "smooth" : "auto" });
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/* ---------------- 标题页 ---------------- */

function showTitle() {
  clearTimers();
  mode = "title";
  game = null;
  app.dataset.tone = "black";
  clockEl.textContent = "";
  hintEl.hidden = true;
  passage.classList.remove("fading");
  passage.innerHTML = "";
  stage.scrollTop = 0;

  const save = loadSave();
  const box = el("div", "title-screen");
  box.appendChild(el("h1", "t-main", story.meta.title));

  if (story.meta.subtitle) box.appendChild(el("p", "t-sub", story.meta.subtitle));
  if (story.meta.footnote) box.appendChild(el("p", "t-foot", story.meta.footnote));

  const actions = el("div", "t-actions");

  const start = el("button", "t-btn t-start", save ? "重新开始" : "开始");
  start.type = "button";
  start.addEventListener("click", (event) => {
    event.stopPropagation();
    startNew();
  });
  actions.appendChild(start);

  if (save) {
    const resume = el("button", "t-btn t-resume", "接着上次");
    resume.type = "button";
    resume.addEventListener("click", (event) => {
      event.stopPropagation();
      resumeGame();
    });
    actions.appendChild(resume);
  }

  box.appendChild(actions);
  box.appendChild(el("p", "t-hint", "手机竖屏 · 点击任意处继续"));
  passage.appendChild(box);
}

function startNew() {
  clearSave();
  game = new Game(story);
  enterCurrent();
}

function resumeGame() {
  const save = loadSave();
  if (!save) {
    startNew();
    return;
  }
  game = new Game(story, save);
  enterCurrent();
}

/* ---------------- 场景 ---------------- */

function enterCurrent() {
  if (!game) return;
  clearTimers();
  const scene = game.scene;
  mode = "play";
  app.dataset.tone = scene.tone;
  clockEl.textContent = scene.time ?? "";
  writeSave(game.state);

  if (scene.end && scene.lines.length === 0) {
    hintEl.hidden = true;
    passage.classList.add("fading");
    pendingTimer = window.setTimeout(() => {
      passage.innerHTML = "";
      passage.classList.remove("fading");
      showEnd();
    }, 1500);
    return;
  }

  passage.style.opacity = "";
  passage.style.transition = "";
  passage.innerHTML = "";
  stage.scrollTop = 0;
  hintEl.hidden = !showHint;

  if (scene.card && scene.lines.length === 0) {
    mode = "play";
    passage.innerHTML = "";
    stage.scrollTop = 0;
    hintEl.hidden = false;
    const box = el("div", "interlude");
    box.appendChild(el("h2", "i-title", scene.card.title));
    if (scene.card.body) box.appendChild(el("p", "i-body", scene.card.body));
    passage.appendChild(box);
    if (instant) enterNext(scene);
    return;
  }

  if (instant) {
    burstLines();
    pendingTimer = window.setTimeout(afterLines, 60);
    return;
  }

  advanceOneLine();
}

function advanceOneLine() {
  const current = game;
  if (!current || mode !== "play") return;
  const line = current.nextLine();
  if (line === null) {
    afterLines();
    return;
  }
  const isLast = current.linesDone;
  renderLine(line, () => {
    if (!isLast) return;
    const scene = current.scene;
    if (scene.choice) {
      pendingTimer = window.setTimeout(() => {
        if (!choiceOpen && mode === "play") afterLines();
      }, 900);
    }
  });
}

/** 仅 ?instant=1 时用：把当前场景的台词一次铺开，方便看某一幕的样子。 */
function burstLines() {
  if (!game) return;
  let line;
  while ((line = game.nextLine()) !== null) {
    const p = el("p", "line");
    p.style.animation = "none";
    p.style.opacity = "1";
    p.textContent = line;
    passage.appendChild(p);
  }
  scrollDown(false);
}

function afterLines() {
  const current = game;
  if (!current || mode !== "play" || choiceOpen || shifting) return;
  const scene = current.scene;

  if (scene.choice) {
    openChoice();
    return;
  }
  if (scene.end) {
    showEnd();
    return;
  }
  if (scene.branch) {
    if (instant) return;
    const target = current.resolveBranch();
    if (!target) return;
    fallingTo(target);
    return;
  }

  if (scene.next) {
    if (instant) return;
    enterNext(scene);
  }
}

function enterNext(scene) {
  shifting = true;
  const nextId = scene.next;
  pendingTimer = window.setTimeout(() => {
    if (!game) return;
    game.enter(nextId);
    shifting = false;
    enterCurrent();
  }, 240);
}

function fallingTo(target) {
  shifting = true;
  pendingTimer = window.setTimeout(() => {
    if (!game) return;
    game.enter(target);
    shifting = false;
    enterCurrent();
  }, 240);
}

/* ---------------- 文本 ---------------- */

function renderLine(text, done) {
  const p = el("p", "line");
  passage.appendChild(p);

  if (!settings.typewriter) {
    p.textContent = text;
    window.requestAnimationFrame(() => scrollDown(true));
    if (done) done();
    return;
  }

  p.classList.add("typing");
  const current = { el: p, text, index: 0, done };
  typing = current;

  const tick = () => {
    if (typing !== current) return;
    current.index += 1;
    p.textContent = text.slice(0, current.index);
    if (current.index < text.length) {
      typingTimer = window.setTimeout(tick, 28);
    } else {
      typing = null;
      scrollDown(true);
      if (current.done) current.done();
    }
  };
  tick();
}

function finishTyping() {
  if (!typing) return false;
  const current = typing;
  typing = null;
  window.clearTimeout(typingTimer);
  current.el.textContent = current.text;
  scrollDown(true);
  if (current.done) current.done();
  return true;
}

/* ---------------- 选项 ---------------- */

function openChoice() {
  const current = game;
  if (!current || choiceOpen) return;
  const choice = current.scene.choice;
  if (!choice) return;
  choiceOpen = true;
  hintEl.hidden = true;

  if (choice.prompt) passage.appendChild(el("p", "prompt", choice.prompt));

  const box = el("div", "choice");
  choice.options.forEach((option, index) => {
    const button = el("button", "opt", option.label);
    button.type = "button";
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      pick(index);
    });
    box.appendChild(button);
  });
  passage.appendChild(box);
  scrollDown(true);
}

function pick(index) {
  if (!game || !choiceOpen) return;
  clearTimers();
  game.choose(index);
  writeSave(game.state);
  enterCurrent();
}

/* ---------------- 结束 ---------------- */

function showEnd() {
  const current = game;
  if (!current) return;
  clearTimers();
  mode = "end";
  clearSave();
  clockEl.textContent = "";
  const card = current.scene.end;
  if (!card) return;

  hintEl.hidden = true;
  passage.innerHTML = "";
  passage.style.opacity = "";
  stage.scrollTop = 0;

  const box = el("div", "endcard");
  box.appendChild(el("h2", "e-title", card.title));
  if (card.body) box.appendChild(el("p", "e-body", card.body));

  const actions = el("div", "t-actions");
  const again = el("button", "t-btn", "再读一遍");
  again.type = "button";
  again.addEventListener("click", (event) => {
    event.stopPropagation();
    startNew();
  });
  const back = el("button", "t-btn", "回到开头");
  back.type = "button";
  back.addEventListener("click", (event) => {
    event.stopPropagation();
    showTitle();
  });
  actions.appendChild(again);
  actions.appendChild(back);
  box.appendChild(actions);

  passage.appendChild(box);
  scrollDown(false);
}

/* ---------------- 输入 ---------------- */

function onAdvance() {
  if (!sheet.hidden) return;
  if (!hintEl.hidden) {
    hintEl.hidden = true;
    showHint = false;
  }
  if (mode === "title") {
    startNew();
    return;
  }
  if (mode !== "play") return;
  if (choiceOpen || shifting) return;
  if (finishTyping()) return;
  advanceOneLine();
}

stage.addEventListener("click", onAdvance);
stage.addEventListener("scroll", () => {
  clockEl.classList.toggle("scrolled", stage.scrollTop > 12);
});
app.addEventListener("click", (event) => {
  if (event.target === app) onAdvance();
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    if (!sheet.hidden) closeSheet();
    return;
  }
  if (!sheet.hidden) return;
  if (event.key === " " || event.key === "Enter" || event.key === "ArrowRight") {
    event.preventDefault();
    onAdvance();
    return;
  }
  if (choiceOpen && event.key >= "1" && event.key <= "9") {
    const index = Number(event.key) - 1;
    if (game && index < (game.scene.choice?.options.length ?? 0)) pick(index);
  }
});

/* ---------------- 设置 ---------------- */

function buildSheet() {
  sheet.innerHTML = "";

  const head = el("div", "s-head");
  head.appendChild(el("span", "s-title", "阅读设置"));
  const close = el("button", "s-close", "关闭");
  close.type = "button";
  close.addEventListener("click", (event) => {
    event.stopPropagation();
    closeSheet();
  });
  head.appendChild(close);
  sheet.appendChild(head);

  const sizeRow = el("div", "s-row");
  sizeRow.appendChild(el("span", "s-label", "字号"));
  const group = el("div", "s-group");
  for (const [key, label] of [["sm", "小"], ["md", "中"], ["lg", "大"]]) {
    const chip = el("button", "s-chip", label);
    chip.type = "button";
    if (settings.size === key) chip.classList.add("on");
    chip.addEventListener("click", (event) => {
      event.stopPropagation();
      settings = { ...settings, size: key };
      applySettings(settings);
      persistSettings(settings);
      buildSheet();
    });
    group.appendChild(chip);
  }
  sizeRow.appendChild(group);
  sheet.appendChild(sizeRow);

  const typeRow = el("div", "s-row");
  typeRow.appendChild(el("span", "s-label", "逐字显示"));
  const toggle = el("button", "s-chip", settings.typewriter ? "开" : "关");
  toggle.type = "button";
  if (settings.typewriter) toggle.classList.add("on");
  toggle.addEventListener("click", (event) => {
    event.stopPropagation();
    settings = { ...settings, typewriter: !settings.typewriter };
    persistSettings(settings);
    buildSheet();
  });
  typeRow.appendChild(toggle);
  sheet.appendChild(typeRow);
}

function openSheet() {
  buildSheet();
  sheet.hidden = false;
}

function closeSheet() {
  sheet.hidden = true;
}

aaBtn.addEventListener("click", (event) => {
  event.stopPropagation();
  if (sheet.hidden) openSheet();
  else closeSheet();
});
sheet.addEventListener("click", (event) => event.stopPropagation());

/* ---------------- 启动 ---------------- */

if (debugFrom && story.scenes.some((scene) => scene.id === debugFrom)) {
  game = new Game(story);
  game.enter(debugFrom);
  enterCurrent();
} else {
  showTitle();
}
