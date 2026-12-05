// 蜕变计划 v4 · 成长闭环。两页：
//   北极星（总览）：北极星 → 愿望（每个愿望亮着「正在走」的那一站，点开看整条站点线）→ 重新规划 / 蜕变报告
//   时间表：这一周的时间表 + 待安排的日程卡。卡自己拖进时间表（手机长按再拖），也可以点「帮我安排」。
// 手机：进来以后底栏换成「退出 / 北极星 / 时间表」（app.js drawRail）；电脑：页头的切换。
// 数据：state.data.loop 是这一周（core/loop.py board）；翻到别的周时 ui.view 是那一周。
import { api, get } from "../api.js";
import { state, setData, emit, go, xpNote, subscribe, aname } from "../store.js";
import { esc, toast, confirmSheet, icon, tile, sheet, h } from "../ui.js";
import { burstAt } from "../fx.js";
import { catOf, CATS } from "../journey.js";
import { openKick } from "../kick.js";
import { openLoopFlow, planConversation } from "../loopflow.js";
import { isResting, openLazy } from "../rest.js";
import { AREAS, areaOf, radarSVG } from "../wheel.js";

const WD = "一二三四五六日";
const ui = { step: +(localStorage.getItem("xb.lp.step") || 2), mode: localStorage.getItem("xb.lp.mode") || "", owner: null, view: null, day: "", open: new Set(), poolOpen: false, data: null };
let mounted = null, subbed = false, ctl = null;

const addDays = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const md = (d) => `${+d.slice(5, 7)}月${+d.slice(8, 10)}日`;
const wdOf = (d) => (new Date(d + "T12:00:00").getDay() + 6) % 7;
const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const dur = (n) => (n < 60 ? `${n} 分钟` : `${Math.floor(n / 60)} 小时${n % 60 ? ` ${n % 60} 分` : ""}`);
const wide = () => innerWidth > 900;
// 时间表看一周还是一天：电脑默认一周，手机默认一天；切过就记住
const isWeek = () => (ui.mode || (wide() ? "week" : "day")) === "week";
// 日程表是一张表：一行 2 小时（可以切成 1 小时），每张卡在它开始的那一格里，一样大小，写着几点
const STEP = () => (ui.step === 1 ? 1 : 2);
export const planTab = () => (state.planTab === "week" ? "week" : "star");

function L() {   // 正在看的这一周
  const cur = state.data?.loop;
  return ui.view && ui.view.week !== cur?.week ? ui.view : cur;
}
const wishOf = (id) => (state.data?.loop?.wishes || []).find((w) => w.id === id);
const colorOf = (c) => (wishOf(c.wish_id) ? catOf(wishOf(c.wish_id).category).color : "var(--text-4)");   // 不属于愿望的日程：灰色
const msOf = (id) => { for (const w of state.data?.loop?.wishes || []) { const m = w.milestones.find((x) => x.id === id); if (m) return m; } return null; };

function onData() {
  if (state.route !== "plan" || !mounted?.isConnected) { ctl?.abort(); return; }
  if (state.data !== ui.data) renderPlan(mounted, { quiet: true });
}

export function renderPlan(root, { quiet = false } = {}) {
  mounted = root;
  if (!subbed) { subbed = true; subscribe(onData); }
  ctl?.abort();
  ctl = new AbortController();
  ui.data = state.data;
  if (ui.owner !== state.user?.id) Object.assign(ui, { owner: state.user?.id, view: null, day: "", open: new Set() });
  const B = state.data?.loop;
  if (!B) { root.innerHTML = ""; return; }
  if (!ui.day || ui.day < B.week && !ui.view) ui.day = B.today;
  const top = root.scrollTop;
  const tab = planTab();
  const empty = !B.wishes.length && !B.north_star.text;
  root.innerHTML = `<div class="view-inner wide lp ${quiet ? "quiet" : ""} lp-${tab}">
    <div class="page-head lp-head"><div><h1>${tab === "star" ? "蜕变计划" : "时间表"}</h1><p>${tab === "star" ? "从想要的生活，到这周的一小步" : "把这周的日程卡放进日子里"}</p></div>
      <button class="icon-btn lp-page-link" data-tab="${tab === "star" ? "week" : "star"}" title="${tab === "star" ? "打开时间表" : "回到北极星"}" aria-label="${tab === "star" ? "打开时间表" : "回到北极星"}">${icon(tab === "star" ? "calendar" : "star")}</button></div>
    ${tab === "star" ? (empty ? welcomeHTML() : starHTML(B)) : B.review && L().week === B.week ? gateHTML(B.review) : weekHTML()}
  </div>`;
  if (quiet) root.scrollTop = top;
  root.addEventListener("click", (e) => onClick(e, root), { signal: ctl.signal });
  if (tab === "week" && !(B.review && L().week === B.week)) afterWeek(root, ctl.signal);
  // 每周第一次进计划：先走一遍每周回顾，回顾完接着排这一周（强制；关掉以后时间表这一周还是先请 TA 回顾）
  if (B.review && !empty && ui.reviewAsked !== B.review.week) {
    ui.reviewAsked = B.review.week;
    setTimeout(() => state.route === "plan" && openLoopFlow({ mode: "review" }), 350);
  }
}

export function setPlanTab(t) {
  state.planTab = t;
  if (state.route === "plan" && mounted) { mounted.scrollTop = 0; renderPlan(mounted); emit(); mounted.querySelector("[data-tab]")?.focus({ preventScroll: true }); }
}

// ---------------------------------------------------------------- 还什么都没有 ----
function welcomeHTML() {
  return `<section class="card lp-welcome">
    <span class="lp-welcome-star">${icon("star")}</span>
    <h2>定下这一年的成长计划</h2>
    <p>先选你想投入的方向，再想想一年后想过怎样的生活。</p>
    <button class="btn btn-main btn-lg" data-flow="new">${icon("chat")}选择年度方向</button>
  </section>`;
}

