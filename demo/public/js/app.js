// 应用外壳：图标轨 / 主区 / 小光面板；主题与小光颜色；路由。
import { api } from "./api.js";
import { state, setData, go, subscribe, aname } from "./store.js";
import { esc, icon, tile, toast, sheet, h, fmtDay } from "./ui.js";
import { countUp, burstAt, flyGain } from "./fx.js";
import { applyTheme, agentColor, lookOf, THEMES, AGENT_COLORS, themeOf } from "./theme.js";
import { mountBall, setAgentColor, setAgentLook, agentMini, MOOD_TEXT, celebrate } from "./ball.js";
import { townSVG, napSVG, townHint, affordable, COIN_SVG } from "./town.js";
import { catOf } from "./journey.js";
import { renderGate } from "./views/gate.js";
import { openNameSheet } from "./look.js";
import { openLoopFlow } from "./loopflow.js";
import { renderOnboarding } from "./views/onboarding.js";
import { takeCarry, dropCarry } from "./views/trial.js";
import { renderChat } from "./views/chat.js";
import { renderPlan, setPlanTab, planTab } from "./views/plan.js";
import { renderTown } from "./views/town.js";
import { renderMoments } from "./views/moments.js";
import { renderIdeas } from "./views/ideas.js";
import { renderAcademy, renderArticle } from "./views/academy.js";
import { renderReport } from "./views/report.js";
import { renderSpace } from "./views/space.js";
import { shouldSplash, showSplash } from "./views/splash.js";
import { isResting, openLazy } from "./rest.js";
import { routinesHTML, bindRoutines, startPulse } from "./tasks.js";
import { timelineHTML, nowIso } from "./timeline.js";
import { openRules } from "./rules.js";
import { syncPush } from "./push.js";

const NAV = [
  [["chat", "对话", "chat"], ["plan", "蜕变计划", "flag"], ["moments", "瞬间", "camera"], ["town", "我的小镇", "home"]],
  [["ideas", "点子", "bulb"], ["academy", "心灵学堂", "book"]],
];
const TITLES = { chat: "对话", plan: "蜕变计划", moments: "瞬间", town: "我的小镇", ideas: "点子",
  academy: "心灵学堂", article: "心灵学堂", report: "蜕变报告", space: "我的空间" };
const VIEWS = { chat: renderChat, plan: renderPlan, moments: renderMoments, town: renderTown, ideas: renderIdeas,
  academy: renderAcademy, article: renderArticle, report: renderReport, space: renderSpace };
const ALIAS = { growth: "town", goodnews: "moments" };   // 旧链接：成长进化 → 我的小镇；好消息 → 瞬间
const routeOf = (h) => ALIAS[h] || h;
// 每日任务的图标（点一下去哪儿做由后端的 go 决定）
const DAILY_TILE = { today0: ["calendar", "var(--c-sky)"], allday: ["checkc", "var(--c-mint)"], act: ["flag", "var(--c-orange)"], act3: ["flag", "var(--c-orange)"], wish2: ["compass", "var(--c-orange)"], habit2: ["clock", "var(--c-mint)"],
  moment: ["camera", "var(--c-pink)"], record2: ["camera", "var(--c-pink)"],
  pick: ["wind", "var(--c-mint)"], practice: ["wind", "var(--c-mint)"], read: ["book", "var(--c-coral)"], plan: ["plus", "var(--c-sky)"] };

let root;
let drawnRoute = "";

export function mount(el) {
  root = el;
  applyTheme();
  window.addEventListener("hashchange", () => {
    const r = routeOf(location.hash.slice(1) || "chat");
    if (VIEWS[r] && r !== state.route) go(r);
  });
  window.addEventListener("xg:enter", boot);
  window.addEventListener("xg:redraw", () => drawView());
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible" || !state.ready) return;
    try {
      const before = state.data?.inbox?.length || 0;
      const data = await api.bootstrap();
      setData(data);
      if ((data.inbox?.length || 0) > before) toast("" + aname() + "给你留了一句话");
    } catch {}
  });
  subscribe(() => {
    if (!state.ready || !root.querySelector(".app")) return;
    applyProfileLook();
    if (state.route !== drawnRoute) drawView();
    else { drawRail(); drawTop(); drawPanel(); }
  });
  boot();
}

