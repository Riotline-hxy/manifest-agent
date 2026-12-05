"""蜕变报告（14 / 30 天）。

会议要的是「惊喜感」，不是统计表。做法：先用确定性规则从真实记录里算出
故事节点和一条惊喜句（creative §D），再让模型只在这些已核实的事实上写信。
每个节点都带 sources，界面可以逐条核对——这样「不是流水账」和「不编造」
可以同时成立。数据不足时报告 empty，不给假故事。
"""
from __future__ import annotations

from collections import Counter
from datetime import timedelta

from . import llm
from .store import Store
from .util import clip, now, parse_iso, tokens

THEME_WORDS = ["朋友", "室友", "家人", "妈妈", "爸爸", "同学", "老师", "写作", "读书", "运动", "跑步", "早起", "睡觉",
               "英语", "画画", "音乐", "做饭", "散步", "猫", "狗", "天气", "阳光", "咖啡", "奶茶", "课", "考试", "作业", "表达"]

PERIODS = (14, 30)


def theme_word(texts: list[str]) -> str | None:
    c = Counter()
    for t in texts:
        for w in THEME_WORDS:
            if w in t:
                c[w] += 1
    if c:
        w, n = c.most_common(1)[0]
        return w if n >= 2 else None
    c = Counter(tok for t in texts for tok in tokens(t) if len(tok) == 2)
    common = [w for w, n in c.most_common(5) if n >= 2]
    return common[0] if common else None