// ---------------------------------------------------------------- 北极星页 ----
function starHTML(B) {
  const ns = B.north_star || {};
  return `<section class="card lp-star ${ns.text ? "" : "none"} ${ns.wheel && Object.keys(ns.wheel).length ? "has-wheel" : ""}">
      <div class="lp-star-main">
        <div class="lp-star-k">${icon("star")}北极星<button class="icon-btn lp-star-edit" data-star-edit aria-label="改北极星">${icon("edit")}</button></div>
        ${ns.text ? `<h2>${esc(ns.text)}</h2>${ns.why ? `<p>${esc(ns.why)}</p>` : ""}`
          : `<h2 class="dim">还没有北极星</h2><p>它是你长期向往的生活整体的样子。和${aname()}聊几分钟，一起把它写下来。</p>
             <div class="lp-star-acts"><button class="btn btn-main btn-sm" data-flow="replan">${icon("chat")}和${aname()}一起想</button><button class="btn btn-ghost btn-sm" data-star-edit>自己写一句</button></div>`}
        ${ns.facets?.length ? `<div class="lp-facets">${ns.facets.map((x) => { const a = areaOf(x.area);
          return `<div class="lp-facet" style="--jc:${a[4]}"><span>${icon(a[3])}</span><p><small>${a[1]}</small>${esc(x.text)}</p></div>`; }).join("")}</div>` : ""}
      </div>
      ${ns.wheel && Object.keys(ns.wheel).length ? `<figure class="lp-wheel">${radarSVG(ns.wheel, { size: 168 })}<figcaption>出发时的生活轮${ns.now ? `<span>${esc(ns.now)}</span>` : ""}</figcaption></figure>` : ""}
    </section>
    <div class="lp-sec"><h3>我的愿望 <small>${B.wishes.length}</small></h3><button class="btn btn-quiet btn-sm" data-wish-add>${icon("plus")}加一个</button></div>
    <div class="lp-wishes">${B.wishes.map(wishHTML).join("") || `<div class="lp-none">还没有愿望。<button class="btn btn-sm btn-ghost" data-flow="replan">和${aname()}一起想</button></div>`}</div>
    <div class="lp-foot">
      <button class="lp-link" data-flow="replan">${icon("compass")}<span><b>重新规划</b><small>方向变了、太累了，和${aname()}重新理一遍</small></span>${icon("arrow")}</button>
      <button class="lp-link" data-go-report>${icon("report")}<span><b>蜕变报告</b><small>这段时间走过的路</small></span>${icon("arrow")}</button>
    </div>`;
}

function wishHTML(w) {
  const c = catOf(w.category);
  const ms = w.milestones;
  const cur = ms.find((m) => m.id === w.current);
  const done = ms.filter((m) => m.status === "done").length;
  const open = ui.open.has(w.id);
  const pct = w.week_total ? Math.round((w.week_done / w.week_total) * 100) : 0;
  return `<article class="card lp-wish ${open ? "open" : ""}" style="--jc:${c.color}" data-wish="${w.id}">
    <div class="lp-wish-top">
      <div class="lp-wish-t"><b>${esc(w.title)}</b><small>${esc(c.label)}</small>
        ${ms.length ? `<span class="lp-track" title="站点 ${done}/${ms.length}">${ms.map((m) => `<i class="${m.status === "done" ? "done" : m.id === w.current ? "cur" : ""}"></i>`).join("")}<em>${done}/${ms.length}</em></span>` : ""}</div>
      <div class="lp-ring" style="--p:${pct}" title="这周 ${w.week_done}/${w.week_total} 张"><span>${w.week_total ? `${w.week_done}/${w.week_total}` : "–"}</span></div>
      <button class="icon-btn" data-wish-menu="${w.id}" aria-label="调整这个愿望">${icon("edit")}</button>
    </div>
    ${cur ? `<button class="lp-now" data-toggle="${w.id}"><i></i><span><small>正在走</small><b>${esc(cur.title)}</b></span>${cur.due_day ? `<em>${md(cur.due_day)}</em>` : ""}${icon("chevron")}</button>`
      : `<button class="lp-now done" data-toggle="${w.id}"><span><small>${ms.length ? "站点都到了" : "还没有站点"}</small><b>${ms.length ? "可以加下一站了" : "给它定一个看得见的站点"}</b></span>${icon("chevron")}</button>`}
    <div class="lp-path"><div>
      ${ms.map((m) => `<div class="lp-ms ${m.status === "done" ? "done" : ""} ${m.id === w.current ? "cur" : ""}">
        <button class="lp-ms-dot" data-ms="${m.id}" data-done="${m.status === "done" ? 1 : 0}" aria-label="${m.status === "done" ? "撤销到达" : "到达这一站"}">${icon("check")}</button>
        <span><b>${esc(m.title)}</b>${m.evidence && m.evidence !== m.title ? `<small>${esc(m.evidence)}</small>` : ""}${m.due_day ? `<small>${m.status === "done" ? "到达于 " + md((m.done_at || m.due_day).slice(0, 10)) : "计划 " + md(m.due_day)}</small>` : ""}</span>
      </div>`).join("")}
      <button class="lp-ms-add" data-ms-add="${w.id}">${icon("plus")}加一站</button>
    </div></div>
  </article>`;
}

function reviewCardHTML(r) {
  return `<button class="card lp-review" data-review>
    <span class="lp-review-ic">${icon("sparkles")}</span>
    <span><small>${r.week === state.data.loop.week ? "这周快结束了" : "上周回顾"} · ${md(r.week)}–${md(r.end)}</small>
      <b>看看上周，排一排这周</b></span>
    <em>回顾 ${icon("arrow")}</em>
  </button>`;
}

// 新的一周、上周还没回顾：时间表这一周先只放回顾入口（看别的周不拦）
function gateHTML(r) {
  return `<section class="card lp-welcome lp-gate">
    <span class="lp-welcome-star">${icon("sparkles")}</span>
    <h2>新的一周，先回顾上周</h2>
    <p>上周做到 ${r.done} / ${r.total} 次。花两分钟看看什么推动了你、什么一直拖着，${aname()}再照着站点和你这周的状态，排好这一周。</p>
    <button class="btn btn-main btn-lg" data-review>${icon("sparkles")}开始回顾</button>
  </section>`;
}