function applyProfileLook() {
  const p = state.data?.profile;
  if (!p) return;
  applyTheme(p.theme);
  setAgentLook(lookOf(p));
}

async function boot({ detail } = {}) {
  state.ready = false;
  const r = detail?.startPlan ? "plan" : routeOf(location.hash.slice(1));
  if (detail?.startPlan) history.replaceState(null, "", "#plan");
  state.route = VIEWS[r] && r !== "article" ? r : "chat";
  try {
    const me = await api.me();
    if (!me.user) {
      setAgentLook(lookOf(null));
      root.innerHTML = "";
      renderGate(root);
      let was = "";
      try { was = sessionStorage.getItem("xg_expired") || ""; sessionStorage.removeItem("xg_expired"); } catch {}
      if (was) toast("登录过期了，重新登录一下就好");     // 用着用着被送回登录页：说一声为什么（api.js 的 sessionExpired）
      return;
    }
    try { sessionStorage.removeItem("xg_expired"); } catch {}
    state.user = me.user;
    const data = await api.bootstrap();
    setData(data, { silent: true });
    applyProfileLook();
    if (!data.profile?.onboarded) {
      root.innerHTML = "";
      renderOnboarding(root);
      return;
    }
    // 已有账号的人在首页体验完再登录：把那一小步和记住的话补进来
    const carry = takeCarry();
    if (carry) {
      dropCarry();
      try {
        await api.step("add", { title: carry.step, why: carry.why });
        for (const text of carry.remember || []) await api.memory("add", { text });
        setData(await api.bootstrap(), { silent: true });
        toast(`「${carry.step}」放进今天的计划了`);
      } catch {}
    }
    state.ready = true;
    const splash = !detail?.startPlan && shouldSplash();   // 每次打开 App 先见到小光（看的是进来时的地址，要在画外壳之前判断）
    drawShell();
    if (splash) showSplash();
    if (detail?.startPlan) openLoopFlow({ mode: state.data?.loop?.wishes?.length ? "replan" : "new", opening: detail.opening });
    // 到点的提醒：页面开着就 30 秒问一次；在对话页时把新消息画出来
    startPulse(() => { if (state.route === "chat") drawView(); });
    syncPush();
  } catch (e) {
    root.innerHTML = `<div class="empty" style="padding-top:20vh"><div class="nap">${napSVG()}</div>
      <h3>没连上</h3><p>${esc(e?.message || "加载失败")}</p><button class="btn btn-main" onclick="location.reload()">再试一次</button></div>`;
  }
}

function panelWanted() {
  const saved = localStorage.getItem("xg-panel");
  return saved ? saved === "1" : innerWidth >= 1280;
}

function drawShell() {
  root.innerHTML = `
    <div class="app ${panelWanted() ? "panel-open" : ""}">
      <nav class="rail" aria-label="主导航"></nav>
      <main class="main"><header class="topbar"></header><div class="view"></div></main>
      <aside class="panel" aria-label="${aname()}"></aside>
      <div class="m-scrim"></div>
      <nav class="m-drawer" aria-label="菜单"></nav>
    </div>`;
  root.querySelector(".m-scrim").addEventListener("click", () => toggleDrawer(false));
  drawView();
}

export function togglePanel(force) {
  const app = root.querySelector(".app");
  const on = force ?? !app.classList.contains("panel-open");
  app.classList.toggle("panel-open", on);
  if (on) cheerPick = null;
  localStorage.setItem("xg-panel", on ? "1" : "0");
  drawPanel(true);
  drawTop();
  window.dispatchEvent(new CustomEvent("xg:panel", { detail: on }));
}
// ---------------------------------------------------------------- 手机：抽屉菜单（参考 Muse） ----
export function toggleDrawer(on) {
  const app = root.querySelector(".app");
  if (!app) return;
  if (on) drawDrawer();
  app.classList.toggle("drawer-open", on);
}

