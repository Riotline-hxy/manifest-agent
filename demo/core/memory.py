"""Long-term memory write path (after each chat turn, in a background thread).

Pattern borrowed from mem0 (github.com/mem0ai/mem0): extract candidate facts
from the latest exchange, retrieve the most similar existing memories, then
let the model choose ADD / UPDATE / DELETE / NOOP per fact, so memory stays
deduplicated instead of growing a pile of near-copies. Tiering (core block in
the prompt + searchable archival store) follows Letta/MemGPT.

Difference from both: anything the model *infers* (rather than the user
stating it) is stored with status=guess and surfaces in the chat as a
confirm card. It does not shape replies until the user taps 「对」.
That's the manifestation-specific rule: beliefs about yourself are yours to
confirm.
"""
from __future__ import annotations

import re

from . import llm
from .store import Store
from .util import clip, now, tokens

KINDS = ["identity", "intent", "preference", "boundary", "insight", "event"]

EXTRACT_PROMPT = """你在为一个「显化陪伴」应用维护用户的长期记忆。
读最新一轮对话，找出值得长期记住、能帮助以后陪伴这个人的信息。

规则：
- 只记关于用户本人的信息：身份、想成为的人/愿景、偏好、边界（不想被怎样对待）、对自己的新发现、重要事件。
- 闲聊、一次性问题、小光自己说的话，不记。
- 用户亲口说的 → "source":"said"。从语气或行为推测出来的 → "source":"guess"（推测要谨慎，最多 1 条）。
- 每条一句话，第三人称写，例如「想在交换项目时敢开口说英语」。不超过 40 字。
- 对照「已有相关记忆」：
  - 新信息 → ADD
  - 补充或修正某条已有记忆 → UPDATE，并给出 id 和合并后的新文本
  - 用户明确否定了某条已有记忆 → DELETE，给出 id
  - 已经记过 → 不输出
- 没有可记的，返回空列表。

只输出 JSON：{"ops":[{"op":"ADD|UPDATE|DELETE","id":"(UPDATE/DELETE 必填)","text":"...","kind":"identity|intent|preference|boundary|insight|event","source":"said|guess"}]}"""


def extract_and_apply(store: Store, user_text: str, reply_text: str) -> list[dict]:
    if len((user_text or "").strip()) < 4:
        return []
    # Lexical hits alone miss paraphrases (「十二点前睡」 vs 「一点才睡」 share no
    # bigram), so the model also sees the most recent memories when deciding
    # whether something is new or an update.
    related = context_entries(store, store.search(user_text, k=6, include_guess=True))
    seen = {m["id"] for m in related}
    related += [m for m in store.memories(statuses=("active", "guess"), limit=8) if m["id"] not in seen]
    rel_txt = "\n".join(f"- id={m['id']} [{m['kind']}] {m['text']}" for m in related) or "（无）"
    msgs = [
        {"role": "system", "content": EXTRACT_PROMPT},
        {"role": "user", "content": f"已有相关记忆：\n{rel_txt}\n\n最新一轮：\n用户：{clip(user_text, 600)}\n小光：{clip(reply_text, 400)}"},
    ]
    out = llm.complete_json(msgs)
    if not out:
        return []
    return apply_ops(store, out.get("ops") or [], {m["id"] for m in related})


def apply_ops(store: Store, ops: list, allowed_ids: set[str]) -> list[dict]:
    """Apply model-proposed ops defensively: UPDATE/DELETE only on memories
    that were actually shown to the model; at most one new guess per turn."""
    applied, guesses = [], 0
    for op in ops[:5]:
        if not isinstance(op, dict):
            continue
        kind = op.get("kind") if op.get("kind") in KINDS else "insight"
        text = clip(str(op.get("text") or ""), 80)
        action = str(op.get("op") or "").upper()
        if action == "ADD" and text:
            is_guess = op.get("source") == "guess"
            if is_guess:
                if guesses >= 1:
                    continue
                guesses += 1
            m = store.add_memory(text, kind, "chat", "guess" if is_guess else "active")
            store.log("memory", ("猜了一条：" if is_guess else "记住了：") + text)
            applied.append({"op": "ADD", **m})
        elif action == "UPDATE" and op.get("id") in allowed_ids and text:
            m = store.update_memory(op["id"], text=text)
            if m:
                store.log("memory", "更新了记忆：" + text)
                applied.append({"op": "UPDATE", **m})
        elif action == "DELETE" and op.get("id") in allowed_ids:
            m = store.get_memory(op["id"])
            if m and store.delete_memory(op["id"]):
                store.log("memory", "按你说的忘掉了：" + m["text"])
                applied.append({"op": "DELETE", **m})
    return applied