// ---------------------------------------------------------------- 时间表 ----
function weekHTML() {
  const B = L();
  const cur = state.data.loop;
  const days = Array.from({ length: 7 }, (_, i) => addDays(B.week, i));
  if (!days.includes(ui.day)) ui.day = days.includes(B.today) ? B.today : days[0];
  const shown = (c) => !(c.status === "todo" && c.scheduled_day < B.today);   // 排在过去没做的：退回待安排
  const cards = B.cards.filter(shown);
  const timed = cards.filter((c) => c.start_at);
  const st = STEP();
  // 表从 6 点到 24 点；有更早的卡就往上多几行
  const H0 = Math.min(6, ...timed.map((c) => Math.floor(mins(c.start_at) / 60 / st) * st));
  const rows = Array.from({ length: Math.ceil((24 - H0) / st) }, (_, i) => H0 + i * st);
  const profile = state.data.profile;
  const focus = profile?.loop_focus_week === B.week ? profile.loop_focus : "";
  const pl = B.pool.filter((c) => !c.habit_id || c.week <= B.week);
  const pool = poolGroups(pl);
  const resting = isResting();
  const vis = isWeek() ? days : [ui.day];
  const dayCards = (d) => cards.filter((c) => c.scheduled_day === d);
  const n = pl.length;
  return `<div class="lp-wbar">
      <button class="icon-btn" data-wk="-7" aria-label="上一周">${icon("back")}</button>
      <div class="lp-wk"><b>${md(B.week)} – ${md(B.week_end)}</b><small>${B.week === cur.week ? "这周" : B.week < cur.week ? "过去的一周" : "之后"}</small></div>
      <button class="icon-btn" data-wk="7" aria-label="下一周">${icon("arrow")}</button>
      <span class="sp"></span>
      <div class="lp-mode" role="tablist" aria-label="看一天还是一周">${[["day", "日"], ["week", "周"]].map(([k, l]) =>
        `<button role="tab" data-mode="${k}" class="${(isWeek() ? "week" : "day") === k ? "on" : ""}" aria-selected="${(isWeek() ? "week" : "day") === k}">${l}</button>`).join("")}</div>
      <div class="lp-mode" role="tablist" aria-label="一格几小时">${[[2, "2 小时"], [1, "1 小时"]].map(([k, l]) =>
        `<button role="tab" data-step="${k}" class="${st === k ? "on" : ""}" aria-selected="${st === k}">${l}</button>`).join("")}</div>
      <button class="btn btn-ghost btn-sm lp-rest ${resting ? "on" : ""}" data-rest-me title="今天偷个懒：今天的卡挪到明天">${icon("moon")}<span>${resting ? "偷懒中" : "偷个懒"}</span></button>
      <button class="btn btn-main btn-sm" data-arrange ${B.week < cur.week ? "disabled" : ""}>${icon("sparkles")}<span>帮我安排</span></button>
    </div>
    ${focus && B.week === cur.week ? `<div class="lp-focus">${icon("flag")}<span>这周：${esc(focus)}</span></div>` : ""}
    ${sumHTML(cards, n)}
    <div class="lp-board">
      <div class="lp-cal">
        <div class="lp-days">${days.map((d, i) => {
          const k = cards.filter((c) => c.scheduled_day === d);
          const dn = k.filter((c) => c.status === "done").length;
          return `<button class="lp-daychip ${d === ui.day ? "on" : ""} ${d === B.today ? "today" : ""} ${d < B.today ? "past" : ""}" data-day="${d}" data-drop-day="${d}">
            <small>周${WD[i]}</small><b>${+d.slice(8)}</b><i class="${k.length ? "" : "none"}"><em style="width:${k.length ? Math.round((dn / k.length) * 100) : 0}%"></em></i></button>`;
        }).join("")}</div>
        <div class="lp-table ${isWeek() ? "w7" : "w1"} ${isWeek() && !wide() ? "tight" : ""} s${st}" style="--cols:${vis.length}">
          ${rows.map((h) => `<div class="lp-th">${hm(h * 60)}</div>${vis.map((d) => cellHTML(d, h, st, dayCards(d), B.today)).join("")}`).join("")}
        </div>
      </div>
      <aside class="lp-pool ${ui.poolOpen ? "open" : ""}" data-pool>
        <button class="lp-pool-head" data-pool-toggle><b>待安排</b><span class="lp-n">${n}</span><span class="sp"></span>
          <span class="lp-pool-hint">${n ? (wide() ? "拖到左边的时间里" : "长按拖到时间里") : ""}</span>${icon("chevron")}</button>
        <div class="lp-pool-body">
          ${pool.map((g) => poolCardHTML(g)).join("") || `<p class="lp-pool-empty">这周的卡都排好了。</p>`}
          <button class="lp-add" data-add>${icon("plus")}加一张日程卡</button>
        </div>
      </aside>
    </div>`;
}

// 这一周一条进度：做完的 / 排好的 / 还在待安排的
function sumHTML(cards, pool) {
  const done = cards.filter((c) => c.status === "done").length;
  const planned = cards.length - done;
  const all = done + planned + pool;
  if (!all) return "";
  const pc = (n) => `${(n / all) * 100}%`;
  return `<div class="lp-sum">
    <div class="lp-sum-bar"><i class="d" style="width:${pc(done)}"></i><i class="p" style="width:${pc(planned)}"></i><i class="q" style="width:${pc(pool)}"></i></div>
    <div class="lp-sum-k"><span class="d"><b>${done}</b>做完</span><span class="p"><b>${planned}</b>排好了</span><span class="q"><b>${pool}</b>待安排</span></div>
  </div>`;
}

