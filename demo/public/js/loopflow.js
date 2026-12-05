// 从用户的一句话开始，逐层确认北极星、愿望、站点、本周任务和启动小步。
import { api } from "./api.js";
import { state, setData, go, aname, xpNote } from "./store.js";
import { esc, icon, toast } from "./ui.js";
import { agentMini } from "./ball.js";
import { catOf } from "./journey.js";
import { areaOf } from "./wheel.js";
import { openKick } from "./kick.js";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BACK = `<button class="tb-back" data-back><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>上一步</button>`;
const clone = (x) => JSON.parse(JSON.stringify(x));
const MINUTES = [10, 20, 30, 60, 90, 180];
const SLOTS = [["morning", "早上"], ["noon", "中午"], ["afternoon", "下午"], ["evening", "傍晚"], ["night", "睡前"]];
function weekMinutes(text = "") {
  const match = text.match(/(?:这周|本周)[^。！？\n]{0,18}?(?:只能|能腾出|能拿出|能留出|只有)[^。！？\n]{0,14}?[一二三四五六七八九十两\d]+\s*分钟/);
  const amount = match?.[0].match(/([一二三四五六七八九十两\d]+)\s*分钟/)?.[1];
  const minutes = amount === "十" ? 10 : Number(amount);
  return minutes >= 5 && minutes <= 600 ? minutes : 0;
}

const DIRECTIONS = ["身体健康", "事业发展", "学习进修", "家人朋友", "亲密关系", "财务储蓄", "兴趣创作", "情绪状态", "日常生活"];
const OPEN = {
  why: { q: "这次最想重新想想的是哪一块？", sub: "可以是一件想做的事，也可以是最近的节奏。",
    ph: "我想……", chips: ["方向变了", "这周顾不上这么多", "有了新的想做的事", "只是想重新看看"] },
};

// 每次发送只更新眼前的草稿；确认进入下一步由调用方处理。
export function planConversation(host, example, request, active, controls) {
  const form = document.createElement("form");
  form.className = "lf-revision";
  form.innerHTML = `<div class="lf-dialogue" role="log" aria-label="这一步的对话"></div>
    <label>跟${esc(aname())}说一句<textarea rows="2" maxlength="400" placeholder="${esc(example)}"></textarea></label>
    <div class="lf-revision-actions"><button type="button" class="btn btn-quiet btn-sm" data-undo hidden>恢复上一版</button>
    <button type="submit" class="btn btn-ghost btn-sm">发送</button></div><p class="lf-reply" role="status" hidden></p>`;
  host.append(form);
  const input = form.querySelector("textarea"), undo = form.querySelector("[data-undo]");
  const log = form.querySelector("[role=log]"), status = form.querySelector("[role=status]");
  const turns = [];
  let restore = null, undoTurn = null, busy = false;
  const say = (text) => { status.textContent = text; status.hidden = !text; };
  const remember = (action, text) => {
    restore = action; undoTurn = null; undo.hidden = !action; say(text);
  };
  undo.onclick = () => {
    if (!restore || busy || !active()) return;
    restore();
    if (undoTurn) {
      undoTurn.undone = true;
      log.insertAdjacentHTML("beforeend", "<p>已恢复上一版草稿。</p>");
    }
    remember(null, "已恢复上一版草稿。");
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const feedback = input.value.trim();
    if (busy || !active() || !feedback) return;
    busy = true;
    const locked = controls().filter((el) => el !== form && !el.contains(form) && !el.inert);
    locked.forEach((el) => { el.inert = true; });
    const submit = form.querySelector("[type=submit]");
    input.disabled = submit.disabled = undo.disabled = true;
    say(`${aname()}在看你的消息…`);
    try {
      const result = await request({ feedback, history: turns.filter((t) => !t.undone).slice(-8) });
      if (!active() || !form.isConnected) return;
      const change = result.apply();
      const reply = result.reply || (change ? "已更新，可以再看看。" : "你想改哪一处？");
      const turn = { user: feedback, assistant: reply };
      turns.push(turn);
      log.insertAdjacentHTML("beforeend", `<p><b>你</b>${esc(feedback)}</p><p><b>${esc(aname())}</b>${esc(reply)}</p>`);
      if (change) { remember(change, ""); undoTurn = turn; }
      else say("");
      input.value = "";
    } catch {
      if (active()) say("这次没改成，草稿和你的消息都还在，可以重新发送。");
    } finally {
      locked.forEach((el) => { el.inert = false; });
      input.disabled = submit.disabled = undo.disabled = busy = false;
      if (active() && form.isConnected) input.focus({ preventScroll: true });
    }
  };
  return { remember, form };
}