def build(store: Store, days: int = 14, with_letter: bool = True) -> dict:
    days = 30 if int(days) >= 30 else 14
    p = store.profile()
    since = now() - timedelta(days=days)

    def recent(xs, key):
        return [x for x in xs if (parse_iso(x.get(key)) or since) >= since]

    from . import journey, loop

    current = journey.wishes(store)
    star = loop.north_star(store)
    direction = star.get("text") or "、".join(w["title"] for w in current)
    why = star.get("why") or ""
    rest = [r for r in recent(store.records(500), "created_at") if r["type"] == "rest"]
    good = recent(journey.moments(store, limit=500), "created_at")   # 这段时间留下的瞬间（新的在前）
    done = [dict(s) for s in store.c.execute(
        "SELECT * FROM step WHERE status='done' AND coalesce(nullif(completion_day,''),substr(done_at,1,10))>=? "
        "ORDER BY done_at DESC", (since.date().isoformat(),))]
    reached = [m for m in journey.milestones(store) if m["status"] == "done" and m["done_at"] and (parse_iso(m["done_at"]) or since) >= since]
    growth_rows = [dict(r) for r in store.c.execute(
        "SELECT * FROM xp WHERE created_at >= ?", (since.isoformat(timespec="seconds"),))]
    xp_sum = sum(int(r["amount"]) for r in growth_rows)
    rest_days = {r["day"] for r in rest}
    checkins = [dict(r) for r in store.c.execute(
        "SELECT h.title, l.day FROM habit_log l JOIN habit h ON h.id=l.habit_id WHERE l.day >= ?", (since.date().isoformat(),))]

    nodes = []          # 故事节点，每条带可核对来源
    surprise = None
    w = theme_word([r["text"] for r in good])
    if len(good) >= 3 and w:
        surprise = f"你留下的瞬间里，「{w}」出现得最多。也许它比你以为的更重要。"
    elif rest and done:
        surprise = f"这段时间你给自己放了 {len(rest_days)} 天假，可小步还是完成了 {len(done)} 个。慢下来并没有让你停下。"
    elif reached:
        surprise = f"这段时间，你到达了「{reached[-1]['title']}」。"
    elif good:
        surprise = f"这段时间最早的一个瞬间是「{clip(good[-1]['text'], 24)}」。那时候你可能没想到，会一直留下去。"

    if direction:
        nodes.append({"kind": "start", "label": "现在的方向", "title": direction, "text": why,
                      "sources": [{"type": "profile", "text": "蜕变计划里的北极星" if star else "蜕变计划里的愿望"}]})
    if good:
        first = good[-1]
        nodes.append({"kind": "moment", "label": "第一个瞬间", "title": clip(first["text"], 40), "photo": first.get("photo") or "",
                      "text": first["day"], "sources": [{"type": "moment", "id": first["id"], "text": first["text"]}]})
    if checkins:
        top = max({c["title"] for c in checkins}, key=lambda t: sum(1 for c in checkins if c["title"] == t))
        nodes.append({"kind": "action", "label": "一直在做的事", "title": f"习惯打卡 {len(checkins)} 次",
                      "text": f"其中「{clip(top, 16)}」做了 {sum(1 for c in checkins if c['title'] == top)} 次",
                      "sources": [{"type": "habit", "text": f"{c['day'][5:]} {c['title']}"} for c in checkins[-4:]]})
    if done:
        nodes.append({"kind": "action", "label": "真实做过的事", "title": f"完成了 {len(done)} 个小步",
                      "text": "、".join(clip(s["title"], 16) for s in done[:3]),
                      "sources": [{"type": "step", "id": s["id"], "text": s["title"]} for s in done[:4]]})
    if reached:
        nodes.append({"kind": "action", "label": "到达的站点", "title": f"到达了 {len(reached)} 个站点",
                      "text": "、".join(m["title"] for m in reached[:4]),
                      "sources": [{"type": "milestone", "id": m["id"], "text": m["title"]} for m in reached]})
    if rest_days:
        nodes.append({"kind": "rest", "label": "慢下来的日子", "title": f"{len(rest_days)} 天",
                      "text": "这些天你好好休息了，所有进度都还在。",
                      "sources": [{"type": "record", "text": "休息日记录"}]})
    if len(good) >= 2 and w:
        nodes.append({"kind": "theme", "label": "反复出现的词", "title": w,
                      "text": "它在你留下的瞬间里出现了不止一次。",
                      "sources": [{"type": "moment", "id": r["id"], "text": r["text"]} for r in good[:5]]})

    facts = {
        "days": days, "name": p.get("nickname") or "", "agent": p.get("agent_name") or "小光",
        "intent": direction, "why": why, "reached": len(reached),
        "reached_samples": [m["title"] for m in reached[:4]],
        "moments": len(good), "rest": len(rest_days), "done": len(done), "checkins": len(checkins),
        "xp": xp_sum,
        "moment_samples": [clip(r["text"], 30) for r in good[:4]],
        "done_samples": [clip(s["title"], 24) for s in done[:4]],
        "first_traits": p.get("traits") or [],
        "surprise": surprise,
    }

    letter = None
    has_progress = bool(good or done or reached or checkins or rest_days)
    if with_letter and has_progress:
        out = llm.complete_json([
            {"role": "system", "content": (
                "你是显化陪伴 agent，要给用户写一段蜕变回顾。只使用给出的事实，不要编造任何事件或数字。"
                "要求：90–150 字，第二人称，温暖但克制，不用感叹号堆砌；先说一个具体的变化，再引用一个有记录的瞬间、行动或站点；"
                "最后一句指向下一阶段，但不布置任务；不要用「不是……而是……」这类转折句式。另给一个 ≤12 字的标题。只输出 JSON：{\"title\":\"...\",\"letter\":\"...\"}")},
            {"role": "user", "content": str(facts)},
        ], timeout=30)
        if out and out.get("letter"):
            letter = {"title": clip(out.get("title") or "", 20), "text": clip(out["letter"], 300)}

    if not letter:
        if has_progress:
            rest_in_surprise = bool(surprise and "放了" in surprise)
            body = (f"这 {days} 天里，你留下了 {len(good)} 个瞬间，完成了 {len(done)} 个小步"
                    + (f"，到达了 {len(reached)} 个站点" if reached else "")
                    + (f"，习惯打卡 {len(checkins)} 次" if checkins else "")
                    + (f"，也给自己放了 {len(rest_days)} 天假" if rest_days and not rest_in_surprise else "") + "。")
            if surprise:
                body += surprise
            body += "下一段不用更快，保持这样就好。"
            letter = {"title": f"这 {days} 天的你", "text": body}
        else:
            letter = None

    days_in = store.counts()["days"]
    return {"period": days, "narrative": letter, "nodes": nodes, "facts": facts,
            "surprise": surprise, "empty": not has_progress,
            "ready": days_in >= days, "days_in": days_in,
            "xp": xp_sum,
            "periods": [{"days": d, "ready": days_in >= d, "label": f"{d} 天"} for d in PERIODS]}