// 表里的一格：这一天、这几个小时里开始的卡，按时间排
function cellHTML(d, h, st, list, today) {
  const a = h * 60, b = (h + st) * 60;
  const inside = list.filter((c) => c.start_at && mins(c.start_at) >= a && mins(c.start_at) < b).sort((x, y) => mins(x.start_at) - mins(y.start_at));
  const n = new Date(), nowM = n.getHours() * 60 + n.getMinutes();
  const past = d < today, now = d === today && nowM >= a && nowM < b;
  return `<div class="lp-cell ${past ? "past" : ""} ${now ? "now" : ""} ${d === today ? "today" : ""}" ${past ? "" : `data-drop-cell="${d}" data-a="${hm(a)}" data-b="${b >= 1440 ? "24:00" : hm(b)}"`}>
    ${inside.map(cardHTML).join("")}</div>`;
}

function cardHTML(c) {
  return `<button class="lp-card ${c.status === "done" ? "done" : ""}" style="--c:${colorOf(c)}" data-card="${c.id}" ${c.status === "todo" ? `data-drag="${c.id}"` : ""}
    title="${esc(c.title)} · ${c.start_at} · ${c.minutes} 分钟"><small>${c.start_at}</small><b>${esc(c.title)}</b></button>`;
}

function poolGroups(list) {
  const m = new Map();
  for (const c of list) {
    const k = c.habit_id || `${c.title}|${c.wish_id}|${c.minutes}`;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(c);
  }
  return [...m.values()];
}

function poolCardHTML(g) {
  const c = g[0];
  const w = wishOf(c.wish_id);
  const late = c.scheduled_day && c.scheduled_day < L().today;
  return `<div class="lp-pc" style="--c:${colorOf(c)}" data-card="${c.id}" data-drag="${c.id}">
    <span class="lp-pc-bar"></span>
    <span class="lp-pc-t"><b>${esc(c.title)}</b><small>${c.minutes} 分钟${w ? ` · ${esc(w.title)}` : ""}${late ? " · 上次没排上" : ""}${c.habit_id ? " · 每周" : ""}</small></span>
    ${g.length > 1 ? `<em class="lp-pc-n">×${g.length}</em>` : ""}
  </div>`;
}

// ---------------------------------------------------------------- 拖 ----
function afterWeek(root, signal) {
  bindDrag(root, signal);
  addEventListener("resize", () => renderPlan(root, { quiet: true }), { signal, once: true });
}

function bindDrag(root, signal) {
  root.addEventListener("pointerdown", (e) => {
    const el = e.target.closest("[data-drag]");
    if (!el || e.button > 0) return;
    const id = el.dataset.drag;
    const touch = e.pointerType !== "mouse";
    const sx = e.clientX, sy = e.clientY;
    let started = false, timer = 0, ghost = null, hit = null, x = sx, y = sy, raf = 0;
    const block = (ev) => { if (started) ev.preventDefault(); };
    const begin = () => {
      started = true;
      el.dataset.dragged = "1";
      navigator.vibrate?.(8);
      const r = el.getBoundingClientRect();
      ghost = el.cloneNode(true);
      ghost.classList.add("lp-ghost");
      Object.assign(ghost.style, { width: Math.min(r.width, 220) + "px", left: 0, top: 0 });
      document.body.append(ghost);
      el.classList.add("lifting");
      root.querySelector(".lp")?.classList.add("dragging");
      if (!wide()) root.querySelector(".lp-pool")?.classList.remove("open");
      move({ clientX: x, clientY: y });
    };
    const target = (px, py) => {
      const t = document.elementFromPoint(px, py);
      if (!t) return null;
      const cell = t.closest("[data-drop-cell]");
      if (cell) return { kind: "cell", el: cell, day: cell.dataset.dropCell, start: cell.dataset.a, until: cell.dataset.b };
      const chip = t.closest("[data-drop-day]");
      if (chip && !chip.classList.contains("past")) return { kind: "day", el: chip, day: chip.dataset.dropDay };
      // 放回待安排只在电脑上能拖（右边那一栏）；手机上待安排是底部抽屉，拖到屏幕下边很容易误放回去，改在卡片详情里点
      const pool = wide() && t.closest("[data-pool]");
      if (pool) return { kind: "pool", el: pool };
      return null;
    };
    const paint = () => {
      raf = 0;
      ghost.style.transform = `translate(${x - 20}px, ${y - 18}px) rotate(-2deg)`;
      root.querySelectorAll(".drop-on").forEach((n) => n.classList.remove("drop-on"));
      root.querySelector(".lp-drop")?.remove();
      if (!hit) return;
      hit.el.classList.add("drop-on");
      if (hit.kind === "cell") hit.el.insertAdjacentHTML("beforeend", `<i class="lp-drop"><span>${hit.start}–${hit.until}</span></i>`);
      // 拖到边上自动滚
      if (y > innerHeight - 90) root.scrollBy(0, 12); else if (y < 120) root.scrollBy(0, -12);
    };
    function move(ev) {
      x = ev.clientX; y = ev.clientY;
      if (!started) {
        const far = Math.hypot(x - sx, y - sy);
        if (touch) { if (far > 10) stop(); return; }
        if (far > 5) begin();
        return;
      }
      hit = target(x, y);
      if (!raf) raf = requestAnimationFrame(paint);
    }
    function stop() {
      clearTimeout(timer);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", stop);
      document.removeEventListener("touchmove", block);
      cancelAnimationFrame(raf);
      ghost?.remove();
      el.classList.remove("lifting");
      root.querySelector(".lp")?.classList.remove("dragging");
      root.querySelectorAll(".drop-on").forEach((n) => n.classList.remove("drop-on"));
      root.querySelector(".lp-drop")?.remove();
      setTimeout(() => delete el.dataset.dragged, 50);
    }
    function up() {
      const h = started ? hit : null;
      stop();
      if (!h) return;
      const c = findCard(id);
      if (h.kind === "pool") {
        if (c?.scheduled_day) {
          const back = { day: c.scheduled_day, start: c.start_at };
          send("unplace", { id }).then((o) => o && undoToast("放回待安排了", () => send("place", { id, ...back })));
        }
        return;
      }
      if (h.kind === "day") ui.day = h.day;
      send("place", { id, day: h.day, start: h.kind === "cell" ? h.start : "", until: h.kind === "cell" ? h.until : "" }, "", { pop: true });
    }
    if (touch) timer = setTimeout(begin, 280);
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", stop);
    document.addEventListener("touchmove", block, { passive: false });
  }, { signal });
  root.addEventListener("contextmenu", (e) => { if (e.target.closest("[data-drag]")) e.preventDefault(); }, { signal });
}

