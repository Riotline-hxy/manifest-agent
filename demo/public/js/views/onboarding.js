// 注册后可以设置陪伴偏好，也可以直接进入蜕变计划。
import { api } from "../api.js";
import { esc, icon, tile, toast } from "../ui.js";
import { mountBall, setAgentLook, lookPicture, agentMini } from "../ball.js";
import { LOOKS, LOOK_DEFAULT, lookName } from "../jelly.js";
import { takeCarry, dropCarry } from "./trial.js";

const ENTRIES = [
  { k: "agent", t: "认识小光", h: "它的样子、怎么跟你说话" },
  { k: "me", t: "介绍一下你", h: "让小光更懂你", ic: "user", c: "var(--c-sky)" },
  { k: "wish", t: "开始蜕变计划", h: "从一句话聊到这周的一小步", ic: "flag", c: "var(--c-orange)" },
];
// [值, 文字, 图标, 颜色, 小光当场说的话]
const PERSONAS = [["gentle", "温柔", "heart", "var(--c-pink)", "不急，我在这儿，慢慢说。"],
  ["clear", "有条理", "list", "var(--c-sky)", "好，先把这件事拆成三步。"],
  ["lively", "活泼", "sparkles", "var(--c-lemon)", "冲！今天也给你记一朵小红花～"]];
const CARES = [["nudge", "轻轻提醒", "bell", "var(--c-sky)", "三天没动啦，来个最小的一步？"],
  ["analyze", "陪我找原因", "compass", "var(--c-mint)", "最近是不是被什么拖住了？说说看。"],
  ["quiet", "先别提", "moon", "var(--c-violet)", "不提啦，你想说的时候我都在。"]];
const RHYTHMS = [["早起型", "早起型", "sun", "var(--c-lemon)", "早起的人，厉害。"],
  ["夜猫", "夜猫子", "moon", "var(--c-violet)", "那我晚上多陪你一会儿。"],
  ["不固定", "看心情", "wind", "var(--c-mint)", "好，跟着你的节奏来。"]];
const TRAITS = ["想得多", "理性派", "行动派", "拖延但爆发", "需要被提醒", "喜欢独处"];
const NOPES = [["别说教", "说教"], ["别鸡血催促", "鸡血催促"], ["别追问太多", "追问太多"]];
const label = (list, v) => (list.find((x) => x[0] === v) || [])[1] || "";
// 「认识小光」入口的底色：和小光自己的颜色拉开对比
const tileFor = (look) => ({ dawn: "var(--c-sky)", lilac: "var(--c-sky)", night: "var(--c-sky)", sea: "var(--c-mint)", sky: "var(--c-mint)", mint: "var(--c-sky)" })[String(look).split(".")[1]] || "var(--c-violet)";