function drawDrawer() {
  const dr = root.querySelector(".m-drawer");
  if (!dr) return;
  const d = state.data || {};
  const p = d.profile || {};
  const name = p.nickname || state.user?.username || "我";
  const item = (id, label, ic, extra = "") => `<button class="md-item ${state.route === id ? "on" : ""}" data-nav="${id}">${icon(ic)}<span>${label}</span>${extra}</button>`;
  dr.innerHTML = `
    <div class="md-head"><span class="md-logo">${agentMini()}</span><b>显伴</b><span class="sp"></span>
      <button class="icon-btn" data-md-close aria-label="关闭菜单">${icon("close")}</button></div>
    <div class="md-scroll">
      <div class="md-sec">页面</div>
      ${NAV.flat().map(([id, label, ic]) => item(id, label, ic)).join("")}
    </div>
    <div class="md-foot">
      <button class="md-me ${state.route === "space" ? "on" : ""}" data-act="account"><span class="me-av">${esc(name.slice(0, 1))}</span><span>${esc(name)}</span><small>我的空间</small>${icon("arrow")}</button>
    </div>`;
  const close = () => toggleDrawer(false);
  dr.querySelector("[data-md-close]").addEventListener("click", close);
  dr.querySelectorAll("[data-nav]").forEach((b) => b.addEventListener("click", () => { close(); go(b.dataset.nav); }));
  dr.querySelector("[data-act=account]").addEventListener("click", () => { close(); go("space"); });
}

export const panelOpen = () => !!root?.querySelector(".app.panel-open") && innerWidth > 1180;

// ---------------------------------------------------------------- 图标轨 ----
function drawRail() {
  const rail = root.querySelector(".rail");
  if (!rail) return;
  const d = state.data || {};
  // 金币够盖一种还没盖过的建筑时，小镇那一格轻轻亮一下
  const canBuild = d.town && affordable(d.town, d.growth?.coins || 0).some((c) => !d.town.items.some((i) => i.kind === c.id));
  const dot = {
    chat: (d.inbox || []).length,
    plan: (d.steps || []).filter((s) => s.status === "todo").length,
    space: (d.memories || []).filter((m) => m.status === "guess").length,
  };
  rail.innerHTML = `
    <div class="logo" title="显伴">${agentMini()}</div>
    ${NAV.map((grp, i) => `${i ? '<div class="nav-sep"></div>' : ""}${grp.map(([id, label, ic], j) => {
      const on = state.route === id || (id === "academy" && state.route === "article");
      const badge = dot[id] ? `<span class="dot">${dot[id]}</span>` : id === "town" && canBuild ? '<span class="dot soft"></span>' : "";
      // 手机底栏只放五个：对话、计划、瞬间、点子、我的空间（小镇从顶栏的金币和菜单进）
      const mHide = (i && j) || id === "town" ? "m-more" : "";
      return `<button class="nav-item ${on ? "active" : ""} ${mHide}" data-nav="${id}" aria-label="${label}">${icon(ic)}${badge}<span class="lbl">${label}</span></button>`;
    }).join("")}`).join("")}
    ${state.route === "plan" ? [["exit", "退出", "back"], ["star", "北极星", "star"], ["week", "时间表", "calendar"]].map(([k, l, ic]) =>
      `<button class="nav-item lp-only ${k !== "exit" && planTab() === k ? "active" : ""}" data-lp="${k}" aria-label="${l}">${icon(ic)}<span class="lbl">${l}</span></button>`).join("") : ""}
    <button class="nav-item m-only ${state.route === "space" ? "active" : ""}" data-nav="space" aria-label="我的空间">${icon("user")}${dot.space ? `<span class="dot">${dot.space}</span>` : ""}<span class="lbl">我的空间</span></button>
    <div class="spacer"></div>
    <button class="me-av ${state.route === "space" ? "active" : ""}" data-act="account" title="我的空间" aria-label="我的空间">${esc((d.profile?.nickname || state.user?.username || "我").slice(0, 1))}</button>`;
  rail.classList.toggle("loop-mode", state.route === "plan");   // 手机：蜕变计划里底栏换成 退出 / 北极星 / 时间表
  rail.querySelectorAll("[data-lp]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.lp === "exit") return go("chat");
    setPlanTab(b.dataset.lp);
  }));
  rail.querySelectorAll("[data-nav]").forEach((b) => b.addEventListener("click", () => go(b.dataset.nav)));
  rail.querySelector("[data-act=account]").addEventListener("click", () => go("space"));
}