# ---------------------------------------------------------------- TA 亲手删掉 / 更正过的 ----
# 原始记录与修订历史保留，派生内容和模型读到的上下文遵循用户之后的更正。
USER_REASONS = ("user_reject", "user_forget", "user_corrected", "user_edit")
_CLAUSE = re.compile(r"([；;。\n])")
_HEAD = re.compile(r"^\s*[^：:；;。\n]{1,8}[：:]")        # 「最近的生活：」这样的块名
_PUNCT = re.compile(r"[\s，。！？、,.!?~～…；;：:\"'“”‘’（）()]")


NL = chr(10)


def _dice(a: str, b: str) -> float:
    x, y = set(tokens(a)), set(tokens(b))
    return 2 * len(x & y) / (len(x) + len(y)) if x and y else 0.0


def _flat(s: str) -> str:
    return _PUNCT.sub("", s or "")


def forgotten(store: Store) -> list[dict]:
    q = ",".join("?" * len(USER_REASONS))
    rows = store.c.execute(f"SELECT old_text, new_text, at FROM memory_rev WHERE reason IN ({q}) "
                           "ORDER BY at DESC, rowid DESC", USER_REASONS)
    out, seen = [], set()
    for r in rows:
        old, new = (r["old_text"] or "").strip(), (r["new_text"] or "").strip()
        if old and old != new and old not in seen:
            seen.add(old)
            out.append({"old": old, "new": new, "at": r["at"]})
    return out


def scrub_text(text: str, old: str) -> str:
    """把一段笔记里说 old 这件事的那半句拿掉（按 ；。和换行分句；「块名：」留着）。"""
    o = _flat(old)
    if not text or len(o) < 3:     # 一两个字的旧记忆太容易误伤别的句子
        return text
    parts = _CLAUSE.split(text)
    keep: list[list[str]] = []
    changed = False
    for i in range(0, len(parts), 2):
        seg, sep = parts[i], parts[i + 1] if i + 1 < len(parts) else ""
        head, body = "", seg
        m = _HEAD.match(seg)
        if m:
            head, body = m.group(0), seg[m.end():]
        b = _flat(body)
        if b and ((len(o) >= 4 and o in b) or (len(b) >= 4 and b in o) or b == o or _dice(body, old) >= 0.45):
            body, changed = "", True
        if head or body.strip() or not keep:
            keep.append([head + body, sep])
        else:
            keep[-1][1] += sep if sep == NL else ""       # 这半句拿掉了：它后面的换行留着
    if not changed:
        return text
    out = "".join(a + b for a, b in keep)
    out = re.sub("([：:])[；;。]+", lambda m: m.group(1), out)
    out = re.sub("[；;]+(?=。|" + NL + "|$)", "", out)
    out = re.sub("^[；;。]+", "", out, flags=re.M)
    out = re.sub(r"^[^：:\n]{1,8}[：:]\s*$", "", out, flags=re.M)
    return out.strip()


def scrub_notebook(store: Store, old: str) -> bool:
    """TA 删掉 / 更正了一条记忆：笔记本里说这件事的那半句也拿掉。返回有没有动。"""
    nb = store.profile().get("notebook") or {}
    text = nb.get("text") or ""
    new = scrub_text(text, old)
    if new == text:
        return False
    store.set_profile({"notebook": {**nb, "text": new, "updated_at": now().isoformat(timespec="seconds")}})
    return True