const findCard = (id) => { const B = L(); return [...B.cards, ...B.pool, ...(state.data.loop.cards || [])].find((c) => c.id === id); };

async function send(action, body = {}, msg = "", { pop = false } = {}) {
  try {
    const out = await api.loop(action, { ...body, week: L().week });
    if (out.loop_view && out.loop_view.week === L()?.week) {
      ui.view = out.loop_view.week === out.loop.week ? null : out.loop_view;
    }
    setData(out);
    if (out.xp) { const n = xpNote(out.xp); toast(msg || ("做完了" + (n ? " " + n : "")), "", "check"); }
    else if (msg) toast(msg, "", "check");
    if (pop && body.id) requestAnimationFrame(() => mounted?.querySelector(`.lp-card[data-card="${body.id}"]`)?.classList.add("pop"));
    return out;
  } catch (e) { toast(e.message, "err"); return null; }
}
async function goWeek(n) {
  const week = addDays(L().week, n);
  const { signal } = ctl;
  const buttons = mounted.querySelectorAll("[data-wk]");
  for (const button of buttons) button.disabled = true;
  try {
    const view = await get(`/api/loop?week=${week}`);
    if (signal.aborted) return;
    ui.view = view.week === state.data.loop.week ? null : view;
    ui.day = ui.view ? view.week : view.today;
    renderPlan(mounted, { quiet: true });
  } catch (e) {
    if (!signal.aborted) toast(e.message, "err");
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

// ---------------------------------------------------------------- 点 ----
function onClick(e, root) {
  const t = e.target;
  const q = (s) => t.closest(s);
  let b;
  if ((b = q("[data-tab]"))) return setPlanTab(b.dataset.tab);
  if ((b = q("[data-flow]"))) return openLoopFlow({ mode: b.dataset.flow });
  if (q("[data-star-edit]")) return starSheet();
  if (q("[data-go-report]")) return go("report");
  if (q("[data-review]")) return openLoopFlow({ mode: "review" });
  if ((b = q("[data-toggle]"))) {
    const id = b.dataset.toggle;
    ui.open.has(id) ? ui.open.delete(id) : ui.open.add(id);
    return b.closest(".lp-wish").classList.toggle("open", ui.open.has(id));
  }
  if ((b = q("[data-ms]"))) return msToggle(b);
  if ((b = q("[data-ms-add]"))) return msAdd(b.dataset.msAdd);
  if ((b = q("[data-wish-menu]"))) return wishMenu(wishOf(b.dataset.wishMenu));
  if (q("[data-wish-add]")) return wishAdd();
  if ((b = q("[data-wk]"))) return goWeek(+b.dataset.wk);
  if ((b = q("[data-step]"))) { ui.step = +b.dataset.step; localStorage.setItem("xb.lp.step", ui.step); return renderPlan(root, { quiet: true }); }
  if ((b = q("[data-mode]"))) { ui.mode = b.dataset.mode; localStorage.setItem("xb.lp.mode", ui.mode); return renderPlan(root, { quiet: true }); }
  if ((b = q(".lp-daychip"))) {      // 周视图里点某一天：切到那一天看细节
    ui.day = b.dataset.day;
    if (isWeek() && !wide()) { ui.mode = "day"; localStorage.setItem("xb.lp.mode", "day"); }
    if (!isWeek()) renderPlan(root, { quiet: true });
    return;
  }
  if (q("[data-pool-toggle]")) { ui.poolOpen = !ui.poolOpen; return root.querySelector(".lp-pool").classList.toggle("open", ui.poolOpen); }
  if (q("[data-add]")) return addSheet();
  if (q("[data-arrange]")) return arrange();
  if (q("[data-rest-me]")) return openLazy();
  if ((b = q("[data-card]"))) { if (b.dataset.dragged) return; const c = findCard(b.dataset.card); if (c) cardSheet(c); }
}

async function arrange() {
  const B = L();
  if (!B.pool.length) return toast("没有待安排的卡了");
  const out = await send("arrange", { week: B.week });
  if (!out) return;
  const ids = out.placed || [];
  if (!ids.length) return toast("这周剩下的时段排不下了，可以自己拖一拖");
  undoToast(`排好了 ${ids.length} 张，照你精力好的时段`, () => send("unarrange", { ids }, "放回待安排了"));
}

function undoToast(msg, onUndo) {
  let wrap = document.querySelector(".toast-wrap");
  if (!wrap) { wrap = h("div", { class: "toast-wrap" }); document.body.append(wrap); }
  const btn = h("button", { class: "lp-undo" }, "撤销");
  const el = h("div", { class: "toast" }, h("span", { class: "toast-ic", html: icon("sparkles") }), h("span", {}, msg), btn);
  btn.addEventListener("click", () => { el.remove(); onUndo(); });
  wrap.append(el);
  setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 320); }, 5000);
}