export function openLoopFlow({ mode = "new", opening = "" } = {}) {
  if (document.querySelector(".tune.lf:not(.out)")) return;
  const B = state.data?.loop || { wishes: [], north_star: {} };
  const replan = mode === "replan" && (B.wishes.length || B.north_star?.text);
  const review = mode === "review" && B.review;     // 每周回顾 → 排这一周
  const maxWishes = Math.max(4, replan ? B.wishes.length : 0);
  const STAR_STEPS = ["entry", "star"];
  const revisit = replan && B.north_star?.text;
  const ORDER = review ? ["rv_facts", "rv_stuck", "rv_state", "rv_plan"] : [
    ...(revisit ? ["why", "keep", ...STAR_STEPS] : ["directions", "year", "star"]), "wishes", "milestones", "time", "week", "end",
  ];
  const SEG = review ? { rv_facts: 0, rv_stuck: 1, rv_state: 1, rv_plan: 2 }
    : { directions: 0, year: 0, why: 0, keep: 0, entry: 0, star: 0, wishes: 1, milestones: 2, time: 3, week: 3, end: 4 };
  const SEGN = review ? ["上周发生了什么", "这周有什么变化", "这周怎么排"]
    : ["北极星", "愿望", "第一站", "本周任务", "启动小步"];


  const el = document.createElement("div");
  el.className = "tune lf";
  el.innerHTML = `
    <div class="tb-top">
      <button class="tb-x" aria-label="关闭">×</button>
      <div class="grow"><b>${review ? "每周回顾" : replan ? "重新规划" : "和" + aname() + "定一个成长计划"}</b><small></small></div>
      <div class="tb-dots"></div>
    </div>
    <div class="tb-thread"><div class="thread-in"><div class="msgs"></div></div></div>
    <div class="tb-dock"><div class="tb-dock-in"></div></div>`;
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add("in"));
  const $ = (s) => el.querySelector(s);
  const list = $(".msgs"), thread = $(".tb-thread"), dock = $(".tb-dock-in");

  // 这次聊到的全部：前端拿着，最后一次存
  let F = {
    answers: {}, star: {}, portrait: null, keepStar: false,
    wishOpts: null, msOpts: null, cardOpts: null,
    wishes: [], minutes_week: 0, cards: [], focus: "",
  };
  let frames = [], token = 0, gone = false, saving = false;

  const down = () => requestAnimationFrame(() => thread.scrollTo({ top: thread.scrollHeight, behavior: "smooth" }));
  const dots = (id) => {
    const d = SEG[id] ?? -1;
    $(".tb-dots").innerHTML = Array.from({ length: SEGN.length }, (_, i) => `<i class="${i < d ? "on" : ""} ${i === d ? "now" : ""}"></i>`).join("");
    $(".tb-top small").textContent = SEGN[d] || "先聊几句";
  };
  const me = (text) => { list.insertAdjacentHTML("beforeend", `<div class="msg user"><div class="bub">${esc(text)}</div></div>`); down(); };
  // 小光的一条：先冒三个点，等 job 回来再换成内容。中途上一步 / 关掉了返回 null
  async function xg(content, { job = null, min = 420, wide = true } = {}) {
    const t = token;
    list.insertAdjacentHTML("beforeend", `<div class="msg assistant ${wide ? "wide" : ""}">${agentMini()}<div class="col"><div class="bub"><span class="typing"><i></i><i></i><i></i></span></div></div></div>`);
    const row = list.lastElementChild;
    down();
    let out = null, err = null;
    try { [out] = await Promise.all([job ? job() : null, wait(min)]); } catch (e) { err = e; }
    if (gone || t !== token) return null;
    const html = typeof content === "function" ? content(out, err) : content;
    row.querySelector(".col").innerHTML = html.startsWith("<") ? html : `<div class="bub">${html}</div>`;
    down();
    return { row, out, err };
  }
  const canBack = () => frames.filter((x) => !x.skip).length > 1;
  const bar = (hint = "", right = "") => {
    dock.innerHTML = `${canBack() ? BACK : ""}${hint ? `<span class="tb-hint">${hint}</span>` : ""}<div class="lf-dock-actions">${right}</div>`;
    dock.querySelector("[data-back]")?.addEventListener("click", back);
  };
  // 底下的输入框：写一句 / 改一改。value 预先填上（挑了候选以后可以直接改）
  const ask = (ph, value = "", max = 60) => new Promise((res) => {
    const t = token;
    dock.innerHTML = `${canBack() ? BACK : ""}<div class="tb-composer"><input maxlength="${max}" placeholder="${esc(ph)}" aria-label="${esc(ph)}" value="${esc(value)}"><button class="tb-send" aria-label="好了">${icon("send")}</button></div>`;
    dock.querySelector("[data-back]")?.addEventListener("click", back);
    const inp = dock.querySelector("input");
    setTimeout(() => { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }, 50);
    const send = () => { const v = inp.value.trim(); if (v && t === token) { dock.innerHTML = ""; res(v); } };
    dock.querySelector(".tb-send").addEventListener("click", send);
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) send(); });
  });

  const close = () => {
    gone = true;
    document.removeEventListener("keydown", onKey);
    el.classList.remove("in");
    el.classList.add("out");
    setTimeout(() => el.remove(), 320);
  };
  const quit = () => {
    if (saving) return;
    if (Object.values(F.answers).some((v) => Array.isArray(v) ? v.length : Boolean(v)) && !confirm("这次聊的还没存，确定先关掉吗？")) return;
    close();
  };
  $(".tb-x").addEventListener("click", quit);
  const onKey = (e) => { if (e.key === "Escape") quit(); };
  document.addEventListener("keydown", onKey);
  list.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches(".lf-pick[role=button]")) {
      e.preventDefault();
      e.target.click();
    }
  });

  // ---------------------------------------------------------------- 一步一步 ----
  function show(k) {
    if (gone) return;
    const id = ORDER[k];
    const f = { k, id, snap: clone(F), row: null, at: list.children.length, skip: false };
    frames.push(f);
    // 重新规划时北极星不变：前三段跳过
    if ((F.keepStar && STAR_STEPS.includes(id)) || (F.quickReview && ["rv_stuck", "rv_state"].includes(id))) { f.skip = true; return show(k + 1); }
    dots(id);
    dock.innerHTML = "";
    const t = token;
    STEPS[id](() => {
      if (t !== token || gone || frames.at(-1) !== f) return;
      list.querySelectorAll(".lf-revision:not(.lf-past)").forEach((form) => { form.classList.add("lf-past"); form.inert = true; });
      show(k + 1);
    }, f);
  }
  // 回到第 k 步：它和后面的消息都撤掉，答案退回到进这一步之前，重新问
  function rewind(k) {
    token++;
    const f = frames[k];
    while (list.children.length > f.at) list.lastElementChild.remove();
    F = clone(f.snap);
    frames = frames.slice(0, k);
    show(f.k);
  }
  function back() {
    let k = frames.length - 2;
    while (k > 0 && frames[k].skip) k--;
    if (k >= 0) rewind(k);
  }

  // 失败了：再试一次 / 自己写
  const failed = (f, self) => {
    bar("", `<button class="btn btn-ghost btn-sm" data-retry>再试一次</button>${self ? `<button class="btn btn-main btn-sm" data-self>自己写</button>` : ""}`);
    dock.querySelector("[data-retry]").addEventListener("click", () => rewind(frames.indexOf(f)));
    dock.querySelector("[data-self]")?.addEventListener("click", self);
  };
  const gen = (stage, extra = {}) => () => api.loopflow("gen", { stage, ctx: { mode: replan ? "replan" : "new", answers: F.answers, minutes_week: F.minutes_week,
    north_star: F.star.text || "", portrait: F.star.text ? { headline: F.star.text, ...F.star } : null,
    ...(review ? { week: B.review.week, revision: B.review.revision } : {}), ...extra } });

  function revisionPanel(row, example, request) {
    const frame = frames.at(-1);
    const column = row.querySelector(".col");
    const chat = planConversation(column, example, request, () => !gone && !saving && frames.at(-1) === frame,
      () => [...column.children, ...dock.querySelectorAll("button:not([data-back]), input")]);
    // 后续手改属于新草稿，不能再用旧快照覆盖。
    const changed = () => chat.remember(null, "");
    const proposal = column.querySelector("[data-ch]");
    proposal?.addEventListener("input", changed);
    proposal?.addEventListener("click", changed, true);
    return chat;
  }

  function requestRevision(scope, draw, sync = () => {}) {
    return async (note) => {
      const draft = {
        star: F.star.text,
        wishes: F.wishes.map((w, i) => ({
          ref: `w${i + 1}`, title: w.title, picture: w.picture,
          milestones: w.milestones.map(({ title, evidence, weeks }) => ({ title, evidence, weeks })),
        })),
        minutes_week: F.minutes_week,
        cards: F.cards.map(({ i, ...card }) => card),
      };
      if (scope === "week") draft.unselected = F.cardOpts.filter((_, i) => !F.cards.some((c) => c.i === i));
      if (scope === "milestones") draft.unselected = F.wishes.map((w, i) => ({
        wish: w.title, options: F.msOpts[i].filter((m) => !w.milestones.some((x) => x.title === m.title || m.id && x.id === m.id)),
      }));
      const patch = await gen("revise", { scope, draft, ...note })();
      return {
        reply: patch.reply,
        apply() {
          const previous = clone(F);
          if (!applyRevision(patch, scope)) return null;
          sync(previous);
          draw();
          return () => { F = previous; draw(); };
        },
      };
    };
  }

  function applyRevision(patch, scope) {
    const changedStar = typeof patch.star === "string" && patch.star.trim();
    const changedWishes = Array.isArray(patch.wishes);
    const changedCards = Array.isArray(patch.cards);
    const changedTime = Number.isInteger(patch.minutes_week) && (patch.minutes_week === 0 || patch.minutes_week >= 5 && patch.minutes_week <= 600);
    if (!changedStar && !changedWishes && !changedCards && !changedTime) return false;

    const names = new Map();
    if (changedWishes && patch.wishes.length > maxWishes) throw new Error("too many wishes");
    const wishes = changedWishes ? patch.wishes.map((proposal) => {
      const title = String(proposal?.title || "").trim().slice(0, 30);
      if (!title) throw new Error("empty wish");
      const ref = /^w(\d+)$/.exec(proposal.ref || "");
      const old = (ref && F.wishes[Number(ref[1]) - 1]) || F.wishes.find((w) => w.title === title);
      if (scope === "milestones" && old?.title !== title) throw new Error("wish outside scope");
      if (old) names.set(old.title, title);
      const stations = Array.isArray(proposal.milestones) ? proposal.milestones.slice(0, 4).map((m, i) => {
        const station = String(m?.title || "").trim().slice(0, 30);
        if (!station) throw new Error("empty station");
        const existing = old?.milestones.find((item) => item.title === station);
        // A rewrite of the current station can retain its ID so existing linked cards stay connected.
        const id = existing?.id || (i === 0 && !proposal.milestones.some((item) => item?.title === old?.milestones[0]?.title)
          ? old?.milestones[0]?.id : "");
        return { ...existing, id, title: station, evidence: String(m.evidence ?? existing?.evidence ?? "").slice(0, 80),
          weeks: Number.isInteger(m.weeks) ? Math.max(0, Math.min(104, m.weeks)) : existing?.weeks || 0 };
      }) : old?.milestones || [];
      const picture = scope === "milestones" ? old?.picture : proposal.picture ?? old?.picture;
      return { ...old, title, source: title, picture: String(picture || "").slice(0, 80), milestones: stations };
    }) : F.wishes;
    if (!wishes.length || new Set(wishes.map((w) => w.title)).size !== wishes.length) throw new Error("invalid wish list");
    if (scope === "milestones" && wishes.length !== F.wishes.length) throw new Error("incomplete station list");
    if (scope !== "wishes" && wishes.some((w) => !w.milestones.length)) throw new Error("missing first station");

    const minutesWeek = changedTime ? patch.minutes_week : F.minutes_week;
    let cards = F.cards;
    if (changedCards) {
      cards = patch.cards.slice(0, 10).map((card, i) => {
        const wish = wishes.find((w) => w.title === card?.wish);
        const title = String(card?.title || "").trim().slice(0, 40);
        if (!wish || !title || !Number.isInteger(card.minutes) || !Number.isInteger(card.times)) throw new Error("invalid card");
        return { i, title, wish: wish.title, milestone: wish.milestones[0].title,
          minutes: Math.max(5, Math.min(120, card.minutes)), times: Math.max(1, Math.min(7, card.times)),
          weekly: card.weekly === true, starter: String(card.starter || "").trim().slice(0, 60) };
      });
    } else if (changedWishes && F.cards.length) {
      cards = F.cards.flatMap((card) => {
        const wish = wishes.find((w) => w.title === (names.get(card.wish) || card.wish));
        if (!wish) return [];
        if (wish.milestones[0]?.title !== card.milestone) throw new Error("revise related cards too");
        return [{ ...card, wish: wish.title }];
      });
    }
    if ((changedCards || changedTime) && cards.reduce((total, c) => total + c.minutes * c.times, 0) > minutesWeek) {
      throw new Error("above weekly budget");
    }

    if (changedStar) {
      F.star = { ...F.star, text: changedStar.slice(0, 40) };
      F.keepStar = false;
    }
    F.wishes = wishes;
    F.cards = cards;
    F.minutes_week = minutesWeek;
    return true;
  }

  const STEPS = {
    // 每周回顾：先展示事实，再选择补充或直接看按站点排的新一周。
    // 事实：上周每种卡做了几次、排在什么时候（系统给，不用 TA 自己整理）
    rv_facts: async (next, frame) => {
      const R = B.review;
      const kind = { weekly: "每周", multi: "这周几次", once: "一次" };
      const r = await xg(`<div class="bub">先看看上周（${R.week.slice(5).replace("-", "/")}–${R.end.slice(5).replace("-", "/")}）留下的记录。${R.done ? "" : "这周可以从一件小事接上。"}</div>
        <div class="lf-rv">
          <div class="lp-rv-stats"><div><b>${R.done}<small>/${R.total}</small></b><span>次做到了</span></div>
            <div><b>${R.minutes >= 60 ? (R.minutes / 60).toFixed(1).replace(".0", "") : R.minutes}<small>${R.minutes >= 60 ? "小时" : "分钟"}</small></b><span>花在这上面</span></div>
            <div><b>${R.days}<small>天</small></b><span>有行动</span></div></div>
          ${R.reached?.length ? `<div class="lf-more">到站 · ${R.reached.map((m) => esc(m.title)).join("、")}</div>` : ""}
          ${R.groups.map((g) => `<div class="lf-rv-g"><span><b>${esc(g.title)}</b><small>${kind[g.kind]}${g.when ? " · " + esc(g.when) : ""}</small></span>
            <i><em style="width:${Math.round((g.done / Math.max(1, g.total)) * 100)}%"></em></i><strong>${g.done}/${g.total}</strong></div>`).join("")}
          ${R.checkpoint ? `<label class="field lf-checkpoint"><span>练到「${esc(R.checkpoint.title)}」，你现在能做到哪儿了？</span>${R.checkpoint.evidence && R.checkpoint.evidence !== R.checkpoint.title ? `<small>你定下的到站标准是「${esc(R.checkpoint.evidence)}」</small>` : ""}<input data-progress maxlength="120" placeholder="可以说一句，也可以跳过"></label>` : ""}
        </div>`);
      if (!r) return;
      const observation = r.row.querySelector("[data-progress]");
      if (observation) {
        const prefix = `「${R.checkpoint.title}」`;
        observation.value = (F.answers.station_note || "").slice(prefix.length);
        observation.oninput = () => { F.answers.station_note = observation.value.trim() ? prefix + observation.value.trim() : ""; };
      }
      bar("", `<button class="btn btn-ghost btn-sm" data-tune>有变化，想说说</button><button class="btn btn-good tb-go">直接看这周方案</button>`);
      const proceed = (quick) => {
        frame.snap = clone(F);
        if (observation) observation.readOnly = true;
        F.quickReview = quick;
        next();
      };
      dock.querySelector("[data-tune]").onclick = () => proceed(false);
      dock.querySelector(".tb-go").onclick = () => proceed(true);
    },
    rv_stuck: async (next) => {
      const left = B.review.groups.filter((g) => g.kind !== "once");
      if (!left.length) return next();
      const labels = left.slice(0, 5).map((g) => {
        const owner = B.wishes.find((w) => w.id === g.wish_id)?.title || "独立任务";
        const name = left.some((x) => x !== g && x.title === g.title) ? `${g.title} · ${owner}` : g.title;
        return { label: name, group: g };
      });
      const v = await choose("上周有哪张卡，这周想换个做法？", "也可以先说说这周有什么变化。", [...labels.map((x) => x.label), "没有特定的卡"], "我想改……");
      if (v == null) return;
      if (v === "没有特定的卡") { F.answers.stuck = ""; return next(); }
      F.answers.stuck = v;
      const matches = labels.filter((x) => x.label === v);
      F.answers.stuck_ref = matches.length === 1 ? matches[0].group.ref : "";
      const why = await choose(`「${v}」哪里需要换一下？`, "", ["这周时间少", "做起来有点累", "这个时间不合适", "它暂时不重要", "先不说原因"], "我想换，因为……");
      if (why == null) return;
      F.answers.reason = why;
      const r = await xg(`<div class="bub">这件事，这周你想怎么办？<small class="bub-sub">怎么选都不算失败，记录都在。</small></div>
        <div class="rowcs" data-ch>${[["先放下", "pause", "这周从计划里拿掉，下周再说"], ["调整后继续", "turn", "缩小一点、少几次，或者换个做法"], ["照原样再试", "flag", "照原样排进这周"]]
          .map(([t, ic, d]) => `<button class="rowc" data-d="${t}">${icon(ic === "pause" ? "moon" : ic)}<span><b>${t}</b><small>${d}</small></span></button>`).join("")}</div>`);
      if (!r) return;
      bar("");
      r.row.querySelector("[data-ch]").addEventListener("click", (e) => {
        const b = e.target.closest("[data-d]");
        if (!b || r.row.querySelector(".dim")) return;
        b.classList.add("on");
        r.row.querySelector("[data-ch]").classList.add("dim");
        F.answers.decision = b.dataset.d;
        me(b.dataset.d);
        next();
      });
    },
    // 一句话可以同时说明上周管用的做法、这周可用时间和精力。
    rv_state: async (next) => {
      const note = await choose("还有什么想让这周的安排照顾到？", "可以告诉我上周什么管用，也可以说这周有哪些变化。",
        ["这周时间少一点", "这周想轻一点", "没有要补的"], "比如：周三要加班，周末有十分钟");
      if (note == null) return;
      if (note !== "没有要补的") F.answers.note = note;
      next();
    },

    // 根据上周、里程碑和这周的状态排这周：照旧的连时间一起照旧；调整、先放下、新加的写清原因。每条都能取消
    rv_plan: async (next, f) => {
      const G = Object.fromEntries(B.review.groups.map((g) => [g.ref, g]));
      const r = await xg((out, err) => {
        F.plan = err ? { focus: "", keep: B.review.groups.filter((g) => g.kind !== "once").map((g) => g.ref),
          change: [], pause: [], add: [], reply: "这次没排出新方案，先列出上周的重复任务。你可以继续改。" } : out;
        F.off = new Set();
        return '<div class="bub"></div><div class="lf-plan" data-ch></div>';
      }, { job: gen("nextweek"), min: 600 });
      if (!r) return;
      const box = r.row.querySelector("[data-ch]");
      const row = (key, title, sub, why, cls) => `<div class="rowc lf-pick lf-pl ${cls} ${F.off.has(key) ? "" : "on"}" data-key="${key}" role="button" tabindex="0">
        <i class="lf-tick">${icon("check")}</i><span><b>${title}</b>${sub ? `<small>${sub}</small>` : ""}${why ? `<small class="lf-why">${esc(why)}</small>` : ""}</span></div>`;
      const sec = (t, items) => (items.length ? `<div class="lf-more">${t}</div>${items.join("")}` : "");
      const draw = () => {
        const P = F.plan;
        r.row.querySelector(".bub").innerHTML = `${esc(P.reply || "这是目前可以排进这周的任务。")}${P.focus ? `<small class="bub-sub">这周的重点：${esc(P.focus)}</small>` : ""}`;
        box.innerHTML = sec("照旧", P.keep.map((k) => row("k:" + k, esc(G[k].title), G[k].when ? `照上周的时间：${esc(G[k].when)}` : `这周 ${G[k].total} 次，放进待安排`, "", "keep")))
          + sec("调整", P.change.map((x) => row("c:" + x.ref, `${esc(G[x.ref].title)} → ${esc(x.title)}`, `${x.minutes} 分钟 × ${x.times} 次`, x.why, "change")))
          + sec("这周先放下", P.pause.map((x) => row("p:" + x.ref, esc(G[x.ref].title), "", x.why, "pause")))
          + sec("新加", P.add.map((x, i) => row("a:" + i, esc(x.title), `${x.minutes} 分钟 × ${x.times} 次${x.weekly ? " · 每周" : ""}`, x.why, "add")));
        bar("按勾选的安排确认", `<button class="btn btn-good tb-go">保存并回到蜕变计划</button>`);
        dock.querySelector(".tb-go").addEventListener("click", () => save());
      };
      box.addEventListener("click", (e) => {
        const b = e.target.closest("[data-key]");
        if (saving || !b || box.classList.contains("dim")) return;
        F.off.has(b.dataset.key) ? F.off.delete(b.dataset.key) : F.off.add(b.dataset.key);
        draw();
      });
      revisionPanel(r.row, "比如：这周加班，夜跑减到一次，拉伸还是照旧。", async (note) => {
        const previous = F.plan, choices = F.off;
        const previousNote = F.answers.revision;
        const draft = selectedReview();
        const plan = await gen("nextweek", { draft, ...note })();
        return { reply: plan.reply, apply() {
          if (plan.answer_only) return null;
          F.plan = plan;
          F.answers.revision = [previousNote, note.feedback].filter(Boolean).join("；").slice(-400);
          F.off = new Set([...choices].filter((key) => !key.startsWith("a:")));
          for (const item of plan.pause) {
            if (!draft.pause.some((old) => old.ref === item.ref)) F.off.add("p:" + item.ref);
          }
          draw();
          return () => {
            F.plan = previous;
            F.off = choices;
            if (previousNote) F.answers.revision = previousNote;
            else delete F.answers.revision;
            draw();
          };
        } };
      });
      draw();
    },
    directions: async (next, frame) => {
      const selected = new Set(F.answers.directions || []);
      const custom = F.answers.custom_direction ?? opening;
      const r = await xg(`<div class="bub">接下来这一年，你想在哪些方面下功夫？<small class="bub-sub">可以多选。</small></div>
        <div class="lf-directions">${DIRECTIONS.map((name) => `<button type="button" data-direction="${name}" aria-pressed="${selected.has(name)}">${name}</button>`).join("")}</div>
        <details class="lf-custom-dir" ${custom ? "open" : ""}><summary>写自己的方向</summary>
          <input aria-label="自己的年度方向" maxlength="80" placeholder="比如，经营自己的工作室" value="${esc(custom)}"></details>`, { min: 0 });
      if (!r) return;
      const grid = r.row.querySelector(".lf-directions"), customBox = r.row.querySelector("details"), input = customBox.querySelector("input");
      bar("", '<button class="btn btn-good tb-go">选好了</button>');
      const confirm = dock.querySelector(".tb-go");
      const sync = () => {
        F.answers.directions = DIRECTIONS.filter((name) => selected.has(name));
        F.answers.custom_direction = input.value.trim();
        confirm.disabled = !selected.size && !F.answers.custom_direction;
      };
      grid.onclick = (event) => {
        const button = event.target.closest("[data-direction]");
        if (!button) return;
        const name = button.dataset.direction;
        if (selected.has(name)) selected.delete(name); else selected.add(name);
        button.setAttribute("aria-pressed", String(selected.has(name)));
        sync();
      };
      input.oninput = sync;
      sync();
      confirm.onclick = () => {
        grid.inert = customBox.inert = true;
        frame.snap = clone(F);
        me([...F.answers.directions, F.answers.custom_direction].filter(Boolean).join("、"));
        next();
      };
    },
    year: async (next, frame) => {
      const q = "想象一年后，你在刚选的方向上都有了想要的变化。那时的你，过着怎样的一天？";
      const r = await xg(q, { min: 0 });
      if (!r) return;
      F.answers.entry_q = q;
      const dream = await ask("写一个你最期待的画面", F.answers.dream || "", 300);
      F.answers.dream = dream;
      frame.snap = clone(F);
      me(dream);
      next();
    },
    why: (next) => openQ(OPEN.why, next, "why"),

    keep: async (next) => {
      const r = await xg(`<div class="bub">这次想一起看看北极星，还是先理眼前的愿望和安排？</div>${portraitHTML(B.north_star, false)}`);
      if (!r) return;
      bar("", `<button class="btn btn-ghost btn-sm" data-redo>聊聊北极星</button><button class="btn btn-good tb-go">先理眼前的安排</button>`);
      dock.querySelector(".tb-go").addEventListener("click", () => {
        F.keepStar = true;
        F.star = { ...B.north_star };
        me("先理眼前的安排");
        next();
      });
      dock.querySelector("[data-redo]").addEventListener("click", () => { me("聊聊北极星"); next(); });
    },

    entry: async (next, frame) => {
      const fallback = "想象一年后的普通一天，哪个细节最能说明你想要的变化？";
      const r = await xg((out) => esc([out?.lead, out?.q].filter(Boolean).join(" ") || fallback),
        { job: gen("entry") });
      if (!r) return;
      const first = r.out || { q: fallback };
      if (first.minutes_week) F.minutes_week = first.minutes_week;
      F.answers.entry_q = first.q || "还有什么想补充的？";
      const box = r.row.querySelector(".col"), chips = document.createElement("div");
      chips.className = "tb-chips";
      chips.innerHTML = (first.chips || []).map((v) => `<button class="chip" data-answer="${esc(v)}">${esc(v)}</button>`).join("")
        + '<button class="chip" data-kick>先试一小步</button><button class="chip" data-later>改天再聊</button>';
      box.append(chips);
      const chat = revisionPanel(r.row, "说说你想保留或改变的地方", async (note) => {
        const before = F.answers.entry_notes || [], minutes = F.minutes_week;
        const out = await gen("entry", { ...note, draft: { question: F.answers.entry_q } })();
        return { reply: [out.lead, out.q].filter(Boolean).join(" "), apply() {
          F.answers.entry_notes = [...before, note.feedback];
          if (out.minutes_week) F.minutes_week = out.minutes_week;
          return () => { F.answers.entry_notes = before; F.minutes_week = minutes; };
        } };
      });
      chips.onclick = (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        if (b.hasAttribute("data-kick")) { close(); openKick(); }
        else if (b.hasAttribute("data-later")) close();
        else { chat.form.querySelector("textarea").value = b.dataset.answer; chat.form.requestSubmit(); }
      };
      bar("", '<button class="btn btn-good tb-go">整理北极星</button>');
      dock.querySelector(".tb-go").onclick = () => { frame.snap = clone(F); chips.inert = true; next(); };
    },

    // 第三段 · 北极星画像：一句话 + 几个方面 + 为什么 + 起点 + 现实。每行能改；「哪里不像」小光重写
    star: async (next, f) => {
      const t = token;
      const show1 = async () => {
        const r = await xg((out, err) => err ? `我这会儿没整理出来。可以再试一次，或者你先自己写一句北极星。`
          : `<div class="bub">这像你期待的一年后吗？</div><div data-ch>${portraitHTML(out, true)}</div>`,
        { job: gen("star"), min: 700 });
        if (!r) return;
        if (r.err) {
          return failed(f, async () => {
            const v = await ask("北极星，一句话", "", 40);
            F.portrait = { headline: v, alts: [], facets: [], why: "", now: "", limits: [] };
            me(v); confirm1();
          });
        }
        F.portrait = r.out;
        const redraw = () => { r.row.querySelector(".lf-star").outerHTML = portraitHTML(F.portrait, true); };
        r.row.addEventListener("click", async (e) => {
          const c = r.row.querySelector(".lf-star");
          if (c.classList.contains("lf-dim") || t !== token) return;
          const alt = e.target.closest("[data-alt]");
          if (alt) {
            const i = +alt.dataset.alt, P = F.portrait;
            [P.headline, P.alts[i]] = [P.alts[i], P.headline];
            return redraw();
          }
          const ed = e.target.closest("[data-pe]");
          if (!ed) return;
          const k = ed.dataset.pe, P = F.portrait;
          if (k === "head") P.headline = await ask("北极星，一句话", P.headline, 40);
          else if (k === "why") P.why = await ask("为什么重要", P.why, 60);
          else if (k === "now") P.now = await ask("你提过的近况", P.now, 60);
          else if (k.startsWith("f")) {
            const i = +k.slice(1);
            const v = await ask(`那时的你 · ${areaOf(P.facets[i].area)[1]}`, P.facets[i].text, 40);
            P.facets[i].text = v;
          }
          redraw(); arm();
        });
        revisionPanel(r.row, "比如：我还想把周末留给家人，能加进这幅画像吗？", async (note) => {
          const previous = F.portrait;
          const out = await gen("star", { prev: previous, ...note })();
          return { reply: out.reply, apply() {
            if (out.answer_only) return null;
            F.portrait = out;
            redraw();
            return () => { F.portrait = previous; redraw(); };
          } };
        });
        arm();
      };
      const arm = () => {
        bar("", `<button class="btn btn-good tb-go">就是它</button>`);
        dock.querySelector(".tb-go").addEventListener("click", () => { me("就是它"); confirm1(); });
      };
      const confirm1 = () => {
        [...list.querySelectorAll(".lf-star")].forEach((c) => c.classList.add("lf-dim"));
        const P = F.portrait;
        F.star = { text: P.headline, why: P.why, facets: P.facets, now: P.now, limits: P.limits, wheel: B.north_star?.wheel || {} };
        next();
      };
      show1();
    },

    wishes: async (next, f) => {
      const have = replan ? B.wishes.map((w) => ({ id: w.id, title: w.title, category: w.category, picture: w.vision || "", have: true, pick: true })) : [];
      if (!F.wishOpts) {
        F.wishOpts = have;
        F.wishes = have.map((o) => ({ ...o, source: o.title, milestones: [] }));
      }
      const r = await xg(`<div class="bub">为了过上那样的日子，你想长期做成哪几件事？<small class="bub-sub">建议选 2–4 个愿望。</small></div>
        <div class="lf-wl" data-ch></div>`, { min: 0 });
      if (!r) return;
      const box = r.row.querySelector("[data-ch]");
      const sel = (o) => F.wishes.find((w) => (o.id ? w.id === o.id : w.source === o.title && !w.id));
      const card = (o, i) => {
        const on = sel(o);
        const c = catOf(o.category);
        return `<div class="rowc lf-pick lf-wish ${on ? "on" : ""}" data-i="${i}" role="button" tabindex="0" style="--jc:${c.color}">
          <span class="lf-ic">${icon(c.icon)}</span>
          <span class="lf-wb"><b>${esc(on ? on.title : o.title)}</b>
            ${o.picture ? `<span class="lf-pic">${esc(o.picture)}</span>` : ""}
            ${o.why ? `<small class="lf-wish-why">${esc(o.why)}</small>` : ""}</span>
          ${on ? `<button class="lf-ed" data-ed="${i}" aria-label="改名">${icon("edit")}</button>` : ""}<i class="lf-tick lf-rank">${on ? F.wishes.indexOf(on) + 1 : ""}</i></div>`;
      };
      const draw = () => {
        const idx = F.wishOpts.map((o, i) => [o, i]);
        const main = idx.filter(([o]) => o.pick || o.have || o.mine), more = idx.filter(([o]) => !(o.pick || o.have || o.mine));
        box.innerHTML = main.map(([o, i]) => card(o, i)).join("")
          + (more.length ? `<div class="lf-more">也可以考虑</div>${more.map(([o, i]) => card(o, i)).join("")}` : "")
          + `<div class="lf-wish-actions"><button class="btn btn-ghost" data-mine>自己写愿望</button>
            ${F.gotSuggestions || F.wishes.length >= 4 ? "" : `<button class="btn btn-ghost" data-suggest>让${aname()}建议</button>`}</div>`;
        bar(F.wishes.length ? `选了 ${F.wishes.length} 个` : "至少留一个", `<button class="btn btn-good tb-go" ${F.wishes.length ? "" : "disabled"}>就这几个</button>`);
        dock.querySelector(".tb-go").addEventListener("click", () => {
          box.inert = true;
          f.snap = clone(F);
          box.classList.add("dim");
          me(F.wishes.map((w, i) => `${i + 1}. ${w.title}`).join("  "));
          next();
        });
      };
      box.addEventListener("click", async (e) => {
        if (box.inert) return;
        const suggest = e.target.closest("[data-suggest]");
        if (suggest) {
          const t = token;
          box.inert = revision.inert = true;
          dock.querySelector(".tb-go").disabled = true;
          suggest.textContent = `${aname()}在想…`;
          try {
            const out = await gen("wishes", { chosen: F.wishes.map((w) => w.title) })();
            if (gone || token !== t) return;
            const fresh = out.options.filter((o) => !F.wishOpts.some((w) => w.title === o.title));
            F.wishOpts.push(...fresh);
            F.gotSuggestions = true;
            if (!fresh.length) toast("暂时没有新的方向，可以保留或补充自己的愿望。");
          } catch {
            if (!gone && token === t) toast("这次没生成，可以再试一次或自己写。");
          } finally {
            if (!gone && token === t) { box.inert = revision.inert = false; draw(); }
          }
          return;
        }
        const ed = e.target.closest("[data-ed]");
        if (ed) {
          const w = sel(F.wishOpts[+ed.dataset.ed]);
          const title = await ask("愿望名称", w.title, 30);
          if (F.wishes.some((other) => other !== w && other.title === title)) toast("已经有同名愿望了");
          else w.title = title;
          return draw();
        }
        if (e.target.closest("[data-mine]")) {
          if (F.wishes.length >= maxWishes) return toast(`一开始先 ${maxWishes} 个就好，可以先去掉一个`);
          const v = await ask("比如，能独立用钢琴为喜欢的歌伴奏", "", 30);
          if (F.wishOpts.some((w) => w.title === v) || F.wishes.some((w) => w.title === v)) { toast("已有这个愿望，可以直接选"); return draw(); }
          const o = { title: v, category: "", mine: true };
          F.wishOpts.push(o);
          F.wishes.push({ title: v, source: v, category: "", picture: "", milestones: [] });
          return draw();
        }
        const b = e.target.closest("[data-i]");
        if (!b) return;
        const o = F.wishOpts[+b.dataset.i], on = sel(o);
        if (on) F.wishes = F.wishes.filter((w) => w !== on);
        else if (F.wishes.some((w) => w.title === o.title)) return toast("这个愿望已经选过了");
        else if (F.wishes.length >= maxWishes) return toast(`一开始先 ${maxWishes} 个就好，可以先去掉一个`);
        else F.wishes.push({ id: o.id || "", title: o.title, source: o.title, category: o.category, picture: o.picture || "", milestones: [] });
        draw();
      });
      revisionPanel(r.row, "比如：第二个太难了，换个在家能做的，其他的保留。", async (note) => {
        const order = [...box.querySelectorAll("[data-i]")].map((node) => Number(node.dataset.i));
        const refs = new Map(order.map((index, position) => [index, `w${position + 1}`]));
        const draft = { options: order.map((index, i) => {
          const o = F.wishOpts[index], chosen = sel(o);
          return { ref: `w${i + 1}`, title: chosen?.title || o.title, picture: o.picture, why: o.why, selected: !!chosen };
        }) };
        const patch = await gen("revise", { scope: "wish_options", draft, ...note })();
        return { reply: patch.reply, apply() {
          if (!patch.edits?.length) return null;
          const before = clone(F), options = [], chosen = new Map(), edits = new Map(), added = [];
          for (const edit of patch.edits) {
            if (edit.op === "add" && edit.title?.trim()) { added.push(edit); continue; }
            if (!["update", "remove"].includes(edit.op) || edits.has(edit.ref) ||
                !draft.options.some((o) => o.ref === edit.ref)) throw new Error("invalid wish edit");
            edits.set(edit.ref, edit);
          }
          F.wishOpts.forEach((o, i) => {
            const current = sel(o), edit = edits.get(refs.get(i));
            if (edit?.op === "remove") return;
            const title = (edit?.title ?? current?.title ?? o.title).trim().slice(0, 30);
            if (!title) throw new Error("empty wish");
            const revised = { ...o, title, picture: edit?.picture ?? o.picture, why: edit?.why ?? o.why };
            options.push(revised);
            if (current) chosen.set(current, { ...current, title, source: title, picture: revised.picture });
          });
          for (const o of added) options.push({ title: o.title.trim().slice(0, 30), picture: o.picture || "", why: o.why || "", pick: true });
          if (new Set(options.map((o) => o.title)).size !== options.length) throw new Error("duplicate wish");
          F.wishes = F.wishes.filter((w) => chosen.has(w)).map((w) => chosen.get(w));
          F.wishOpts = options;
          draw();
          return () => { F = before; draw(); };
        } };
      });
      const revision = r.row.querySelector(".lf-revision");
      draw();
    },

    // 里程碑：每个愿望 2–4 站，排在最前的就是「正在走」的那一站。可以取消、改名、自己加
    milestones: async (next, f) => {
      const old = (w) => (w.id ? (B.wishes.find((x) => x.id === w.id)?.milestones || []).filter((m) => m.status !== "done") : []);
      const need = F.wishes.filter((w) => !old(w).length);
      const r = await xg((out, err) => {
        F.msOpts = F.wishes.map((w) => {
          const mine = old(w).map((m) => ({ id: m.id, title: m.title, evidence: m.evidence || "", weeks: 0, have: true }));
          const ai = (out?.wishes || []).find((x) => x.title === w.title)?.milestones || [];
          return [...mine, ...ai];
        });
        F.wishes.forEach((w, i) => { if (!w.milestones.length) w.milestones = F.msOpts[i].slice(0, w.id ? 3 : 1).map((m) => ({ ...m })); });
        return `<div class="bub">${esc(err ? "我这会儿没想出来，可以自己加第一站，或者再试一次。" : out?.reply || "给每个愿望定几个看得见的站点。")}
          <small class="bub-sub">先定现在要去的一站。后面的可以等走近了再选。</small></div><div class="lf-groups" data-ch></div>`;
      }, { job: need.length ? gen("milestones", { wishes: need.map((w) => ({ title: w.title, picture: w.picture || "" })) }) : null });
      if (!r) return;
      const box = r.row.querySelector("[data-ch]");
      const wk = (m) => (m.have ? "已经定的" : m.weeks ? `约 ${m.weeks} 周` : "先不定日子");
      const draw = () => {
        box.innerHTML = F.wishes.map((w, wi) => {
          const c = catOf(w.category);
          return `<div class="lf-group" style="--jc:${c.color}"><div class="lf-gh">${icon(c.icon)}<b>${esc(w.title)}</b></div>
            ${F.msOpts[wi].map((m, mi) => {
              const k = w.milestones.findIndex((x) => x.title === m.title || (m.id && x.id === m.id));
              return `<div class="rowc lf-pick lf-ms ${k >= 0 ? "on" : ""}" data-w="${wi}" data-m="${mi}" role="button" tabindex="0">
                <span class="lf-no">${k >= 0 ? (k === 0 ? "第一站" : `第 ${k + 1} 站`) : ""}</span>
                <span><b>${esc(k >= 0 ? w.milestones[k].title : m.title)}</b><small>${esc(m.evidence || "")}${m.evidence ? " · " : ""}${wk(m)}</small></span>
                ${k >= 0 ? `<button class="lf-ed" data-ed="${wi}:${k}" aria-label="改名">${icon("edit")}</button>` : ""}<i class="lf-tick">${icon("check")}</i></div>`;
            }).join("")}
            <button class="rowc mine" data-add="${wi}">${icon("plus")}<span><b>自己加一站</b></span></button></div>`;
        }).join("");
        const ok = F.wishes.every((w) => w.milestones.length);
        bar(ok ? "" : "每个愿望至少留一站", `<button class="btn btn-good tb-go" ${ok ? "" : "disabled"}>就这样</button>`);
        dock.querySelector(".tb-go").addEventListener("click", () => {
          box.classList.add("dim");
          me(F.wishes.map((w) => `${w.title}：先到「${w.milestones[0].title}」`).join("\n"));
          next();
        });
        if (r.err && need.length) dock.insertAdjacentHTML("afterbegin", `<button class="btn btn-ghost btn-sm" data-retry>再试一次</button>`),
          dock.querySelector("[data-retry]").addEventListener("click", () => rewind(frames.indexOf(f)));
      };
      box.addEventListener("click", async (e) => {
        if (box.classList.contains("dim")) return;
        const ed = e.target.closest("[data-ed]");
        if (ed) {
          const [wi, k] = ed.dataset.ed.split(":").map(Number);
          const m = F.wishes[wi].milestones[k];
          const opt = F.msOpts[wi].find((x) => x.title === m.title);
          const v = await ask("这一站，改成", m.title, 20);
          if (opt) opt.title = v;
          m.title = v; return draw();
        }
        const add = e.target.closest("[data-add]");
        if (add) {
          const wi = +add.dataset.add;
          const v = await ask("下一站是什么，比如：连续跑完 5 公里", "", 20);
          const m = { title: v, evidence: "", weeks: 0 };
          F.msOpts[wi].push(m); F.wishes[wi].milestones.push({ ...m });
          return draw();
        }
        const b = e.target.closest("[data-m]");
        if (!b) return;
        const w = F.wishes[+b.dataset.w], m = F.msOpts[+b.dataset.w][+b.dataset.m];
        const k = w.milestones.findIndex((x) => x.title === m.title || (m.id && x.id === m.id));
        if (k >= 0) w.milestones.splice(k, 1);
        else if (w.milestones.length >= 4) return toast("先留四站就够了");
        else {   // 按候选里的先后插回去
          const order = F.msOpts[+b.dataset.w];
          w.milestones.push({ ...m });
          w.milestones.sort((a, c) => order.findIndex((x) => x.title === a.title) - order.findIndex((x) => x.title === c.title));
        }
        draw();
      });
      revisionPanel(r.row, "比如：我还不会读谱，第一站能不能先改成认出开头两小节？", requestRevision("milestones", draw, (previous) => {
        F.msOpts = F.wishes.map((w) => {
          const wi = previous.wishes.findIndex((old) => old.title === w.title);
          const unused = (previous.msOpts[wi] || []).filter((m) => !previous.wishes[wi].milestones.some((x) => x.title === m.title || m.id && x.id === m.id)
            && !w.milestones.some((x) => x.title === m.title || m.id && x.id === m.id));
          return [...w.milestones.map((m) => ({ ...m, have: Boolean(m.id) })), ...unused];
        });
      }));
      draw();
    },

    // 已说清楚的时间带入，可直接确认。时段只在需要帮排日程时用。
    time: async (next, frame) => {
      F.minutes_week ||= weekMinutes(F.answers.first || F.answers.why);
      const saved = state.data?.profile?.loop_prefs || {};
      for (const w of F.wishes) {
        const temporary = saved.weekly_slots?.[B.week]?.[w.id];
        w.slots ??= [...(temporary ?? saved.wish_slots?.[w.id] ?? (w.id ? saved.slots : null) ?? [])];
        w.slot_scope ??= temporary ? "week" : "usual";
      }
      const r = await xg(`<div class="bub">这周，你想给${F.wishes.length > 1 ? "这些愿望一共" : "这个愿望"}留多少时间？</div>
        <div class="lf-time" data-ch>
          <div class="lf-budget"><label class="lf-duration"><span>本周合计</span>
            <span class="lf-amount"><input type="number" min="5" max="600" step="1" inputmode="numeric"
              placeholder="填分钟数" value="${F.minutes_week || ""}" aria-describedby="lf-budget-hint">分钟</span></label>
            <div class="tb-chips">${MINUTES.map((n) => `<button class="chip" data-min="${n}">${n} 分钟</button>`).join("")}</div>
            <small id="lf-budget-hint">可直接填写 5–600 分钟</small></div>
          <div class="lf-slot-title">什么时候方便？<small>选填，可多选</small></div>
          ${F.wishes.map((w, i) => `<fieldset class="lf-wish-slots" data-wish="${i}"><legend>${esc(w.title)}</legend>
            <div class="tb-chips">${SLOTS.map(([v, l]) => `<button class="chip" data-slot="${v}">${l}</button>`).join("")}</div>
            <label class="lf-scope"><input type="checkbox" data-scope>只在这周这样排</label></fieldset>`).join("")}
        </div>`);
      if (!r) return;
      const box = r.row.querySelector("[data-ch]"), minutes = box.querySelector("input[type=number]");
      box.onchange = (e) => {
        if (e.target.matches("[data-scope]")) F.wishes[e.target.closest("fieldset").dataset.wish].slot_scope = e.target.checked ? "week" : "usual";
      };
      bar("", '<button class="btn btn-good tb-go">看本周安排</button>');
      const goWeek = dock.querySelector(".tb-go");
      const draw = () => {
        for (const button of box.querySelectorAll("button")) {
          const { min, slot } = button.dataset;
          const selected = min ? Number(min) === F.minutes_week : F.wishes[button.closest("fieldset").dataset.wish].slots.includes(slot);
          button.classList.toggle("on", selected);
          button.setAttribute("aria-pressed", String(selected));
        }
        for (const input of box.querySelectorAll("[data-scope]")) input.checked = F.wishes[input.closest("fieldset").dataset.wish].slot_scope === "week";
        goWeek.disabled = !minutes.value || !minutes.validity.valid;
      };
      goWeek.onclick = () => {
        frame.snap = clone(F);
        box.inert = true;
        const choices = F.wishes.filter((w) => w.slots.length).map((w) =>
          w.title + "选" + SLOTS.filter(([k]) => w.slots.includes(k)).map(([, label]) => label).join("、"));
        me([`这周共 ${F.minutes_week} 分钟`, ...choices].join("；"));
        next();
      };
      minutes.oninput = () => { F.minutes_week = Number(minutes.value); draw(); };
      box.onclick = (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        if (b.dataset.min) minutes.value = F.minutes_week = Number(b.dataset.min);
        else {
          const w = F.wishes[b.closest("fieldset").dataset.wish], v = b.dataset.slot;
          w.slots = w.slots.includes(v) ? w.slots.filter((s) => s !== v) : [...w.slots, v];
        }
        draw();
      };
      revisionPanel(r.row, "比如：这周一共 40 分钟，健身放在早上。", async (note) => {
        const draft = { minutes_week: F.minutes_week, wishes: F.wishes.map((w, i) =>
          ({ ref: `w${i + 1}`, title: w.title, slots: [...w.slots], slot_scope: w.slot_scope })) };
        const patch = await gen("revise", { scope: "time", draft, ...note })();
        return { reply: patch.reply, apply() {
          if (patch.minutes_week === undefined && !patch.times?.length) return null;
          const updated = draft.wishes.map((w) => ({ ...w }));
          const amount = patch.minutes_week ?? F.minutes_week;
          if (patch.minutes_week !== undefined && (!Number.isInteger(amount) || amount < 5 || amount > 600)) throw new Error("invalid budget");
          for (const change of patch.times || []) {
            const i = draft.wishes.findIndex((w) => w.ref === change.ref);
            if (i < 0 || !Array.isArray(change.slots) || change.slots.some((k) => !SLOTS.some(([v]) => v === k))) throw new Error("invalid slot");
            updated[i].slots = [...new Set(change.slots)];
            if (["week", "usual"].includes(change.slot_scope)) updated[i].slot_scope = change.slot_scope;
          }
          const set = (n, changes) => {
            minutes.value = n || ""; F.minutes_week = n;
            F.wishes.forEach((w, i) => { w.slots = changes[i].slots; w.slot_scope = changes[i].slot_scope; }); draw();
          };
          set(amount, updated);
          return () => set(draft.minutes_week, draft.wishes);
        } };
      });
      draw();
    },

    // 这周的日程卡：勾掉不要的，分钟、次数、每周都能改
    week: async (next, f) => {
      const ctx = { wishes: F.wishes.map((w) => ({ title: w.title, slots: w.slots, picture: w.picture || "", milestones: w.milestones.map((m) => ({ title: m.title, evidence: m.evidence })) })),
        minutes_week: F.minutes_week };
      const r = await xg((out, err) => {
        if (!err) { F.cardOpts = out.cards; F.cards = out.cards.map((c, i) => ({ ...c, i })); F.focus = out.focus || ""; }
        else { F.cardOpts = []; F.cards = []; }
        if (opening && !B.north_star?.text) {
          const trial = F.wishes.map((w) => ({ wish: w, card: B.pool?.find((c) => c.wish_id === w.id && c.why) })).find((x) => x.card);
          if (trial && !F.cardOpts.some((c) => c.title === trial.card.title && c.wish === trial.wish.title)) {
            const card = { title: trial.card.title, wish: trial.wish.title, milestone: trial.wish.milestones[0]?.title || "",
              minutes: Math.min(F.minutes_week || trial.card.minutes, trial.card.minutes), times: 1, weekly: false, starter: trial.card.starter };
            const i = F.cardOpts.length;
            F.cardOpts.push(card);
            if (F.cards.reduce((sum, c) => sum + c.minutes * c.times, 0) + card.minutes <= F.minutes_week) F.cards.push({ ...card, i });
          }
        }
        return `<div class="bub">${esc(err ? "这周的卡我这会儿没想出来，可以再试一次，或者自己加。" : out.reply || "这是这周可以做的事，勾掉不想要的。")}
          <small class="bub-sub">每张卡都标着它通往哪一站，以及可以马上开始的第一下。</small></div><div class="rowcs" data-ch></div><div class="lf-sum"></div>`;
      }, { job: gen("week", ctx), min: 600 });
      if (!r) return;
      const box = r.row.querySelector("[data-ch]");
      let editing = -1;
      const total = () => F.cards.reduce((s, c) => s + c.minutes * c.times, 0);
      const draw = () => {
        box.innerHTML = F.cardOpts.map((o, i) => {
          const c = F.cards.find((x) => x.i === i);
          const v = c || o;
          const w = F.wishes.find((x) => x.title === v.wish);
          return `<div class="rowc lf-pick lf-card ${c ? "on" : ""}" data-i="${i}" role="button" tabindex="0" style="--jc:${catOf(w?.category).color}">
            <i class="lf-tick">${icon("check")}</i>
            <span><b>${esc(v.title)}</b><small>${v.minutes} 分钟 × ${v.times} 次${v.weekly ? " · 每周" : ""}${v.milestone ? " · 朝「" + esc(v.milestone) + "」走" : w ? " · " + esc(w.title) : ""}</small>
              ${v.starter ? `<small class="lf-st">${icon("bolt")}${esc(v.starter)}</small>` : ""}</span>
            ${c ? `<button class="lf-ed" data-ed="${i}" aria-label="改一改">${icon("edit")}</button>` : ""}
          </div>
          ${c && editing === i ? `<div class="lf-edit" data-box="${i}">
            <div class="tb-chips">${[5, 10, 15, 20, 30, 45, 60, 90].map((n) => `<button class="chip ${n === c.minutes ? "on" : ""}" data-cm="${n}">${n} 分钟</button>`).join("")}</div>
            <div class="lf-edit-row"><span>这周</span><div class="lp-step"><button data-ct="-1">${icon("minus")}</button><b>${c.times}</b><button data-ct="1">${icon("plus")}</button></div><span>次</span>
              <button class="lp-toggle ${c.weekly ? "on" : ""}" data-cw><i></i>每周都做</button>
              <button class="btn btn-quiet btn-sm" data-cn>${icon("edit")}改名</button><button class="btn btn-quiet btn-sm" data-start-edit>改启动小步</button></div>
          </div>` : ""}`;
        }).join("") + `<button class="rowc mine" data-mine>${icon("plus")}<span><b>自己加一张</b></span></button>`;
        const t = total();
        r.row.querySelector(".lf-sum").innerHTML = F.cards.length ? `这周合计约 ${t >= 60 ? (t / 60).toFixed(1).replace(".0", "") + " 小时" : t + " 分钟"}${t > F.minutes_week * 1.1 ? `，比你说的多了点，可以减一减` : ""}` : "";
        bar("", `<button class="btn btn-good tb-go">${F.cards.length ? "放进这周" : "这周先留空"}</button>`);
        dock.querySelector(".tb-go").addEventListener("click", () => {
          box.classList.add("dim"); editing = -1;
          me(F.cards.map((c) => `${c.title} ×${c.times}`).join("、") || "这周先留空");
          next();
        });
        if (r.err) dock.insertAdjacentHTML("afterbegin", `<button class="btn btn-ghost btn-sm" data-retry>再试一次</button>`),
          dock.querySelector("[data-retry]").addEventListener("click", () => rewind(frames.indexOf(f)));
      };
      box.addEventListener("click", async (e) => {
        if (box.classList.contains("dim")) return;
        const ed = e.target.closest("[data-ed]");
        if (ed) { editing = editing === +ed.dataset.ed ? -1 : +ed.dataset.ed; return draw(); }
        const eb = e.target.closest("[data-box]");
        if (eb) {
          const c = F.cards.find((x) => x.i === +eb.dataset.box);
          const b = e.target.closest("button");
          if (!b) return;
          if (b.dataset.cm) c.minutes = +b.dataset.cm;
          else if (b.dataset.ct) c.times = Math.max(1, Math.min(7, c.times + +b.dataset.ct));
          else if (b.hasAttribute("data-cw")) c.weekly = !c.weekly;
          else if (b.hasAttribute("data-cn")) { c.title = await ask("这张卡，改成", c.title, 20); F.cardOpts[c.i].title = c.title; }
          else if (b.hasAttribute("data-start-edit")) { c.starter = await ask("开始这件事的第一下", c.starter, 30); }
          return draw();
        }
        if (e.target.closest("[data-mine]")) {
          const v = await ask("要做什么，比如：跑步 3 公里", "", 20);
          const w = F.wishes[0];
          const o = { title: v, wish: w?.title || "", milestone: w?.milestones[0]?.title || "", minutes: Math.max(5, Math.min(10, F.minutes_week)), times: 1, weekly: false, starter: await ask("开始这件事的第一下，比如：把琴谱翻到第一页", "", 30) };
          F.cardOpts.push(o); F.cards.push({ ...o, i: F.cardOpts.length - 1 }); editing = F.cardOpts.length - 1;
          return draw();
        }
        const b = e.target.closest("[data-i]");
        if (!b) return;
        const i = +b.dataset.i, on = F.cards.find((x) => x.i === i);
        F.cards = on ? F.cards.filter((x) => x !== on) : [...F.cards, { ...F.cardOpts[i], i }].sort((a, c) => a.i - c.i);
        if (on && editing === i) editing = -1;
        draw();
      });
      revisionPanel(r.row, "比如：把练琴换成试听两首曲子，我这周只有十分钟。", requestRevision("week", draw, (previous) => {
        editing = -1;
        const unused = previous.cardOpts.filter((o, i) => !previous.cards.some((c) => c.i === i)
          && !F.cards.some((c) => c.title === o.title && c.wish === o.wish));
        F.cards = F.cards.map((c, i) => ({ ...c, i }));
        F.cardOpts = [...F.cards, ...unused];
        F.focus = "";
      }));
      draw();
    },

    end: async () => {
      const r = await xg(`<div class="bub">这是现在的草稿。想换方向、换一站，或者这周少做一点，都可以在这里说。</div><div class="lf-end" data-ch></div>`);
      if (!r) return;
      const box = r.row.querySelector("[data-ch]");
      let editing = null;
      const editor = () => {
        const card = F.cards[editing] || {};
        return `<form class="lf-task-editor">
          <label class="field"><span>任务名称</span><input required name="title" value="${esc(card.title || "")}" maxlength="40"></label>
          <label class="field"><span>对应愿望和第一站</span><select name="wish">${F.wishes.map((wish, i) =>
            `<option value="${i}" ${wish.title === card.wish ? "selected" : ""}>${esc(wish.title)} · ${esc(wish.milestones[0]?.title || "")}</option>`).join("")}</select></label>
          <div class="lf-task-fields">
            <label class="field"><span>每次分钟</span><input required type="number" name="minutes" min="5" max="120" value="${card.minutes || 10}"></label>
            <label class="field"><span>这周次数</span><input required type="number" name="times" min="1" max="7" value="${card.times || 1}"></label>
          </div>
          <label class="field"><span>启动小步（选填）</span><input name="starter" value="${esc(card.starter || "")}" maxlength="60"></label>
          <div class="lf-task-actions">
            <button type="button" class="btn btn-quiet btn-sm" data-cancel-edit>取消</button>
            <button type="submit" class="btn btn-ghost btn-sm">放回草稿</button>
          </div>
        </form>`;
      };
      const draw = () => {
        box.innerHTML = `
          <div class="lf-l"><small>${icon("star")}北极星</small><b>${esc(F.star.text)}</b></div>
          ${F.wishes.map((w) => `<div class="lf-l" style="--jc:${catOf(w.category).color}">
            <small>${icon(catOf(w.category).icon)}愿望</small><b>${esc(w.title)}</b>
            <span>第一站 · ${esc(w.milestones[0]?.title || "")}</span>
            ${w.milestones.length > 1 ? `<span>之后 · ${w.milestones.slice(1).map((m) => esc(m.title)).join(" › ")}</span>` : ""}
          </div>`).join("")}
          <div class="lf-l"><small>${icon("calendar")}本周安排</small>
            ${F.cards.length ? F.cards.map((c, i) => `<div class="lf-summary-task">
              <div><b>${esc(c.title)}</b><span>${c.minutes} 分钟 × ${c.times} 次${c.weekly ? " · 每周重复" : ""}</span>
                ${c.starter ? `<span>小步 · ${esc(c.starter)}</span>` : ""}</div>
              <div class="lf-task-actions">
                <button class="btn btn-quiet btn-sm" data-change="${i}">改这张</button>
                <button class="btn btn-quiet btn-sm" data-remove="${i}">移除</button>
              </div></div>`).join("") : '<span>这周先留空。以后可以继续加任务。</span>'}
            ${editing !== null ? editor() : `<button class="btn btn-quiet btn-sm lf-add-task" data-add-task>${icon("plus")}自己加任务</button>`}</div>
          `;
        bar("", '<button class="btn btn-good tb-go">保存并回到蜕变计划</button>');
        const finish = dock.querySelector(".tb-go");
        finish.disabled = editing !== null;
        finish.onclick = () => save();
      };
      const revision = revisionPanel(r.row, "比如：第一站先选曲，练习放到下周。", requestRevision("plan", draw, () => { editing = null; F.focus = ""; }));
      box.addEventListener("click", (e) => {
        if (saving) return;
        const change = e.target.closest("[data-change]");
        const remove = e.target.closest("[data-remove]");
        if (change || e.target.closest("[data-add-task]")) {
          editing = change ? Number(change.dataset.change) : F.cards.length;
          draw();
          box.querySelector(".lf-task-editor input").focus();
          return;
        }
        if (e.target.closest("[data-cancel-edit]")) {
          editing = null;
          draw();
          return;
        }
        if (remove) {
          const previous = F.cards, previousFocus = F.focus;
          const i = Number(remove.dataset.remove);
          F.cards = F.cards.filter((_, index) => index !== i);
          editing = null;
          F.focus = "";
          draw();
          revision.remember(() => { F.cards = previous; F.focus = previousFocus; draw(); }, `已从草稿移除「${previous[i].title}」。`);
        }
      });
      box.addEventListener("submit", (e) => {
        if (!e.target.matches(".lf-task-editor")) return;
        e.preventDefault();
        const values = new FormData(e.target);
        const title = values.get("title").trim();
        if (!title) return;
        const previous = F.cards, previousFocus = F.focus;
        const wish = F.wishes[Number(values.get("wish"))];
        const card = { ...F.cards[editing], title, wish: wish.title, milestone: wish.milestones[0].title,
          minutes: Number(values.get("minutes")), times: Number(values.get("times")), starter: values.get("starter").trim() };
        F.cards = [...F.cards];
        F.cards[editing] = card;
        editing = null;
        F.focus = "";
        draw();
        revision.remember(() => { F.cards = previous; F.focus = previousFocus; draw(); }, `已把「${title}」放回草稿。`);
      });
      draw();
    },
  };

  // 北极星画像卡。edit=true：每行能改、能换一种说法
  function portraitHTML(P, edit) {
    const head = P.headline || P.text || "";
    const pen = (k) => (edit ? `<button class="lf-ed" data-pe="${k}" aria-label="改">${icon("edit")}</button>` : "");
    return `<div class="lf-star">
      <div class="lf-star-k">${icon("star")}你的北极星</div>
      <div class="lf-star-h"><h3>${esc(head)}</h3>${pen("head")}</div>
      ${edit && P.alts?.length ? `<details class="lf-variants"><summary>换个说法</summary><div class="lf-alts">${P.alts.map((a, i) => `<button class="chip" data-alt="${i}">${esc(a)}</button>`).join("")}</div></details>` : ""}
      ${P.facets?.length ? `<div class="lf-sec">那时的你</div>${P.facets.map((x, i) => {
        const a = areaOf(x.area);
        return `<div class="lf-facet" style="--jc:${a[4]}"><span class="lf-fi">${icon(a[3])}</span><span><small>${a[1]}</small>${esc(x.text)}</span>${pen("f" + i)}</div>`;
      }).join("")}` : ""}
      ${P.why ? `<div class="lf-sec">为什么重要</div><div class="lf-line">${esc(P.why)}${pen("why")}</div>` : ""}
      ${P.now ? `<div class="lf-sec">你提过的近况</div><div class="lf-line">${esc(P.now)}${pen("now")}</div>` : ""}
      ${P.limits?.length ? `<div class="lf-sec">要照顾的现实</div><div class="lf-lims">${P.limits.map((x) => `<span>${esc(x)}</span>`).join("")}</div>` : ""}
    </div>`;
  }
  const meHTML = (html) => { list.insertAdjacentHTML("beforeend", `<div class="msg user"><div class="bub lf-me">${html}</div></div>`); down(); };

  // 开放提问：例子点了就当 TA 这么说；也能自己写。Q 可以是 OPEN 里的 key，也可以是现成的 {q, sub, ph, chips}
  async function openQ(Q, next, key = typeof Q === "string" ? Q : "", fmt = (v) => v) {
    if (typeof Q === "string") Q = OPEN[Q];
    const r = await xg(`<div class="bub">${esc(Q.q)}${Q.sub ? `<small class="bub-sub">${esc(Q.sub)}</small>` : ""}</div>
      ${Q.chips?.length ? `<div class="tb-chips" data-ch>${Q.chips.map((c) => `<button class="chip" data-c="${esc(c)}">${esc(c)}</button>`).join("")}</div>` : ""}`, { min: 380 });
    if (!r) return;
    const box = r.row.querySelector("[data-ch]");
    let done = false;
    const take = (v) => {
      if (done) return;
      done = true;
      box?.classList.add("dim");
      if (box) [...box.querySelectorAll(".chip")].find((c) => c.dataset.c === v)?.classList.add("on");
      dock.innerHTML = "";
      F.answers[key] = fmt(v);
      me(v);
      next();
    };
    box?.addEventListener("click", (e) => { const c = e.target.closest("[data-c]"); if (c) take(c.dataset.c); });
    ask(Q.ph, "", 300).then(take);
  }

  // 一个问题 + 几个候选 + 底下能自己写：返回 TA 的回答（中途上一步 / 关掉返回 null）
  async function choose(q, sub, chips, ph) {
    const r = await xg(`<div class="bub">${esc(q)}${sub ? `<small class="bub-sub">${esc(sub)}</small>` : ""}</div>
      <div class="tb-chips" data-ch>${chips.map((c) => `<button class="chip" data-c="${esc(c)}">${esc(c)}</button>`).join("")}</div>`, { min: 350 });
    if (!r) return null;
    const box = r.row.querySelector("[data-ch]");
    const t = token;
    return new Promise((res) => {
      let done = false;
      const take = (v) => {
        if (done || t !== token) return;
        done = true;
        box.classList.add("dim");
        [...box.querySelectorAll(".chip")].find((c) => c.dataset.c === v)?.classList.add("on");
        dock.innerHTML = "";
        me(v);
        res(v);
      };
      box.addEventListener("click", (e) => { const c = e.target.closest("[data-c]"); if (c) take(c.dataset.c); });
      ask(ph, "", 200).then(take);
    });
  }
  function selectedReview() {
    const P = F.plan, off = F.off || new Set();
    return {
      focus: P.focus || "",
      keep: P.keep.filter((k) => !off.has("k:" + k)),
      change: P.change.filter((x) => !off.has("c:" + x.ref)),
      pause: P.pause.filter((x) => !off.has("p:" + x.ref)),
      add: P.add.filter((_, i) => !off.has("a:" + i)),
    };
  }

  async function saveReview() {
    if (saving) return;
    saving = true;
    el.inert = true;
    try {
      const out = await api.loop("week_apply", { week: B.review.week, revision: B.review.revision, answers: F.answers, ...selectedReview() });
      setData(out);
      const a = out.applied || {};
      toast(`这周排好了${a.placed ? `：${a.placed} 张照上周的时间放进了日程表` : ""}，其余在待安排里`, "", "check");
      close();
      state.planTab = "star";
      go("plan");
      window.dispatchEvent(new Event("xg:redraw"));
    } catch (e) {
      el.inert = saving = false;
      toast(e.message, "err");
    }
  }

  async function save() {
    if (review) return saveReview();
    if (saving) return;
    saving = true;
    el.inert = true;
    const btn = dock.querySelector(".tb-go");
    const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = "在存…"; }
    try {
      const out = await api.loopflow("save", {
        mode: replan ? "replan" : "new",
        north_star: F.keepStar ? {} : F.star, focus: F.focus, minutes_week: F.minutes_week,
        wishes: F.wishes.map((w) => ({ id: w.id || "", title: w.title, slots: w.slots, slot_scope: w.slot_scope, picture: w.picture, category: w.category || "",
          milestones: w.milestones.map((m) => ({ id: m.id || "", title: m.title, evidence: m.evidence || "", weeks: m.weeks || 0 })) })),
        cards: F.cards.map(({ title, wish, milestone, minutes, times, weekly, starter }) => ({ title, wish, milestone, minutes, times, weekly, starter })),
      });
      setData(out);
      const x = xpNote(out.xp);
      toast(`存好了，${out.cards} 张卡在待安排里${x ? " · " + x : ""}`, "", "check");
      close();
      state.planTab = "star";
      go("plan");
      window.dispatchEvent(new Event("xg:redraw"));
    } catch (e) {
      el.inert = saving = false;
      toast(e.message, "err");
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  }

  show(0);
}