export function renderOnboarding(root) {
  const carry = takeCarry();
  const A = { agent_avatar_id: LOOK_DEFAULT, persona: "gentle", care_style: "nudge", agent_name: "小光",
    nickname: "", schedule_hint: "", traits: [], boundaries: [] };
  const done = { agent: false, me: false };
  let busy = false;

  root.innerHTML = `
    <div class="ob">
      <header class="ob-head"><span class="ob-brand">${agentMini()}<b>显伴</b></span><span class="sp"></span>
        <button class="ob-out" data-out>先进去看看</button></header>
      <div class="ob-hero"><div class="ob-ball"></div><p class="ob-bubble"></p></div>
      <main class="ob-main"></main>
    </div>`;
  const $ = (s) => root.querySelector(s);
  const main = $(".ob-main");
  const ball = mountBall($(".ob-ball"), { size: innerWidth < 560 ? 92 : 108, agent: false, emotion: "01", look: A.agent_avatar_id, touch: {} });
  const bubble = $(".ob-bubble");
  const say = (text, face, move) => {
    bubble.textContent = text;
    bubble.classList.remove("pop"); void bubble.offsetWidth; bubble.classList.add("pop");
    if (face) ball.set(face, { force: true });
    if (move) ball.pulse(move);
  };
  const swap = (html) => { main.innerHTML = html; main.classList.remove("in"); void main.offsetWidth; main.classList.add("in"); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const chip = (k, [v, text, ic, color], on) => `<button class="ob-chip ${on ? "on" : ""}" data-k="${k}" data-v="${esc(v)}" style="--c:${color}">${icon(ic)}<span>${esc(text)}</span></button>`;
  const pageHead = (t) => `<div class="ob-page-h"><button class="ob-back" data-back>${icon("back")}返回</button><h2>${t}</h2></div>`;

  // ---------------------------------------------------------------- 入口页 ----
  const summary = {
    agent: () => `${lookName(A.agent_avatar_id)} · ${label(PERSONAS, A.persona)}`,
    me: () => [A.nickname, label(RHYTHMS, A.schedule_hint), ...A.traits].filter(Boolean).slice(0, 3).join(" · ") || "说了一些",
  };
  function hub(line) {
    const n = Object.values(done).filter(Boolean).length;
    swap(`
      <div class="ob-hub-t"><h1>欢迎来到显伴</h1><p>想先聊聊计划，还是先认识小光？</p></div>
      <div class="ob-entries">${ENTRIES.map((e, i) => `
        <button class="ob-entry ${done[e.k] ? "done" : ""}" data-open="${e.k}" style="--i:${i}">
          <span class="ob-e-ic">${e.k === "agent" ? `<span class="tile ob-tile-look" style="--tile:${tileFor(A.agent_avatar_id)};width:46px;height:46px">${lookPicture(A.agent_avatar_id)}</span>` : tile(e.ic, e.c, 46)}</span>
          <span class="ob-e-main"><b>${e.t}</b><small>${esc(done[e.k] ? summary[e.k]() : e.h)}</small></span>
          <span class="ob-e-st">${done[e.k] ? icon("check") : icon("arrow")}</span></button>`).join("")}</div>
      <button class="btn btn-main btn-lg ob-enter" data-enter>进入显伴</button>
      `);
    say(line || (n ? "好，准备好了就进来看看。" : "嗨，我是小光。想说的时候，我就在这儿。"), "02");
    main.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", () => open[b.dataset.open]()));
    main.querySelector("[data-enter]").addEventListener("click", () => finish());
  }

  // ---------------------------------------------------------------- 认识小光 · 介绍一下你 ----
  const open = {
    agent() {
      swap(`${pageHead("认识小光")}
        <div class="ob-fields">
          <div class="ob-field"><label>样子</label>
            <div class="ob-looks">${LOOKS.map((x) => `<button class="ob-look ${x.id === A.agent_avatar_id ? "on" : ""}" data-look="${x.id}" aria-label="${esc(x.n)}">${lookPicture(x.id)}</button>`).join("")}</div></div>
          <div class="ob-field"><label>说话</label><div class="ob-chips">${PERSONAS.map((o) => chip("persona", o, A.persona === o[0])).join("")}</div></div>
          <div class="ob-field"><label>几天没动时</label><div class="ob-chips">${CARES.map((o) => chip("care_style", o, A.care_style === o[0])).join("")}</div></div>
          <div class="ob-field"><label>名字</label><input class="ob-in ob-name" data-in="agent_name" maxlength="8" value="${esc(A.agent_name)}" aria-label="小光的名字"></div>
        </div>
        <div class="ob-foot"><button class="btn btn-main" data-ok>好了</button></div>`);
      say("先帮我挑个样子？", "35");
      bindFields("agent");
    },
    me() {
      swap(`${pageHead("介绍一下你")}
        <div class="ob-fields">
          <div class="ob-field"><label>怎么叫你</label><input class="ob-in" data-in="nickname" maxlength="12" placeholder="名字或昵称" value="${esc(A.nickname)}"></div>
          <div class="ob-field"><label>你的节奏</label><div class="ob-chips">${RHYTHMS.map((o) => chip("schedule_hint", o, A.schedule_hint === o[0])).join("")}</div></div>
          <div class="ob-field"><label>你更像<small>最多 3 个</small></label><div class="ob-chips">${TRAITS.map((t) => `<button class="ob-chip plain ${A.traits.includes(t) ? "on" : ""}" data-multi="traits" data-v="${t}">${t}</button>`).join("")}</div></div>
          <div class="ob-field"><label>别对我</label><div class="ob-chips">${NOPES.map(([v, l]) => `<button class="ob-chip plain ${A.boundaries.includes(v) ? "on" : ""}" data-multi="boundaries" data-v="${v}">${l}</button>`).join("")}</div></div>
        </div>
        <div class="ob-foot"><button class="btn btn-main" data-ok>好了</button></div>`);
      say("你呢？随便说说就好，我会记住的。", "35");
      bindFields("me");
    },
    wish() { finish(true); },
  };

  function bindFields(k) {
    main.querySelector("[data-back]").addEventListener("click", () => hub());
    main.querySelector("[data-ok]").addEventListener("click", () => { done[k] = true; hub(); });
    main.querySelectorAll("[data-look]").forEach((b) => b.addEventListener("click", () => {
      A.agent_avatar_id = b.dataset.look;
      main.querySelectorAll("[data-look]").forEach((x) => x.classList.toggle("on", x === b));
      ball.setLook(A.agent_avatar_id);
      say(LOOKS.find((x) => x.id === A.agent_avatar_id).h + "。", "10", "bounce");
    }));
    main.querySelectorAll("[data-k]").forEach((b) => b.addEventListener("click", () => {
      const key = b.dataset.k, v = b.dataset.v;
      A[key] = A[key] === v && key === "schedule_hint" ? "" : v;
      main.querySelectorAll(`[data-k="${key}"]`).forEach((x) => x.classList.toggle("on", x.dataset.v === A[key]));
      const o = [...PERSONAS, ...CARES, ...RHYTHMS].find((x) => x[0] === v);
      const face = { lively: "10", clear: "16", gentle: "14", nudge: "35", analyze: "30", quiet: "15", "早起型": "13", "夜猫": "22", "不固定": "02" }[v];
      if (A[key]) say(o[4], face, v === "lively" ? "bounce" : null);
    }));
    main.querySelectorAll("[data-multi]").forEach((b) => b.addEventListener("click", () => {
      const key = b.dataset.multi, v = b.dataset.v, list = A[key];
      if (list.includes(v)) list.splice(list.indexOf(v), 1);
      else if (key === "traits" && list.length >= 3) return say("最多挑 3 个就好～", "11");
      else list.push(v);
      b.classList.toggle("on", list.includes(v));
      if (list.includes(v)) say(key === "traits" ? ["嗯，我懂一点了。", "记住啦。", "原来是这样的你。"][list.length - 1] : "收到，我不会这样的。", key === "traits" ? "35" : "19");
    }));
    main.querySelectorAll("[data-in]").forEach((inp) => {
      inp.addEventListener("input", () => { A[inp.dataset.in] = inp.value.trim(); });
      inp.addEventListener("change", () => {
        if (inp.dataset.in === "nickname" && A.nickname) say(`${A.nickname}，记住啦。`, "14");
        if (inp.dataset.in === "agent_name") say(`以后就叫我「${A.agent_name || "小光"}」吧。`, "10", "bounce");
      });
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); inp.blur(); } });
    });
  }

  // ---------------------------------------------------------------- 进门 ----
  async function finish(startPlan = false) {
    if (busy) return;
    busy = true;
    root.querySelectorAll("[data-enter], [data-out]").forEach((b) => (b.disabled = true));
    const answers = { ...A, theme: localStorage.getItem("xg-theme") || "forest",
      intent_primary: carry?.goal || "", intent_why: carry?.why_goal || "" };
    try {
      await api.onboard(answers, carry);
      dropCarry();
      setAgentLook(A.agent_avatar_id);
      say(startPlan ? "好，我们从一件小事聊起。" : "好，我们开始吧。", "10", "spin");
      setTimeout(() => window.dispatchEvent(new CustomEvent("xg:enter", {
        detail: { startPlan, opening: carry?.goal || "" },
      })), 350);
    } catch (e) {
      busy = false;
      root.querySelectorAll("[data-enter], [data-out]").forEach((b) => (b.disabled = false));
      say("没成功，再试一次？", "34");
      toast(e.message || "没保存上", "err");
    }
  }

  $("[data-out]").addEventListener("click", () => finish());
  hub();
  setTimeout(() => ball.set("02", { force: true }), 1200);
}