// ---------------------------------------------------------------- 卡的详情 ----
function cardSheet(c) {
  const w = wishOf(c.wish_id), m = msOf(c.milestone_id);
  const B = L();
  const when = c.scheduled_day ? `${c.scheduled_day === B.today ? "今天" : "周" + WD[wdOf(c.scheduled_day)] + " " + md(c.scheduled_day)}${c.start_at ? " " + c.start_at : ""}` : "还没排";
  const body = h("div", { class: "lp-cs" });
  const optionButtons = (items) => items.map((v) => `<button class="chip" data-st="${esc(v)}">${esc(v)}</button>`).join("");
  const starterContext = { title: c.title, minutes: c.minutes, wish: w?.title || "", milestone: m?.title || "" };
  const draw = (starters = null) => {
    body.innerHTML = `
      <div class="lp-cs-tags">${w ? `<span class="pill" style="--c:${catOf(w.category).color}">${esc(w.title)}</span>` : ""}${m ? `<span class="pill soft">${icon("flag")}${esc(m.title)}</span>` : ""}</div>
      <div class="lp-cs-meta">${icon("clock")}${when} · ${c.minutes} 分钟${c.habit_id ? " · 每周重复" : ""}</div>
      ${c.status === "done" && m && w?.current === m.id ? `<div class="lp-starter"><small>这一站 · ${esc(m.title)}</small><p>${esc(m.evidence || "回想刚做完的这件事，你觉得这一站已经到了吗？")}</p><button class="btn btn-ghost btn-sm" data-a="reach">${icon("flag")}我做到这一站了</button></div>` : ""}
      <div class="lp-starter">
        <small>启动小步</small>
        ${c.starter ? `<p>${esc(c.starter)}</p>` : `<p class="dim">开始这件事的第一个动作，越小越好。</p>`}
        ${starters ? `<div class="lp-st-opts">${optionButtons(starters)}</div>` : ""}
        <div class="lp-starter-acts">
          ${c.status === "todo" && !starters ? `<button class="btn btn-quiet btn-sm" data-st-gen>${icon("sparkles")}${c.starter ? "换一个" : `让${aname()}想一个`}</button>` : ""}
          ${c.status === "todo" ? `<button class="btn btn-ghost btn-sm" data-kick>${icon("bolt")}两分钟启动</button>` : ""}
        </div>
      </div>
      <div class="lp-cs-row">
        ${c.status === "todo" && c.scheduled_day ? `<button class="lp-cs-a" data-a="copy">${icon("calendar")}<span>复制到…</span></button>` : ""}
        ${c.status === "todo" ? `<button class="lp-cs-a" data-a="dup">${icon("plus")}<span>再来一张</span></button>` : ""}
        ${c.status === "todo" && c.scheduled_day ? `<button class="lp-cs-a" data-a="unplace">${icon("box")}<span>放回待安排</span></button>` : ""}
        ${c.status === "todo" ? `<button class="lp-cs-a" data-a="edit">${icon("edit")}<span>改一改</span></button>
        <button class="lp-cs-a" data-a="remove">${icon("trash")}<span>删掉</span></button>` : ""}
      </div>`;
  };
  draw();
  const s = sheet({
    title: c.title, sticker: "flag", body,
    footer: c.status === "done"
      ? [h("button", { class: "btn btn-ghost", onclick: () => { s.close(); send("undone", { id: c.id }, "撤销了"); } }, "撤销完成")]
      : [h("button", { class: "btn btn-good", html: icon("check") + "做完了", onclick: (e) => { burstAt?.(e.currentTarget); s.close(); send("done", { id: c.id }); } })],
  });
  body.addEventListener("click", async (e) => {
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (a === "reach") { if (await send("milestone", { id: m.id, done: true }, "到达这一站了")) s.close(); return; }
    if (a === "copy") { s.close(); return copySheet(c); }
    if (a === "dup") { s.close(); return send("dup", { id: c.id }, "又加了一张，在待安排里"); }
    if (a === "unplace") { s.close(); return send("unplace", { id: c.id }, "放回待安排了"); }
    if (a === "edit") { s.close(); return addSheet(c); }
    if (a === "remove") {
      s.close();
      if (c.habit_id) return habitRemove(c);
      if (await confirmSheet("删掉这张卡？", `「${c.title}」会从计划里拿掉。`, "删掉", "trash")) send("remove", { id: c.id }, "删掉了");
      return;
    }
    if (e.target.closest("[data-kick]")) { s.close(); return openKick({ task: c.starter || c.title, stepId: c.id }); }
    const st = e.target.closest("[data-st]");
    if (st) {
      const value = st.dataset.st;
      body.inert = true;
      try {
        if (await send("edit", { id: c.id, patch: { starter: value } })) { c.starter = value; draw(); }
      } finally { body.inert = false; }
      return;
    }
    if (e.target.closest("[data-st-gen]")) {
      const btn = e.target.closest("[data-st-gen]");
      btn.disabled = true; btn.innerHTML = `${icon("sparkles")}在想…`;
      try {
        const out = await api.loopflow("gen", { stage: "starter", ctx: starterContext });
        if (!body.isConnected) return;
        let items = out.options;
        draw(items);
        const host = body.querySelector(".lp-starter"), options = host.querySelector(".lp-st-opts");
        planConversation(host, "比如：现在坐在公交车上，换个能当场做的小步。", async (note) => {
          const reply = await api.loopflow("gen", { stage: "starter", ctx: { ...starterContext, draft: { options: items }, ...note } });
          const before = items;
          const display = (values) => { items = values; options.innerHTML = optionButtons(values); };
          return { reply: reply.reply, apply() {
            if (!reply.options.length) return null;
            display(reply.options);
            return () => display(before);
          } };
        }, () => host.isConnected, () => [options, ...s.panel.querySelectorAll("footer button, [data-a], [data-kick]")]);
      } catch (err) { toast(err.message, "err"); draw(); }
    }
  });
}

async function habitRemove(c) {
  const body = h("div", { class: "lp-rows" });
  body.innerHTML = `<p class="lp-sub">「${esc(c.title)}」是每周都会发的卡。</p>
    <button class="rowc" data-v="one">${icon("minus")}<span><b>只删这一张</b><small>这周少做一次，下周照常</small></span></button>
    <button class="rowc" data-v="all">${icon("close")}<span><b>以后不用再发了</b><small>这周还没做的也一起拿掉，做过的记录都在</small></span></button>`;
  const s = sheet({ title: "删掉这张卡", sticker: "trash", body });
  body.addEventListener("click", (e) => {
    const v = e.target.closest("[data-v]")?.dataset.v;
    if (!v) return;
    s.close();
    v === "one" ? send("remove", { id: c.id }, "删掉了") : send("stop_habit", { id: c.id }, "以后不再发这张卡了");
  });
}