// ---------------------------------------------------------------- 顶栏 ----
function drawTop() {
  const top = root.querySelector(".topbar");
  if (!top) return;
  const g = state.data?.growth || {};
  const lv = g.level || { lv: 1, pct: 0, into: 0, need: 40 };
  const prev = top.querySelector("[data-coin-num]")?.dataset.v;
  const shown = prev ?? g.coins ?? 0;
  const open = !!root.querySelector(".app.panel-open");
  top.innerHTML = `
    <button class="icon-btn m-menu" data-act="menu" aria-label="打开菜单">${icon("menu")}</button>
    ${state.route === "report" ? `<button class="icon-btn" data-back="plan" aria-label="回到蜕变计划" title="回到蜕变计划">${icon("back")}</button>` : ""}
    <span class="title">${esc(TITLES[state.route] || "显伴")}</span>
    <span class="spacer"></span>
    <button class="stat coin" data-coin-target data-nav="town" aria-label="金币 ${g.coins ?? 0}，去我的小镇">${COIN_SVG}<span class="num" data-coin-num data-v="${shown}">${shown}</span>
      <span class="tip"><b>金币 ${g.coins ?? 0}</b>用来在小镇里盖房子、种树、铺路。完成小步、习惯打卡、练习、留下瞬间和每日任务都会给；和${aname()}聊天只给经验。</span></button>
    ${["chat", "town"].includes(state.route) ? `<button class="icon-btn" data-calendar title="打开时间表" aria-label="打开时间表">${icon("calendar")}</button>` : ""}
    <button class="stat lvst" data-xp-target data-nav="town" aria-label="等级 ${lv.lv}"><span class="lvl" style="--p:${Math.round(lv.pct * 100)}"><b>${lv.lv}</b></span><span class="sub">Lv</span>
      <span class="tip"><b>等级 ${lv.lv}</b>再 ${lv.to_next ?? 0} 经验升到 Lv ${lv.lv + 1}。今天 +${g.today?.total ?? 0} 经验。前几级很快，往后每级多一点；升级会解锁新建筑和更大的地。</span></button>
    <button class="icon-btn ${open ? "on" : ""}" data-act="panel" title="${open ? "收起" + aname() + "" : "打开" + aname() + ""}">${icon("panel")}</button>`;
  const coinNumber = top.querySelector("[data-coin-num]");
  setTimeout(() => countUp(coinNumber, g.coins ?? 0), prev != null && Number(prev) !== g.coins ? 950 : 0);
  top.querySelectorAll("[data-nav]").forEach((b) => b.addEventListener("click", () => go("town")));
  top.querySelector("[data-calendar]")?.addEventListener("click", () => go("plan", { tab: "week" }));
  top.querySelector("[data-act=panel]").addEventListener("click", () => togglePanel());
  top.querySelector("[data-act=menu]").addEventListener("click", () => toggleDrawer(true));
  top.querySelector("[data-back]")?.addEventListener("click", (e) => go(e.currentTarget.dataset.back));
}

// ---------------------------------------------------------------- 小光面板 ----
let panelTab = "today";
let panelBall = null;

