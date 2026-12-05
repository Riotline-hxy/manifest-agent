import { api } from "./api.js";
import { aname, setData, state, xpNote } from "./store.js";
import { esc } from "./ui.js";
import { FLOWS } from "./flows.js";

export function openTune(scene) {
  const flow = FLOWS[scene];
  if (!flow || document.querySelector(".idea-lab")) return;
  const origin = document.activeElement;
  const el = document.createElement("dialog");
  el.className = "idea-lab";
  el.setAttribute("aria-label", flow.title);
  el.innerHTML = `<header class="tb-top"><button class="tb-x" aria-label="关闭">×</button>
    <div class="grow"><b>${flow.title}</b><small></small></div><div class="tb-dots" aria-hidden="true"></div></header>
    <form><section class="idea-page"></section><p class="idea-status" role="status"></p><footer class="idea-actions"></footer></form>`;
  document.body.append(el);
  el.showModal();
  const form = el.querySelector("form"), body = el.querySelector("section"), footer = el.querySelector("footer");
  const answers = {}, edits = {};
  let page = 0, rid = "", signature = "", busy = false, generated = true;
  let remember = false, memoryText = "", memoryKind = "event", leaning = "", request = "", completed = false;
  const status = el.querySelector("[role=status]");
  const tell = (message) => { status.textContent = message; };

  function close() {
    el.close();
    el.remove();
    if (origin?.isConnected) origin.focus();
    else document.querySelector(`[data-idea="${scene}"]`)?.focus({ preventScroll: true });
  }
  function leave() {
    if (busy === "finish" || (!completed && Object.values(answers).some(Boolean) && !confirm("离开这次练习？当前草稿会清除。"))) return;
    if (rid && !completed) api.flow("discard", { run_id: rid }).catch(() => {});
    close();
  }
  el.querySelector(".tb-x").onclick = leave;
  el.addEventListener("cancel", (e) => { e.preventDefault(); leave(); });

  const field = (key, label, hint, value, max = 400, required = true) =>
    `<label class="idea-field"><span>${esc(label)}</span><textarea name="${key}" rows="2" maxlength="${max}"
      placeholder="${esc(hint)}" ${required ? "required" : ""}>${esc(value || "")}</textarea></label>`;

  function draw() {
    const result = page === flow.pages.length;
    el.querySelector("header small").textContent = completed ? "已完成 · 关掉前还可以复制" : result ? "可以直接修改结果" : `第 ${page + 1} 步，共 2 步`;
    el.querySelector(".tb-dots").innerHTML = [0, 1, 2].map((i) => `<i class="${i === page ? "now" : i < page ? "on" : ""}"></i>`).join("");
    let html = "";
    if (!result) {
      const step = flow.pages[page];
      html = `<h2>${esc(step.title)}</h2>` + step.fields.map(([key, label, hint, chips]) =>
        field(key, label, hint, answers[key], 400, key !== "cost") + (chips ? `<div class="tb-chips">${chips.map((s) =>
          `<button type="button" class="chip" data-tone="${esc(s)}">${esc(s)}</button>`).join("")}</div>` : "")).join("");
    } else {
      html = `<h2>${flow.result}</h2>`;
      if (!generated && !completed) html += `<p class="muted">${aname()}这次没能写出草稿，先放上可编辑的版本，你也可以写一句要求再试。</p>`;
      if (scene === "choice") {
        html += `<p class="idea-value">这次看重的是 · ${esc(answers.value)}</p><div class="idea-pair">`
          + field("left_note", answers.left, "", edits.left_note) + field("right_note", answers.right, "", edits.right_note) + "</div>"
          + field("question", "决定之前，值得问清楚的一件事", "", edits.question)
          + field("leaning", "我现在的倾向（选填）", "还没想好也可以", leaning, 240, false);
      } else {
        html += field("draft", `对${answers.person}说`, "", edits.draft);
      }
      html += `<button class="btn btn-ghost btn-sm" type="button" data-copy>复制${scene === "choice" ? "取舍卡" : "这段话"}</button>`;
      if (!completed) {
        html += `<details class="idea-revision"${request ? " open" : ""}><summary>让${aname()}再改一版</summary>
          ${field("revision", "你希望怎么改？", scene === "choice" ? "比如，多比较一下时间上的代价" : "比如，再短一点，保留最后一句", request, 400, false)}
          <button class="btn btn-ghost btn-sm" type="button" data-revise>按我的意思改</button></details>
          <label class="idea-remember"><input type="checkbox" data-remember ${remember ? "checked" : ""}>让${aname()}记住一句话</label>
          <div data-note ${remember ? "" : "hidden"}>${field("memory", "只记住下面这句", flow.note, memoryText, 160, remember)}
            <label>记为 <select name="memoryKind"><option value="event">最近发生的事</option>
              <option value="preference" ${memoryKind === "preference" ? "selected" : ""}>我的偏好</option></select></label></div>`;
      } else if (remember) {
        html += `<p>已记住 · ${esc(memoryText.trim())}</p>`;
      }
    }
    body.innerHTML = html;
    body.querySelectorAll("textarea").forEach((i) => { i.readOnly = completed; });
    footer.innerHTML = completed ? '<button type="button" class="btn btn-main" data-close>关闭</button>' :
      `${page ? '<button type="button" class="btn btn-ghost" data-back>上一步</button>' : ""}
      <button class="btn btn-main" type="submit">${result ? "完成练习" : page ? flow.submit : "继续"}</button>`;
    footer.querySelector("[data-close]")?.addEventListener("click", close);
    footer.querySelector("[data-back]")?.addEventListener("click", () => { page--; tell(""); draw(); });
    form.scrollTop = 0;
    if (completed) footer.querySelector("button").focus();
    else body.querySelector("textarea")?.focus({ preventScroll: true });
  }

  form.addEventListener("input", (e) => {
    const input = e.target;
    if (input.matches("[data-remember]")) {
      remember = input.checked;
      body.querySelector("[data-note]").hidden = !remember;
      form.elements.memory.required = remember;
      if (remember) form.elements.memory.focus();
    } else if (input.name === "revision") request = input.value;
    else if (input.name === "memoryKind") memoryKind = input.value;
    else if (input.name === "memory") memoryText = input.value;
    else if (input.name === "leaning") leaning = input.value;
    else if (input.name) (page === 2 ? edits : answers)[input.name] = input.value;
  });
  body.addEventListener("click", async (e) => {
    if (e.target.closest("[data-revise]")) {
      if (!request.trim()) { form.elements.revision.focus(); return tell("写一句你希望怎么改。"); }
      return submitAction("revise");
    }
    const tone = e.target.closest("[data-tone]");
    if (tone) form.elements.tone.value = answers.tone = tone.dataset.tone;
    if (!e.target.closest("[data-copy]")) return;
    const text = scene === "wording" ? edits.draft :
      [`我最看重：${answers.value}`, `${answers.left}：${edits.left_note}`, `${answers.right}：${edits.right_note}`,
        edits.question, leaning].filter(Boolean).join("\n");
    try { await navigator.clipboard.writeText(text); tell("已复制"); }
    catch { tell("可以选中文字复制"); }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy || completed) return;
    if ([...form.querySelectorAll("textarea[required]")].some((i) => !i.value.trim())) return tell("请补上还空着的回答");
    if (page === 0) { page++; tell(""); draw(); return; }
    await submitAction(page === 1 ? "draft" : "finish");
  });

  async function submitAction(action) {
    if (busy) return;
    busy = action;
    form.inert = true;
    el.querySelector(".tb-x").disabled = action === "finish";
    const waiting = action === "finish" ? "正在完成…" : "正在整理…";
    (action === "revise" ? body.querySelector("[data-revise]") : footer.querySelector("[type=submit]")).textContent = waiting;
    tell(waiting);
    try {
      if (action === "finish") {
        const out = await api.flow("finish", { run_id: rid, memory_text: remember ? memoryText.trim() : "", memory_kind: memoryKind });
        completed = true;
        if (!out.xp) remember = false;
        setData({ ...out.state, xp: out.xp });
        if (state.route === "ideas") window.dispatchEvent(new Event("xg:redraw"));
        tell(["练习完成", xpNote(out.xp)].filter(Boolean).join(" · "));
      } else {
        const next = JSON.stringify(answers);
        if (action === "revise" || next !== signature) {
          const payload = { scene, answers, run_id: rid };
          if (action === "revise") payload.revision = { current: edits, request };
          const out = await api.flow("draft", payload);
          if (!el.isConnected) {
            await api.flow("discard", { run_id: out.run_id });
            return;
          }
          if (action === "revise" && !out.generated) {
            tell("这次没能改写，你手上的版本还在。可以再试一次。");
            return;
          }
          Object.assign(edits, out.result);
          rid = out.run_id;
          generated = out.generated;
          signature = next;
          request = "";
        }
        page = flow.pages.length;
        tell(action === "revise" ? "已按你的要求改写，可以继续编辑。" : "");
      }
    } catch (err) { tell(err.message || "这次没能保存，再试一次"); }
    finally {
      busy = false;
      if (el.isConnected) { form.inert = false; el.querySelector(".tb-x").disabled = false; draw(); }
    }
  }
  draw();
}