function copySheet(c) {
  const B = L();
  const days = Array.from({ length: 7 }, (_, i) => addDays(B.week, i)).filter((d) => d >= B.today && d !== c.scheduled_day);
  const pick = new Set();
  const body = h("div", {});
  body.innerHTML = `<p class="lp-sub">复制到这周的哪几天？${c.start_at ? `尽量都放在 ${c.start_at}；那个时间有别的事，就往后找最近的空位。` : ""}</p>
    <div class="lp-pick">${days.map((d) => `<button class="lp-pk" data-d="${d}"><small>周${WD[wdOf(d)]}</small><b>${+d.slice(8)}</b></button>`).join("") || "<p>这周没有剩下的日子了。</p>"}</div>`;
  const ok = h("button", { class: "btn btn-main", disabled: true }, "复制");
  body.addEventListener("click", (e) => {
    const b = e.target.closest("[data-d]");
    if (!b) return;
    pick.has(b.dataset.d) ? pick.delete(b.dataset.d) : pick.add(b.dataset.d);
    b.classList.toggle("on");
    ok.disabled = !pick.size;
    ok.textContent = pick.size ? `复制到 ${pick.size} 天` : "复制";
  });
  ok.addEventListener("click", async () => {
    s.close();
    const out = await send("copy", { id: c.id, days: [...pick] });
    if (out?.copied) toast(`复制了 ${out.copied.made} 张${out.copied.loose ? `，${out.copied.loose} 张那个时间有事，挪到了后面的空位` : ""}`, "", "check");
  });
  const s = sheet({ title: `复制「${c.title}」`, sticker: "calendar", body, footer: [ok] });
}

// ---------------------------------------------------------------- 加卡 / 改卡 ----
function addSheet(card = null) {
  const B = state.data.loop;
  const ws = B.wishes;
  const f = card ? { title: card.title, wish_id: card.wish_id, milestone_id: card.milestone_id, minutes: card.minutes, starter: card.starter || "", count: 1, weekly: false }
    : { title: "", wish_id: "", milestone_id: "", minutes: 30, starter: "", count: 1, weekly: false };   // 默认只是一个日程，不用挂愿望
  const body = h("div", { class: "lp-form" });
  const draw = () => {
    const w = ws.find((x) => x.id === f.wish_id);
    body.innerHTML = `
      <label class="field"><span>要做什么</span><input data-f="title" maxlength="40" placeholder="一件放进日程表的事，比如：跑步 3 公里、瑜伽课" value="${esc(f.title)}"></label>
      ${ws.length ? `<div class="lp-f"><span>属于哪个愿望（可以不选）</span><div class="lp-chips"><button class="chip ${!f.wish_id ? "on" : ""}" data-w="-">只是日程</button>${ws.map((x) => `<button class="chip ${x.id === f.wish_id ? "on" : ""}" data-w="${x.id}">${esc(x.title)}</button>`).join("")}</div></div>` : ""}
      ${w?.milestones.length ? `<div class="lp-f"><span>朝哪一站</span><div class="lp-chips">${w.milestones.filter((m) => m.status !== "done").map((m) => `<button class="chip ${m.id === f.milestone_id ? "on" : ""}" data-m="${m.id}">${esc(m.title)}</button>`).join("")}</div></div>` : ""}
      <div class="lp-f"><span>一次多久</span><div class="lp-chips">${[10, 20, 30, 45, 60, 90].map((n) => `<button class="chip ${n === f.minutes ? "on" : ""}" data-min="${n}">${n} 分钟</button>`).join("")}</div></div>
      ${card ? "" : `<div class="lp-f lp-cnt"><span>这周几次</span>
        <div class="lp-step"><button data-cnt="-1" aria-label="少一次">${icon("minus")}</button><b>${f.count}</b><button data-cnt="1" aria-label="多一次">${icon("plus")}</button></div>
        <button class="lp-toggle ${f.weekly ? "on" : ""}" data-weekly role="switch" aria-checked="${f.weekly}"><i></i>每周都做</button></div>
        <p class="lp-hint">${f.weekly ? `每周一自动发 ${f.count} 张，你自己拖进时间表。` : f.count > 1 ? `会放 ${f.count} 张到待安排里。` : "放进待安排，拖到时间表上就排好了。"}</p>`}
      <label class="field"><span>启动小步（可以不写）</span><input data-f="starter" maxlength="60" placeholder="开始的第一个动作，比如：把跑鞋放到门口" value="${esc(f.starter)}"></label>`;
  };
  draw();
  body.addEventListener("input", (e) => { const k = e.target.dataset.f; if (k) f[k] = e.target.value; });
  body.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.w) { f.wish_id = b.dataset.w === "-" ? "" : b.dataset.w; f.milestone_id = ws.find((x) => x.id === f.wish_id)?.current || ""; }
    else if (b.dataset.m) f.milestone_id = f.milestone_id === b.dataset.m ? "" : b.dataset.m;
    else if (b.dataset.min) f.minutes = +b.dataset.min;
    else if (b.dataset.cnt) f.count = Math.max(1, Math.min(7, f.count + +b.dataset.cnt));
    else if (b.hasAttribute("data-weekly")) f.weekly = !f.weekly;
    else return;
    draw();
  });
  const ok = h("button", { class: "btn btn-main" }, card ? "存好" : "加上");
  ok.addEventListener("click", async () => {
    if (!f.title.trim()) return toast("写一下要做什么", "err");
    ok.disabled = true;
    const out = card
      ? await send("edit", { id: card.id, patch: { title: f.title, minutes: f.minutes, starter: f.starter, wish_id: f.wish_id, milestone_id: f.milestone_id } }, "改好了")
      : await send("add", { ...f }, f.weekly ? `每周 ${f.count} 张，这周的已经在待安排里` : "放进待安排了");
    if (out) { s.close(); if (!card && !wide()) { ui.poolOpen = true; } }
    else ok.disabled = false;
  });
  const s = sheet({ title: card ? "改一改" : "加一张日程卡", sticker: "plus", body, footer: [ok] });
  setTimeout(() => body.querySelector("input")?.focus(), 60);
}

