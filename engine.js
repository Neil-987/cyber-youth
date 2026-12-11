/**
 * 《赛博时代的一位青年如是说》运行时状态机。
 * 这个文件不碰 DOM，Node 里也能直接 import（scripts/check.mjs 复用同一份校验）。
 */

/** @typedef {"black" | "cold" | "grey" | "warm"} Tone */
/** @typedef {{ label: string, goto: string, set?: Record<string, number> }} Option */
/** @typedef {{ prompt?: string, options: Option[] }} Choice */
/** @typedef {{ title: string, body?: string }} Ending */
/** @typedef {{ when?: Record<string, string>, goto: string }} BranchRule */
/** @typedef {{ title: string, body?: string }} Card */
/** @typedef {{ id: string, tone: Tone, time?: string, lines: string[], next?: string, choice?: Choice, branch?: BranchRule[], card?: Card, end?: Ending }} Scene */
/** @typedef {{ sceneId: string, lineIndex: number, stats: Record<string, number> }} SaveState */

const TONES = ["black", "cold", "grey", "warm", "shop", "night"];

/** 把 ">= 4" 这类条件解析成 { op, value }，写法不对就在构建期报错。 */
function parseCondition(expr, where) {
  const m = String(expr).trim().match(/^(>=|<=|==|!=|>|<)\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) throw new Error(`${where} 的条件写法不认识：${expr}（只支持 >= <= > < == != 加数字）`);
  return { op: m[1], value: Number(m[2]) };
}

function testCondition(actual, condition) {
  switch (condition.op) {
    case ">=": return actual >= condition.value;
    case "<=": return actual <= condition.value;
    case ">": return actual > condition.value;
    case "<": return actual < condition.value;
    case "==": return actual === condition.value;
    case "!=": return actual !== condition.value;
    default: return false;
  }
}

/**
 * 校验并规范化剧本。任何结构问题都在这里抛错——构建期和运行时用的是同一套规则。
 * @param {any} doc 已经解析成对象的 YAML
 */
export function parseStory(doc) {
  if (!doc || typeof doc !== "object") throw new Error("剧本为空或不是有效 YAML");

  const metaRaw = doc.meta ?? {};
  if (typeof metaRaw.start !== "string" || !metaRaw.start) {
    throw new Error("meta.start 缺失：必须指定起始场景 id");
  }
  const meta = {
    title: typeof metaRaw.title === "string" ? metaRaw.title : "",
    subtitle: typeof metaRaw.subtitle === "string" ? metaRaw.subtitle : undefined,
    footnote: typeof metaRaw.footnote === "string" ? metaRaw.footnote : undefined,
    start: metaRaw.start,
    version: metaRaw.version == null ? undefined : String(metaRaw.version)
  };

  const rawScenes = Array.isArray(doc.scenes) ? doc.scenes : [];
  if (rawScenes.length === 0) throw new Error("scenes 为空");

  /** @type {Scene[]} */
  const scenes = rawScenes.map((raw, index) => {
    const o = raw ?? {};
    const id = typeof o.id === "string" ? o.id : "";
    if (!id) throw new Error(`第 ${index + 1} 个场景缺少 id`);

    const tone = typeof o.tone === "string" ? o.tone : "black";
    if (!TONES.includes(tone)) throw new Error(`场景 ${id} 的 tone 只能是 ${TONES.join(" / ")}`);

    /** @type {Scene} */
    const scene = { id, tone, lines: Array.isArray(o.lines) ? o.lines.map(String) : [] };
    if (typeof o.time === "string" && o.time) scene.time = o.time;
    if (typeof o.next === "string" && o.next) scene.next = o.next;

    if (o.choice && typeof o.choice === "object") {
      const options = Array.isArray(o.choice.options) ? o.choice.options : [];
      if (options.length === 0) throw new Error(`场景 ${id} 的 choice 没有选项`);
      scene.choice = {
        prompt: typeof o.choice.prompt === "string" ? o.choice.prompt : undefined,
        options: options.map((rawOpt, i) => {
          const opt = rawOpt ?? {};
          if (typeof opt.label !== "string" || typeof opt.goto !== "string") {
            throw new Error(`场景 ${id} 第 ${i + 1} 个选项缺少 label 或 goto`);
          }
          /** @type {Option} */
          const out = { label: opt.label, goto: opt.goto };
          if (opt.set && typeof opt.set === "object") out.set = opt.set;
          return out;
        })
      };
    }

    if (o.end && typeof o.end === "object") {
      if (typeof o.end.title !== "string" || !o.end.title) {
        throw new Error(`场景 ${id} 的 end 缺少 title`);
      }
      scene.end = {
        title: o.end.title,
        body: typeof o.end.body === "string" ? o.end.body : undefined
      };
    }

    if (Array.isArray(o.branch) && o.branch.length) {
      scene.branch = o.branch.map((rawRule, i) => {
        const rule = rawRule ?? {};
        if (typeof rule.goto !== "string" || !rule.goto) {
          throw new Error(`场景 ${id} 第 ${i + 1} 条分支缺少 goto`);
        }
        const out = { goto: rule.goto };
        if (rule.when && typeof rule.when === "object") {
          const when = {};
          for (const [key, expr] of Object.entries(rule.when)) {
            parseCondition(expr, `场景 ${id} 第 ${i + 1} 条分支`);
            when[key] = String(expr);
          }
          out.when = when;
        }
        return out;
      });
      const last = scene.branch[scene.branch.length - 1];
      if (last.when) throw new Error(`场景 ${id} 的最后一条分支必须无条件（兜底），否则有情况走不出去`);
    }

    if (o.card && typeof o.card === "object") {
      if (typeof o.card.title !== "string" || !o.card.title) {
        throw new Error(`场景 ${id} 的 card 缺少 title`);
      }
      scene.card = {
        title: o.card.title,
        body: typeof o.card.body === "string" ? o.card.body : undefined
      };
    }

    if (!scene.next && !scene.choice && !scene.branch && !scene.card && !scene.end) {
      throw new Error(`场景 ${id} 是死路：没有 next / choice / branch / card / end`);
    }
    return scene;
  });

  const ids = new Set();
  for (const scene of scenes) {
    if (ids.has(scene.id)) throw new Error(`场景 id 重复：${scene.id}`);
    ids.add(scene.id);
  }

  for (const scene of scenes) {
    const targets = [];
    if (scene.next) targets.push(scene.next);
    if (scene.choice) targets.push(...scene.choice.options.map((o) => o.goto));
    if (scene.branch) targets.push(...scene.branch.map((rule) => rule.goto));
    for (const target of targets) {
      if (!ids.has(target)) throw new Error(`场景 ${scene.id} 跳转到不存在的场景「${target}」`);
    }
  }

  if (!ids.has(meta.start)) throw new Error(`meta.start 指向不存在的场景「${meta.start}」`);

  return { meta, scenes };
}