function drawPanel(rebuild = false) {
  const panel = root.querySelector(".panel");
  if (!panel) return;
  const d = state.data || {};
  const p = d.profile || {};
  if (rebuild || !panel.querySelector(".panel-head")) {
    panel.innerHTML = `
      <div class="panel-head">
        <button class="icon-btn close" data-act="close" title="收起">${icon("close")}</button>
        <div class="p-ball"></div>
        <button class="nm nm-edit" data-act="rename" title="给它改个名字" aria-label="给它改个名字"><span class="nm-t">${aname()}</span>${icon("edit")}</button>
        <div class="st"><i></i><span data-agent-status>${MOOD_TEXT["02"]}</span></div>
      </div>
      <div class="panel-tabs"><div class="tabs">${[["today", "今天"], ["routine", "例行"], ["daily", "每日任务"], ["log", "动态"]].map(([k, l]) =>
        `<button data-tab="${k}" class="${panelTab === k ? "on" : ""}">${l}</button>`).join("")}<span class="ind"></span></div></div>
      <div class="panel-body"></div>`;
    panelBall = mountBall(panel.querySelector(".p-ball"), { size: 104 });
    panel.querySelector("[data-act=close]").addEventListener("click", () => togglePanel(false));
    // 点名字改名：改完整页重画（对话页顶上的名字、输入框里的「给…发消息」都要换）
    panel.querySelector("[data-act=rename]").addEventListener("click", () => openNameSheet({ onSaved: () => drawView() }));
    panel.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
      panelTab = b.dataset.tab;
      panel.querySelectorAll("[data-tab]").forEach((x) => x.classList.toggle("on", x === b));
      placeInd(panel.querySelector(".tabs"));
      drawPanelBody(panel);
    }));
    requestAnimationFrame(() => placeInd(panel.querySelector(".tabs")));
  }
  const nmEl = panel.querySelector(".nm-t");
  if (nmEl && nmEl.textContent !== aname()) nmEl.textContent = aname();   // 改了名字：面板不用整个重画
  drawPanelBody(panel);
}

export function placeInd(tabs) {
  const on = tabs?.querySelector("button.on");
  if (!on) return;
  Object.assign(tabs.querySelector(".ind").style, { left: on.offsetLeft + "px", width: on.offsetWidth + "px" });
}

// 面板顶部的一句话：「最近的你」或「对自己说」的肯定语。每次打开面板随机一句，点一下换一句。
let cheerPick = null;
function pickCheer(d, prev = null) {
  const ch = d.cheer || {};
  const aff = (ch.affirm || []).filter((t) => t !== prev?.text);
  const you = ch.you?.text && prev?.kind !== "you" ? { kind: "you", text: ch.you.text } : null;
  if (you && (!aff.length || Math.random() < 0.4)) return you;
  return aff.length ? { kind: "affirm", text: aff[Math.floor(Math.random() * aff.length)] } : you;
}

// 「今天」：今天日程表上的卡，按时间排，圆圈直接打勾（和时间表是同一份数据）。没排卡时给一个去排的入口
let justDone = "";

function todayHTML(d) {
  const cards = d.loop?.today_cards || [];
  const ws = Object.fromEntries((d.loop?.wishes || []).map((w) => [w.id, w]));
  if (!cards.length) {
    return `<div class="td-empty"><b>今天的日程表还空着</b><span>从待安排里拖几张到今天，做完回来打勾。</span>
      <button class="btn btn-sm btn-ghost" data-go-week>去排今天的日程</button></div>`;
  }
  const done = cards.filter((c) => c.status === "done").length;
  const now = nowIso().slice(11, 16);
  const next = cards.find((c) => c.status === "todo" && c.start_at >= now);
  return `<div class="td-prog"><span><b>${done}</b>/${cards.length} 张做完</span><i><em style="width:${Math.round((done / cards.length) * 100)}%"></em></i></div>
    <div class="td-list">${cards.map((c) => {
      const w = ws[c.wish_id], col = w ? catOf(w.category).color : "var(--text-4)";
      return `<div class="td ${c.status === "done" ? "done" : ""} ${c === next ? "next" : ""} ${justDone === c.id ? "just" : ""}" style="--c:${col}">
        <time>${c.start_at}</time>
        <button class="td-ck" data-td="${esc(c.id)}" data-done="${c.status === "done" ? 1 : 0}" aria-label="${c.status === "done" ? "撤销" : "做完了"}：${esc(c.title)}">${icon("check")}</button>
        <span class="td-t"><b>${esc(c.title)}</b><small>${c.minutes} 分钟${w ? ` · ${esc(w.title)}` : ""}${c === next ? " · 下一件" : ""}</small></span>
      </div>`;
    }).join("")}</div>`;
}