def without_forgotten(text: str, at: str, items: list[dict]) -> str:
    text = text or ""
    for f in items:
        if (at or "") <= f["at"] and text.strip() != f["new"]:
            text = scrub_text(text, f["old"])
    return text


def redact_fields(row: dict, at: str, items: list[dict], *fields: str) -> dict:
    """Redact strings or string lists in derived summaries without changing the stored source."""
    out = dict(row)
    for k in fields:
        val = out.get(k)
        if isinstance(val, str):
            out[k] = without_forgotten(val, at, items)
        elif isinstance(val, list):
            out[k] = [text for v in val if isinstance(v, str) and (text := without_forgotten(v, at, items))]
    return out


def context_entries(store: Store, rows: list[dict], historical_intent: bool = False) -> list[dict]:
    gone = forgotten(store)
    planned = not historical_intent and (store.profile().get("north_star") or store.c.execute("SELECT 1 FROM wish LIMIT 1").fetchone())
    out = []
    for m in rows:
        if planned and m["source"] == "onboarding" and m["kind"] == "intent":
            continue
        # Explicit current text can reintroduce a fact, even if an older copy was forgotten.
        at = m["updated_at"] if m["source"] in Store.PROTECTED_SOURCES else m["created_at"]
        text = without_forgotten(m["text"], at, gone)
        if text:
            out.append({**m, "text": text})
    return out


def blocked(text: str, items: list[dict], day: str) -> bool:
    return any(f["at"][:10] >= day and text.strip() != f["new"] and scrub_text(text, f["old"]) != text
               for f in items)


# ---------------------------------------------------------------- 给对话用的整份记忆 ----
# 以前每轮只放「固定要点」（≤700 字）再按字面检索几条，检索常常对不上、甚至对错（「你还记得我喜欢吃什么」对上「不喜欢被打鸡血」）。
# 现在：记得的事不多时（大多数人几十条、两千字以内），整份按「了解你」的六类放进系统提示，模型自己判断哪条有用；
# 这一段只在记忆变了时才变，能命中缓存。超出预算时，相处的小规矩一定全放，其余按类别、新的在前放到预算为止，
# 放不下的（多半是较早的「最近发生的事」）才用检索补。
MEM_BUDGET = 2400
CAT_ORDER = ["rules", "self", "people", "effort", "likes", "recent"]
CAT_TITLE = {"rules": "相处的小规矩（必须遵守）", "self": "关于 TA 自己", "people": "在意的人", "effort": "在努力的事",
             "likes": "喜好和习惯", "recent": "最近发生的事"}
GUESS_SHOWN = 5


def memory_doc(store: Store, budget: int = MEM_BUDGET) -> tuple[str, set]:
    """返回 (放进系统提示的整份记忆, 放进去了的记忆 id)。"""
    from .portrait import cat_of
    rows = context_entries(store, store.memories(statuses=("active",), limit=400))          # 新的在前
    groups = {c: [] for c in CAT_ORDER}
    for m in rows:
        groups[cat_of(m)].append(m)
    prot = Store.PROTECTED_SOURCES
    used, shown, parts = 0, set(), []
    for c in CAT_ORDER:
        lines = []
        for m in sorted(groups[c], key=lambda m: m["source"] not in prot):   # TA 亲口让记的、确认过的排前；同一档里保持新的在前
            line = "- " + m["text"] + (f"（{m['created_at'][5:10]}）" if c == "recent" else "")
            if c != "rules" and used + len(line) > budget:
                if c == "recent":
                    break      # 事件按新到旧放：放不下了就停，别让一条更早的短句插到前面
                continue
            used += len(line)
            shown.add(m["id"])
            lines.append(line)
        if lines:
            parts.append(f"{CAT_TITLE[c]}：" + NL + NL.join(lines))
    guesses = context_entries(store, store.memories(statuses=("guess",), limit=GUESS_SHOWN))
    if guesses:
        parts.append("待确认的猜测（不能当事实说；别专门去问，TA 聊到相关的事时可以顺口确认一句）：" + NL
                     + NL.join("- " + m["text"] for m in guesses))
    return (NL + NL).join(parts), shown