/** 从起点能走到的所有场景 id */
export function reachableIds(story) {
  const byId = new Map(story.scenes.map((s) => [s.id, s]));
  const seen = new Set();
  const stack = [story.meta.start];
  while (stack.length) {
    const id = stack.pop();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const scene = byId.get(id);
    if (!scene) continue;
    if (scene.next) stack.push(scene.next);
    if (scene.choice) for (const opt of scene.choice.options) stack.push(opt.goto);
    if (scene.branch) for (const rule of scene.branch) stack.push(rule.goto);
  }
  return seen;
}

/** 运行时状态机：只负责「读到第几句」「走到哪个场景」「两项隐藏状态」。 */
export class Game {
  /** @param {any} story @param {SaveState | null} [resume] */
  constructor(story, resume) {
    this.story = story;
    this.byId = new Map(story.scenes.map((/** @type {Scene} */ s) => [s.id, s]));
    const ok = resume && this.byId.has(resume.sceneId) ? resume : null;
    this.state = ok
      ? { sceneId: ok.sceneId, lineIndex: 0, stats: { ...ok.stats } }
      : { sceneId: story.meta.start, lineIndex: 0, stats: {} };
  }

  get scene() {
    const scene = this.byId.get(this.state.sceneId);
    if (!scene) throw new Error(`找不到场景 ${this.state.sceneId}`);
    return scene;
  }

  get linesDone() {
    return this.state.lineIndex >= this.scene.lines.length;
  }

  /** 取出下一句；没有了返回 null（此时由调用方决定跳转还是出选项）。 */
  nextLine() {
    const scene = this.scene;
    if (this.state.lineIndex >= scene.lines.length) return null;
    const line = scene.lines[this.state.lineIndex];
    this.state.lineIndex += 1;
    return line;
  }

  /** @param {string} id */
  enter(id) {
    if (!this.byId.has(id)) throw new Error(`找不到场景 ${id}`);
    this.state.sceneId = id;
    this.state.lineIndex = 0;
  }

  /** 按当前状态挑第一条符合的分支；分支表最后一条是无条件兜底。 */
  resolveBranch() {
    const rules = this.scene.branch;
    if (!rules) return null;
    for (const rule of rules) {
      if (!rule.when) return rule.goto;
      let ok = true;
      for (const [key, expr] of Object.entries(rule.when)) {
        if (!testCondition(this.state.stats[key] ?? 0, parseCondition(expr, "运行时"))) {
          ok = false;
          break;
        }
      }
      if (ok) return rule.goto;
    }
    return null;
  }

  /** @param {number} index */
  choose(index) {
    const choice = this.scene.choice;
    if (!choice) throw new Error("当前场景没有选项");
    const opt = choice.options[index];
    if (!opt) throw new Error(`没有第 ${index + 1} 个选项`);
    if (opt.set) {
      for (const [key, value] of Object.entries(opt.set)) {
        this.state.stats[key] = (this.state.stats[key] ?? 0) + value;
      }
    }
    this.enter(opt.goto);
  }
}