// ---------------------------------------------------------------- 北极星 · 愿望 · 里程碑 ----
function starSheet() {
  const ns = state.data.loop.north_star || {};
  const body = h("div", { class: "lp-form" });
  body.innerHTML = `<p class="lp-sub">北极星是你长期向往的生活，一般很少改。想大改，可以和${aname()}一起重新规划。</p>
    <label class="field"><span>一句话</span><textarea data-t maxlength="40" rows="2" placeholder="比如：有精神地生活，做出自己的小作品">${esc(ns.text || "")}</textarea></label>`;
  const ok = h("button", { class: "btn btn-main" }, "存好");
  ok.addEventListener("click", async () => {
    const text = body.querySelector("[data-t]").value.trim();
    if (!text) return toast("写一句你向往的样子", "err");
    if (await send("star", { text, why: text === ns.text ? ns.why : "" }, "北极星定好了")) s.close();
  });
  const s = sheet({ title: "北极星", sticker: "star", body,
    footer: [h("button", { class: "btn btn-ghost", onclick: () => { s.close(); openLoopFlow({ mode: "replan" }); } }, "重新规划"), ok] });
  setTimeout(() => body.querySelector("textarea")?.focus(), 60);
}

async function msToggle(b) {
  const id = b.dataset.ms, done = b.dataset.done === "1";
  if (!done) burstAt?.(b);
  await send("milestone", { id, done: !done }, done ? "撤销了" : "到达这一站了");
}

function msAdd(wid) {
  const body = h("div", { class: "lp-form" });
  body.innerHTML = `<label class="field"><span>下一站是什么</span><input data-t maxlength="30" placeholder="比如：连续跑完 5 公里、通过钢琴四级"></label>
    <label class="field"><span>怎样算到了（选填）</span><input data-e maxlength="80" placeholder="比如，不看谱也能弹完前八小节"></label>
    <label class="field"><span>大概什么时候（可以不填）</span><input data-d type="date" min="${state.data.loop.today}"></label>`;
  const ok = h("button", { class: "btn btn-main" }, "加上");
  ok.addEventListener("click", async () => {
    const title = body.querySelector("[data-t]").value.trim();
    if (!title) return toast("写一下这一站是什么", "err");
    try { setData(await api.milestone("add", { wish_id: wid, title, evidence: body.querySelector("[data-e]").value.trim(), due_day: body.querySelector("[data-d]").value || "" })); s.close(); toast("加好了", "", "flag"); }
    catch (e) { toast(e.message, "err"); }
  });
  const s = sheet({ title: "加一站", sticker: "flag", body, footer: [ok] });
  setTimeout(() => body.querySelector("input")?.focus(), 60);
}

function wishMenu(w) {
  if (!w) return;
  const body = h("div", { class: "lp-rows" });
  body.innerHTML = `
    <button class="rowc" data-v="rename">${icon("edit")}<span><b>改个名字</b></span></button>
    <button class="rowc" data-v="talk">${icon("chat")}<span><b>和${aname()}聊聊怎么调</b><small>站点、节奏、这周做什么，说一句就行</small></span></button>
    <button class="rowc" data-v="archive">${icon("box")}<span><b>先收起来</b><small>记录都在，随时能找回</small></span></button>`;
  const s = sheet({ title: w.title, sticker: catOf(w.category).icon, body });
  body.addEventListener("click", async (e) => {
    const v = e.target.closest("[data-v]")?.dataset.v;
    if (!v) return;
    s.close();
    if (v === "talk") { state.composerDraft = `我想调整一下「${w.title}」：`; return go("chat"); }
    if (v === "archive") {
      if (!(await confirmSheet("收起这个愿望？", `「${w.title}」的站点和卡都先放一边，以后可以在重新规划里找回。`, "收起", "box"))) return;
      try { setData(await api.wish("edit", { id: w.id, archived: true })); toast("收起来了"); } catch (err) { toast(err.message, "err"); }
      return;
    }
    const b2 = h("div", { class: "lp-form" });
    b2.innerHTML = `<label class="field"><span>愿望</span><input data-t maxlength="30" value="${esc(w.title)}"></label>`;
    const ok = h("button", { class: "btn btn-main" }, "存好");
    ok.addEventListener("click", async () => {
      const t = b2.querySelector("[data-t]").value.trim();
      if (!t) return;
      try { setData(await api.wish("edit", { id: w.id, title: t })); s2.close(); } catch (err) { toast(err.message, "err"); }
    });
    const s2 = sheet({ title: "改个名字", sticker: "edit", body: b2, footer: [ok] });
  });
}

function wishAdd() {
  const body = h("div", { class: "lp-form" });
  let cat = "";
  body.innerHTML = `<label class="field"><span>想实现的一个改变</span><input data-t maxlength="30" placeholder="比如：练出好身材、把钢琴练起来"></label>
    <div class="lp-f"><span>大概属于</span><div class="lp-chips">${Object.entries(CATS).map(([k, c]) => `<button class="chip" data-c="${k}">${c.label}</button>`).join("")}</div></div>
    <p class="lp-hint">加好以后给它定一站，再加几张这周的卡。想让${aname()}帮你一起拆，可以用「重新规划」。</p>`;
  body.addEventListener("click", (e) => {
    const b = e.target.closest("[data-c]");
    if (!b) return;
    cat = b.dataset.c;
    body.querySelectorAll("[data-c]").forEach((x) => x.classList.toggle("on", x === b));
  });
  const ok = h("button", { class: "btn btn-main" }, "加上");
  ok.addEventListener("click", async () => {
    const title = body.querySelector("[data-t]").value.trim();
    if (!title) return toast("写一下这个愿望", "err");
    try { const out = await api.wish("add", { title, category: cat }); setData(out); s.close(); toast("加好了", "", "sprout"); }
    catch (e) { toast(e.message, "err"); }
  });
  const s = sheet({ title: "加一个愿望", sticker: "sprout", body, footer: [ok] });
  setTimeout(() => body.querySelector("input")?.focus(), 60);
}