function bindToday(panel, body) {
  body.querySelector("[data-go-week]")?.addEventListener("click", () => { state.planTab = "week"; go("plan"); });
  body.querySelectorAll("[data-td]").forEach((b) => b.addEventListener("click", async () => {
    const row = b.closest(".td");
    if (row.classList.contains("checking")) return;
    row.classList.add("checking");
    const undo = b.dataset.done === "1";
    try {
      const out = await api.loop(undo ? "undone" : "done", { id: b.dataset.td });
      if (!undo) { burstAt(b, 18); flyGain(b, out.xp); celebrate(); justDone = b.dataset.td; }
      setTimeout(() => { setData(out); justDone = ""; }, undo ? 0 : 380);
    } catch (e) { row.classList.remove("checking"); toast(e.message, "err"); }
  }));
}

function dailyHTML(d) {
  const g = d.growth, t = d.town, dl = g.daily;
  return `
    <button class="town-entry" data-go="town">
      <span class="te-thumb">${townSVG(t, { still: true })}</span>
      <span class="te-main"><b>${esc(t.name)}</b><span class="te-meta"><span class="te-lv">Lv ${g.level.lv}</span>${COIN_SVG}<b class="num">${g.coins}</b></span>
        <small>${esc(townHint(t, g))}</small></span>${icon("arrow")}</button>
    <div class="dq-head"><div><b>今天的每日任务</b><small>${dl.done}/${dl.of} 件 · 0 点换新</small></div>
      <button class="dq-rules" data-rules>怎么算的</button></div>
    <div class="dq-total"><span>已拿到</span><b>${dl.got.xp}/${dl.max.xp}</b><small>经验</small><b>${dl.got.coins}/${dl.max.coins}</b>${COIN_SVG}<i style="width:${Math.round((dl.got.coins / (dl.max.coins || 1)) * 100)}%"></i></div>
    <div class="dq-list">${dl.tasks.map((q) => { const [ic, col] = DAILY_TILE[q.id] || ["sparkles", "var(--accent)"]; return `<button class="dq ${q.done ? "done" : ""} ${q.rest ? "rest" : ""}" data-go="${q.go}">
      ${q.rest ? tile("moon", "var(--c-violet)", 34) : tile(ic, col, 34)}
      <span class="dq-main"><b>${esc(q.label)}</b>${q.rest ? "<small>今天休息，先放着</small>" : q.prog && !q.done ? `<small>已做完 ${q.prog[0]}/${q.prog[1]}</small>` : ""}</span>
      <span class="dq-r">${q.done ? icon("check") : q.rest ? "休息中" : `<span>+${q.xp} 经验</span><span>+${q.coins}${COIN_SVG}</span>`}</span></button>`; }).join("")}</div>
    <div class="dq-bonus ${dl.bonus.done ? "done" : ""}"><span class="dq-dots">${dl.tasks.map((q) => `<i class="${q.done || q.rest ? "on" : ""}"></i>`).join("")}</span>
      <span>${dl.bonus.done ? "四件都做到了" : "四件都做到"}</span><b>+${dl.bonus.xp} 经验 · +${dl.bonus.coins}${COIN_SVG}</b></div>`;
}

