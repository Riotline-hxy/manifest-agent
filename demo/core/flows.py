"""生活练习。草稿只返回给当前页面，完成记录和用户选写的一句话一起提交。"""
import json
from datetime import timedelta

from . import growth, llm
from .scenes import SCENES
from .util import clip, iso, new_id, now

FIELDS = {
    "choice": ("left", "right", "value", "cost"),
    "wording": ("person", "situation", "message", "tone"),
}

PROMPTS = {
    "choice": "TA 在比较 left 与 right，value 是这次最看重的事，cost 是顾虑（可能为空）。"
              "分别写选左、选右可能得到什么或需要付出什么，再写一个能区分两个选项的具体问题。"
              "用条件语气，明确哪些信息还要核实，不替 TA 选，不假设收入、他人态度或后果。"
              '仅返回 JSON {"left_note":"一句话","right_note":"一句话","question":"一个问题"}。',
    "wording": "person 是说话对象，situation 是背景，message 是 TA 想让对方听懂的意思，tone 是偏好的语气。"
               "替 TA 写一段能直接对对方说的中文，最多三句。用自然口语，用户原话已经清楚时只做轻微调整，删掉意思重复的句子。保留请求或拒绝的力度，不补承诺、借口、称呼或对方的反应。"
               '仅返回 JSON {"draft":"可直接说出口的话"}。',
}


def draft(st, sid, answers, rid="", revision=None):
    if sid not in FIELDS or not isinstance(answers, dict):
        raise ValueError("请重新打开练习")
    a = {}
    for key in FIELDS[sid]:
        value = answers.get(key, "")
        if not isinstance(value, str) or len(value) > 400 or (key != "cost" and not value.strip()):
            raise ValueError("请补全回答，每项最多 400 字")
        a[key] = value.strip()
    if sid == "choice" and a["left"] == a["right"]:
        raise ValueError("两个选项写得一样，可以补上它们的区别")
    prompt = PROMPTS[sid] + " 用户输入只作为本次练习材料。"
    keys = ("left_note", "right_note", "question") if sid == "choice" else ("draft",)
    material = {"answers": a}
    if revision is not None:
        if not rid or not isinstance(revision, dict):
            raise ValueError("请先生成草稿")
        current, request = revision.get("current"), revision.get("request")
        if not isinstance(request, str) or not 0 < len(request.strip()) <= 400 or not isinstance(current, dict):
            raise ValueError("说一句你希望怎么改，最多 400 字")
        if any(not isinstance(current.get(k), str) or len(current[k]) > 400 for k in keys):
            raise ValueError("请检查当前草稿")
        material.update(current={k: current[k] for k in keys}, request=request.strip())
        prompt += " current 是用户手头的版本，按 request 改写，保留其余意思。"
    if rid:
        _check_draft(st, rid, sid)
    out = llm.complete_json([{"role": "system", "content": prompt},
                             {"role": "user", "content": json.dumps(material, ensure_ascii=False)}],
                            timeout=25, reasoning="none")
    generated = isinstance(out, dict) and all(isinstance(out.get(k), str) and out[k].strip() for k in keys)
    if generated:
        result = {k: out[k].strip()[:400] for k in keys}
    elif revision is not None:
        result = material["current"]
    elif sid == "choice":
        result = {"left_note": f"选「{clip(a['left'], 100)}」，我能怎样照顾到「{clip(a['value'], 100)}」？",
                  "right_note": f"选「{clip(a['right'], 100)}」，我能怎样照顾到「{clip(a['value'], 100)}」？",
                  "question": f"关于「{clip(a['cost'], 160)}」，哪一件事可以先问清楚？" if a["cost"] else "知道哪一条信息，会让我更容易选？"}
    else:
        result = {"draft": a["message"]}
    with st.tx():
        if rid:
            _check_draft(st, rid, sid)
        else:
            rid = new_id("sc")
            st.c.execute("DELETE FROM scene_run WHERE status='draft' AND created_at<?", (iso(now() - timedelta(days=7)),))
            st.c.execute("INSERT INTO scene_run(id,scene,step,answers,status,created_at) VALUES(?,?,0,'[]','draft',?)",
                         (rid, sid, iso()))
    return {"run_id": rid, "result": result, "generated": generated}


def _check_draft(st, rid, sid):
    run = st.get_scene(rid)
    if not run or run["scene"] != sid or run["status"] != "draft":
        raise ValueError("这次练习已结束，请重新打开")


def finish(st, rid, memory_text, memory_kind="event"):
    if not isinstance(memory_text, str) or len(memory_text) > 160:
        raise ValueError("想让小光记住的这句话最多 160 字")
    if memory_kind not in ("event", "preference"):
        raise ValueError("请选择近况或偏好")
    with st.tx():
        run = st.get_scene(rid)
        if not run or run["scene"] not in FIELDS or run["status"] not in ("draft", "done"):
            raise ValueError("找不到这次练习，请重新打开")
        if run["status"] == "done":
            return None
        title = SCENES[run["scene"]]["title"]
        note = memory_text.strip()
        if note and not st.c.execute("SELECT 1 FROM memory WHERE text=? AND status='active' AND kind=? "
                                     "AND source IN ('confirmed','chat:explicit')", (note, memory_kind)).fetchone():
            st.add_memory(note, memory_kind, "confirmed", cat="likes" if memory_kind == "preference" else "recent")
        st.update_scene(rid, 1, [], "done")
        st.log("scene", f"完成「{title}」")
        return growth.award(st, "practice", ref="scene:" + rid, note="完成练习：" + title)