function drawPanelBody(panel) {
  const body = panel.querySelector(".panel-body");
  const d = state.data || {};
  const g = d.growth || {};
  if (!g.level || !d.town) return;
  if (panelTab === "today") {
    const guesses = (d.memories || []).filter((m) => m.status === "guess").slice(0, 2);
    cheerPick = cheerPick || pickCheer(d);
    const L = cheerPick;
    body.innerHTML = `
      ${L ? `<div class="cheer say-${L.kind} flip" data-say-next role="button" tabindex="0" aria-label="换一句">
        <div class="k">${icon(L.kind === "you" ? "leaf" : "heart")}${L.kind === "you" ? "最近的你" : "对自己说"}</div>
        <div class="t">${esc(L.text)}</div></div>` : ""}
      ${isResting() ? `<button class="p-rest" data-rest-panel>${napSVG()}<span><b>今天是偷懒日</b>今天的卡挪到了明天，不着急</span></button>` : ""}
      <div class="sec-title p-sec">今天的日程</div>
      ${todayHTML(d)}
      ${guesses.map((m) => `<div class="p-card"><div class="k">${aname()}猜的，对吗？</div><div class="t">${esc(m.text)}</div>
        <div class="guess-acts"><button class="btn btn-sm btn-good" data-confirm="${esc(m.id)}">对</button>
        <button class="btn btn-sm btn-ghost" data-reject="${esc(m.id)}">不太对</button></div></div>`).join("")}`;
  } else if (panelTab === "routine") {
    body.innerHTML = routinesHTML(d);
  } else if (panelTab === "daily") {
    body.innerHTML = dailyHTML(d);
  } else {
    body.innerHTML = `<div class="tl panel-tl">${timelineHTML(d.activity, { sums: g.day_totals, tasks: d.tasks, today: d.journey?.today, now: nowIso() })}</div>`;
  }
  body.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));
  body.querySelector("[data-rules]")?.addEventListener("click", () => openRules());
  body.querySelector("[data-rest-panel]")?.addEventListener("click", () => openLazy({ onDone: drawView }));
  bindRoutines(body);
  bindToday(panel, body);
  // 点一下换一句
  const card = body.querySelector("[data-say-next]");
  const next = () => { cheerPick = pickCheer(d, cheerPick); drawPanelBody(panel); body.querySelector(".cheer")?.classList.add("swap"); };
  card?.addEventListener("click", next);
  card?.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); next(); } });
  body.querySelector("[data-go-digest]")?.addEventListener("click", () => { state.spaceTab = "digest"; state.route === "space" ? drawView() : go("space"); });
  body.querySelectorAll("[data-confirm],[data-reject]").forEach((b) => b.addEventListener("click", async () => {
    const action = b.dataset.confirm ? "confirm" : "reject";
    try {
      setData(await api.memory(action, { id: b.dataset.confirm || b.dataset.reject }));
      toast(action === "confirm" ? "记下了，以后会用它理解你" : "删掉了，谢谢你纠正我");
    } catch (e) { toast(e.message, "err"); }
  }));
}

export function themeCard(t, on) {
  return `<button class="theme-card ${on ? "on" : ""}" data-theme-id="${t.id}">
    <div class="prev" style="background:linear-gradient(160deg, ${t.swatch[0]}, ${t.swatch[1]})">
      <span class="b" style="background:${t.agent}"></span>
      <span class="l1" style="background:${t.dark ? "rgba(255,255,255,.22)" : "rgba(0,0,0,.12)"}"></span>
      <span class="l2" style="background:${t.dark ? "rgba(255,255,255,.14)" : "rgba(0,0,0,.08)"}"></span></div>
    <div class="cap"><b>${esc(t.name)}</b><small>${esc(t.for)}</small></div></button>`;
}

function openThemeSheet() {
  const p = state.data?.profile || {};
  const body = h("div", {});
  const draw = () => {
    const cur = themeOf(p.theme).id;
    const col = agentColor(p);
    body.innerHTML = `
      <div class="sec-title">氛围</div>
      <div class="theme-grid">${THEMES.map((t) => themeCard(t, t.id === cur)).join("")}</div>
      <div class="sec-title" style="margin-top:22px">${aname()}的颜色</div>
      <div class="swatches">${AGENT_COLORS.map((c) => `<button class="swatch ${c === col ? "on" : ""}" data-color="${c}" style="background:${c}" aria-label="${c}"></button>`).join("")}</div>`;
    body.querySelectorAll("[data-theme-id]").forEach((b) => b.addEventListener("click", () => save({ theme: b.dataset.themeId, agent_hue: "" })));
    body.querySelectorAll("[data-color]").forEach((b) => b.addEventListener("click", () => save({ agent_hue: b.dataset.color })));
  };
  const save = async (patch) => {
    Object.assign(p, patch);
    applyTheme(p.theme);
    setAgentColor(agentColor(p));
    draw();
    try { setData(await api.profile(patch)); } catch (e) { toast(e.message, "err"); }
  };
  draw();
  sheet({ title: "氛围与" + aname() + "的颜色", sticker: "palette", body, footer: [] });
}

// ---------------------------------------------------------------- 视图 ----
function drawView() {
  const view = root.querySelector(".view");
  if (!view) return;
  drawnRoute = state.route;
  view.scrollTop = 0;
  view.innerHTML = "";
  (VIEWS[state.route] || renderChat)(view);
  drawRail();
  drawTop();
  drawPanel(!root.querySelector(".panel-head"));
}

export function redrawView() { drawView(); }
