"""成长闭环（v4 蜕变计划）：北极星 → 愿望 → 里程碑 → 本周日程卡 → 启动小步；周回顾接回下一周。

  - 北极星：profile.north_star {text, why, at}。最高一层，一般不改；改走「重新规划」或 TA 自己编辑。
  - 愿望 / 里程碑：沿用 wish / milestone 表。每个愿望「正在走」的里程碑 = 排在最前、还没到达的那个。
  - 日程卡：沿用 step 表，一张卡 = 一次要做的事。scheduled_day + start_at（HH:MM，空 = 那天随时）+ minutes；
    milestone_id 挂在哪个里程碑下；starter 是启动小步（只是提示，不打勾）。
  - 习惯 = 每周自动发的卡：「每周 3 次」到了新的一周就是 3 张还没排的卡（habit_id + week），TA 自己拖进时间表。
    小光不替 TA 排时间，除非 TA 点「帮我安排」。删掉的卡不会再补回来；上周没做的习惯卡新的一周换一批，不堆积。
    做完一张习惯卡 = 那天给这个习惯打了卡（小镇、每日任务照旧算），经验只按这张卡给一次。
  - 待安排：没排日子的卡，以及排在过去却没做的卡（退回待安排，不算逾期，不提醒）。
  - 周回顾：上周的事实（做了几张、多少分钟、几天有行动、每个愿望各几张）+ TA 选「下周怎么走」：
    照这个节奏 / 轻一点（没做到一半的习惯降一档）/ 想换个方向（打开重新规划）。不强制每周都要做。
"""
from __future__ import annotations

import hashlib
import json
import re
from datetime import date, timedelta

from . import journey
from .util import clip, day_key, iso, new_id, now

MAX_POOL_ADD = 7          # 一次最多加几张同样的卡
SLOTS = {"morning": ("早上", "08:00"), "noon": ("中午", "12:30"), "afternoon": ("下午", "15:00"), "evening": ("傍晚", "18:30"), "night": ("睡前", "21:30")}
DEFAULT_MIN = 30


# ---------------------------------------------------------------- 日子 ----

def monday(d: date | str | None = None) -> date:
    d = date.fromisoformat(d[:10]) if isinstance(d, str) else (d or now().date())
    return d - timedelta(days=d.weekday())


def _hm(v) -> str:
    """HH:MM，按 15 分钟对齐；空 = 那天随时。"""
    if v in (None, ""):
        return ""
    m = re.fullmatch(r"(\d{1,2}):(\d{2})", str(v).strip())
    if not m or int(m[1]) > 23 or int(m[2]) > 59:
        raise ValueError("时间不对")
    t = int(m[1]) * 60 + int(m[2])
    t = min(23 * 60 + 45, round(t / 15) * 15)
    return f"{t // 60:02d}:{t % 60:02d}"


def _mins(t: str) -> int:
    return int(t[:2]) * 60 + int(t[3:5])


def _minutes(v, default=DEFAULT_MIN) -> int:
    try:
        return max(5, min(240, int(v)))
    except (TypeError, ValueError):
        return default


# ---------------------------------------------------------------- 北极星 ----

def north_star(st) -> dict:
    ns = st.profile().get("north_star") or {}
    return ns if isinstance(ns, dict) and ns.get("text") else {}


# 生活轮的六块：北极星是一整个生活的样子，不只一句话（前端 loopflow.js / plan.js 有同一份）
AREAS = {"body": "身体与作息", "work": "工作与学业", "mind": "情绪与内心", "relation": "关系与陪伴",
         "grow": "兴趣与成长", "life": "生活与财务"}


def set_north_star(st, text: str, why: str = "", extra: dict | None = None) -> dict:
    """北极星 = 一句话（headline）+ 画像：那时的你在几个方面的样子（facets）、为什么重要（why）、
    现在的起点（now）、要照顾到的现实（limits）、建档时给生活六块打的分（wheel，1–5）。
    只改那一句话时（北极星页的铅笔），画像其他部分保留。"""
    text = clip((text or "").strip(), 40)
    if not text:
        raise ValueError("写一句你向往的样子")
    old = north_star(st)
    ns = {**old, "text": text, "why": clip((why or "").strip(), 80) if why is not None else old.get("why", ""), "at": iso()}
    e = extra if isinstance(extra, dict) else {}
    if "facets" in e:
        ns["facets"] = [{"area": f.get("area") if f.get("area") in AREAS else "life", "text": clip(str(f.get("text") or "").strip(), 40)}
                        for f in (e.get("facets") or []) if isinstance(f, dict) and str(f.get("text") or "").strip()][:6]
    if "now" in e:
        ns["now"] = clip(str(e.get("now") or "").strip(), 80)
    if "limits" in e:
        ns["limits"] = [clip(str(x).strip(), 30) for x in (e.get("limits") or []) if str(x).strip()][:5]
    if isinstance(e.get("wheel"), dict):
        w = {}
        for k, v in e["wheel"].items():
            try:
                if k in AREAS:
                    w[k] = max(1, min(5, int(v)))
            except (TypeError, ValueError):
                pass
        ns["wheel"] = w
    st.set_profile({"north_star": ns})
    st.log("journey", ("改了北极星：" if old else "定下北极星：") + text)
    return ns


def clean_slots(values) -> list:
    return [s for s in SLOTS if s in values] if isinstance(values, list) else []


def wish_slots(settings, wid, day=None) -> list:
    override = settings["weekly_slots"].get(monday(day).isoformat(), {})
    return override.get(wid, settings["wish_slots"].get(wid, []))


def slot_times(settings, slots) -> list:
    return [SLOTS[s][1] for s in slots or settings["slots"]]


def prefs(st) -> dict:
    p = st.profile().get("loop_prefs") or {}
    slots = clean_slots(p.get("slots")) or ["evening"]
    saved = p.get("wish_slots") if isinstance(p.get("wish_slots"), dict) else {}
    week = monday()
    recent = {week.isoformat(), (week - timedelta(days=7)).isoformat()}
    weekly = {date_key: {k: clean_slots(v) for k, v in overrides.items()}
              for date_key, overrides in (p.get("weekly_slots") or {}).items()
              if date_key in recent and isinstance(overrides, dict)}
    return {"slots": slots, "wish_slots": {k: clean_slots(v) for k, v in saved.items()}, "weekly_slots": weekly,
            "minutes_week": int(p.get("minutes_week") or 0)}


def plan_context(st, week: date | None = None) -> list[str]:
    p = st.profile()
    star = north_star(st)
    lines = []
    if star:
        lines.append(f"北极星（一年后向往的生活）：{star['text']}")
        if star.get("limits"):
            lines.append("计划要照顾的现实：" + "、".join(star["limits"]))
    wk = week or monday()
    reviews = p.get("loop_reviews") or {}
    for offset in (7, 14):
        key = (wk - timedelta(days=offset)).isoformat()
        review = reviews.get(key) or {}
        answers = review.get("answers") or {}
        notes = [str(answers[k]) for k in ("reason", "station_note", "note", "revision") if answers.get(k)]
        if review.get("note"):
            notes.append(review["note"])
        if notes:
            week_of_plan = (date.fromisoformat(key) + timedelta(days=7)).isoformat()
            lines.append(f"用户给 {week_of_plan} 这一周的安排留的话（仅适用当周）：{'；'.join(notes)}")
    if p.get("loop_focus") and p.get("loop_focus_week") == wk.isoformat():
        lines.append(f"{wk.isoformat()} 这一周的重点：{p['loop_focus']}")
    return lines


def card_text(st, c: dict) -> str:
    start = c.get("start_at") or ""
    day = c.get("scheduled_day") or ""
    station = st.c.execute("SELECT title FROM milestone WHERE id=? AND wish_id=?",
                           (c.get("milestone_id"), c.get("wish_id"))).fetchone()
    when = f"{day} {start or '当天随时'}" if day else "待安排"
    details = [when, f"{c.get('minutes') or DEFAULT_MIN} 分钟"]
    if station:
        details.append(f"通往「{station[0]}」")
    if c.get("starter"):
        details.append(f"启动小步：{c['starter']}")
    return f"[{c['id']}] {c['title']}（{'，'.join(details)}）"


# ---------------------------------------------------------------- 卡 ----

def _card(r) -> dict:
    c = dict(r)
    c["minutes"] = int(c.get("minutes") or 0) or DEFAULT_MIN
    return c


def get_card(st, cid: str) -> dict | None:
    r = st.c.execute("SELECT * FROM step WHERE id=?", (cid,)).fetchone()
    return _card(r) if r else None


LIVE_WISH = "(coalesce(wish_id,'')='' OR wish_id IN (SELECT id FROM wish WHERE archived=0))"
LIVE_CARD = LIVE_WISH + " AND (coalesce(habit_id,'')='' OR habit_id IN (SELECT id FROM habit WHERE archived=0))"


def active_steps(st) -> list[dict]:
    return [_card(r) for r in st.c.execute(
        f"SELECT * FROM step WHERE status='todo' AND {LIVE_CARD} ORDER BY created_at DESC, rowid DESC")]


def current_station(st, wish_id: str) -> str:
    return next((m["id"] for m in journey.milestones(st, wish_id) if m["status"] != "done"), "") if wish_id else ""


def _check_wish(st, wish_id: str, milestone_id: str) -> tuple[str, str]:
    wish_id = str(wish_id or "")
    milestone_id = str(milestone_id or "")
    if milestone_id:
        m = st.c.execute("SELECT wish_id FROM milestone WHERE id=?", (milestone_id,)).fetchone()
        if not m:
            raise ValueError("没有这个里程碑")
        if wish_id and wish_id != m["wish_id"]:
            raise ValueError("这个站点不属于该愿望")
        wish_id = wish_id or m["wish_id"]
    if wish_id and not any(w["id"] == wish_id for w in journey.wishes(st)):
        raise ValueError("没有这个愿望")
    return wish_id, milestone_id


def _insert(st, title: str, wish_id: str = "", milestone_id: str = "", minutes: int = DEFAULT_MIN, starter: str = "",
            day: str = "", start: str = "", habit_id: str = "", week: str = "", why: str = "") -> str:
    sid = new_id("s")
    st.c.execute("INSERT INTO step(id, title, why, status, wish, due_day, created_at, wish_id, scheduled_day, start_at, minutes, "
                 "milestone_id, habit_id, week, starter) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                 (sid, clip(title, 40), clip(why, 160), "todo", "", day_key(), iso(), wish_id, day, start, minutes,
                  milestone_id, habit_id, week, clip(starter or "", 60)))
    return sid


def add_card(st, title: str, wish_id: str = "", milestone_id: str = "", minutes=DEFAULT_MIN, starter: str = "",
             count=1, weekly: bool = False, day: str = "", start: str = "", why: str = "") -> list[dict]:
    """加卡。count 张一样的（还没排）；weekly=True：每周都要做 count 次，存成习惯，这周的卡马上发下来。"""
    title = clip((title or "").strip(), 40)
    if not title:
        raise ValueError("写一下要做什么")
    wish_id, milestone_id = _check_wish(st, wish_id, milestone_id)
    minutes = _minutes(minutes)
    try:
        count = max(1, min(MAX_POOL_ADD, int(count or 1)))
    except (TypeError, ValueError):
        count = 1
    with st.tx():
        if weekly:
            h = journey.add_habit(st, wish_id, title, "daily" if count >= 7 else "weekly", min(count, 6))
            st.c.execute("UPDATE habit SET cue=? WHERE id=?", (f"{minutes}|{milestone_id}|{clip(starter or '', 60)}", h["id"]))
            seed_habits(st)
            return [get_card(st, r[0]) for r in st.c.execute(
                "SELECT id FROM step WHERE habit_id=? AND week=? ORDER BY rowid", (h["id"], monday().isoformat()))]
        day = journey.schedule_day(day) if day else ""
        start = _hm(start) if day else ""
        ids = []
        for _ in range(count):
            cid = _insert(st, title, wish_id, milestone_id, minutes, starter, day, week=monday().isoformat(), why=why)
            if start:
                place(st, cid, day, start, "24:00" if count > 1 else "")
            ids.append(cid)
        st.log("plan", f"加了日程卡：{title}" + (f" ×{count}" if count > 1 else ""))
        return [get_card(st, cid) for cid in ids]


def edit_card(st, cid: str, patch: dict) -> dict:
    c = get_card(st, cid)
    if not c or c["status"] != "todo":
        raise ValueError("这张卡已经做完或不在了")
    fields = {}
    if patch.get("title"):
        fields["title"] = clip(str(patch["title"]).strip(), 40)
    if "minutes" in patch:
        fields["minutes"] = _minutes(patch["minutes"], c["minutes"])
    if "starter" in patch:
        fields["starter"] = clip(str(patch["starter"] or "").strip(), 60)
    if "wish_id" in patch or "milestone_id" in patch:
        fields["wish_id"], fields["milestone_id"] = _check_wish(st, patch.get("wish_id", c["wish_id"]), patch.get("milestone_id", ""))
        if c["habit_id"] and fields["wish_id"] != c["wish_id"]:
            raise ValueError("每周重复的任务不能移动到另一个愿望，可以重新添加一张")
    with st.tx():
        if not st.c.execute(f"SELECT 1 FROM step WHERE id=? AND status='todo' AND {LIVE_CARD}", (cid,)).fetchone():
            raise ValueError("这张卡已经收起了")
        if "minutes" in fields and c["scheduled_day"] and c["start_at"]:
            _free(st, c["scheduled_day"], c["start_at"], fields["minutes"], skip=cid)
        if fields:
            st.c.execute("UPDATE step SET " + ",".join(f"{k}=?" for k in fields) + " WHERE id=?", (*fields.values(), cid))
    return get_card(st, cid)


def _overlap(st, day: str, start: str, minutes: int, skip: str = "") -> dict | None:
    a, b = _mins(start), _mins(start) + minutes
    for r in st.c.execute(f"SELECT * FROM step WHERE scheduled_day=? AND start_at!='' AND "
                          f"(status='done' OR (status='todo' AND {LIVE_CARD})) AND id!=?", (day, skip)):
        c = _card(r)
        x = _mins(c["start_at"])
        if x < b and a < x + c["minutes"]:
            return c
    return None


def _free(st, day: str, start: str, minutes: int, skip: str = "") -> None:
    hit = _overlap(st, day, start, minutes, skip)
    if hit:
        raise ValueError(f"这个时段已经有「{hit['title']}」了")
    if _mins(start) + minutes > 24 * 60:
        raise ValueError("过了午夜啦，往前放一点")


def _first_free(st, day: str, minutes: int, start: int, end: int, skip: str = "") -> str:
    """在 [start, end) 里从前往后找第一个放得下的时间（15 分钟一格）；找不到返回空。"""
    t = start
    while t < end and t + minutes <= 24 * 60:
        hm = f"{t // 60:02d}:{t % 60:02d}"
        if not _overlap(st, day, hm, minutes, skip):
            return hm
        t += 15
    return ""


def place(st, cid: str, day: str, start: str = "", until: str = "") -> dict:
    """拖进日程表，每张卡都有具体时间：
    - 给了 start 和 until（拖进表格的某一格，比如 18:00–20:00）：放在这一格里第一个空着的时间；
    - 只给 start：就放在那个时间；
    - 都不给（拖到日期上）：照 TA 精力好的时段找一个空位。"""
    with st.tx():
        c = get_card(st, cid)
        if not c or not st.c.execute(f"SELECT 1 FROM step WHERE id=? AND status='todo' AND {LIVE_CARD}", (cid,)).fetchone():
            raise ValueError("这张卡已经做完或不在了")
        day = journey.schedule_day(day)
        if not day:
            raise ValueError("选一天")
        if start and until:
            a, b = _mins(_hm(start)), _mins(_hm(until)) if until != "24:00" else 24 * 60
            start = _first_free(st, day, c["minutes"], a, b, skip=cid)
            if not start:
                raise ValueError("这个时段排满了，换一格吧")
        elif start:
            start = _hm(start)
            _free(st, day, start, c["minutes"], skip=cid)
        else:
            settings = prefs(st)
            preferred = wish_slots(settings, c["wish_id"], day)
            slots = slot_times(settings, preferred)
            strict = bool(preferred)
            start = _slot(st, day, c["minutes"], slots, now().date(), skip=cid, strict=strict)
            if not start and not strict:
                start = _first_free(st, day, c["minutes"], 7 * 60, 23 * 60, skip=cid)
            if not start:
                raise ValueError("这天没有合适的空档，换一天或指定时间吧")
        st.c.execute("UPDATE step SET scheduled_day=?, start_at=?, rest_from='' WHERE id=?", (day, start, cid))
        return get_card(st, cid)


def unplace(st, cid: str) -> dict:
    c = get_card(st, cid)
    if not c or c["status"] != "todo":
        raise ValueError("做完的卡先撤销完成，再放回去")
    with st.lock:
        st.c.execute("UPDATE step SET scheduled_day='', start_at='', rest_from='' WHERE id=?", (cid,))
    return get_card(st, cid)


def copy_to(st, cid: str, days: list) -> dict:
    """复制到这几天，尽量同一个时间；那个时间有别的事，就往后找最近的空位。"""
    c = get_card(st, cid)
    if not c:
        raise ValueError("没有这张卡")
    made, moved = [], 0
    settings = prefs(st)
    with st.lock:
        for d in list(dict.fromkeys(days or []))[:7]:
            d = journey.schedule_day(d)
            if not d:
                continue
            preferred = wish_slots(settings, c["wish_id"], d)
            times = slot_times(settings, preferred)
            base = _mins(c["start_at"] or times[0])
            if not c["start_at"] and preferred:
                start = _slot(st, d, c["minutes"], times, now().date(), strict=True)
            else:
                start = _first_free(st, d, c["minutes"], base, 24 * 60) or _first_free(st, d, c["minutes"], 6 * 60, base)
            if not start:
                continue
            moved += start != hm_of(base)
            made.append(_insert(st, c["title"], c["wish_id"], c["milestone_id"], c["minutes"], c["starter"], d, start))
    if made:
        st.log("plan", f"把「{c['title']}」复制到 {len(made)} 天")
    return {"made": len(made), "loose": moved}


def hm_of(m: int) -> str:
    return f"{m // 60:02d}:{m % 60:02d}"


def duplicate(st, cid: str) -> dict:
    """再来一张（还没排）。"""
    c = get_card(st, cid)
    if not c:
        raise ValueError("没有这张卡")
    with st.lock:
        nid = _insert(st, c["title"], c["wish_id"], c["milestone_id"], c["minutes"], c["starter"])
    return get_card(st, nid)


def remove(st, cid: str) -> dict:
    c = get_card(st, cid)
    if not c or c["status"] not in ("todo", "dropped"):
        raise ValueError("这张卡已完成或不在待办里")
    with st.lock:
        st.c.execute("UPDATE step SET status='dropped' WHERE id=?", (cid,))
    st.log("plan", "删掉了一张卡：" + c["title"])
    return c


def stop_habit(st, cid: str) -> dict:
    """「以后每周不用再发了」：习惯收起来，这周还没做的同款卡也收走。"""
    c = get_card(st, cid)
    if not c or not c["habit_id"]:
        raise ValueError("这张卡不是每周重复的")
    with st.tx():
        journey.edit_habit(st, c["habit_id"], {"archived": True})
        n = st.c.execute("UPDATE step SET status='dropped' WHERE habit_id=? AND status='todo' AND week>=?",
                         (c["habit_id"], monday().isoformat())).rowcount
    return {"dropped": n}


def completion_day(c: dict) -> str:
    done_at = (c.get("done_at") or "")[:10]
    return c.get("completion_day") or min(c.get("scheduled_day") or done_at, done_at)


def done(st, cid: str, undo: bool = False, day: str = "") -> dict:
    """所有入口共用同一张完成记录，以及这一张卡对应的打卡日期。"""
    with st.tx():
        c = get_card(st, cid)
        if not c or c["status"] not in ("todo", "done"):
            raise ValueError("没有这张卡")
        if undo:
            if c["status"] != "done":
                return c
            recorded = completion_day(c)
            st.set_step(cid, "todo")
            st.c.execute("UPDATE step SET completion_day='' WHERE id=?", (cid,))
            if c["habit_id"] and recorded:
                others = st.c.execute("SELECT * FROM step WHERE habit_id=? AND status='done'", (c["habit_id"],))
                if not any(completion_day(dict(r)) == recorded for r in others):
                    journey.check_habit(st, c["habit_id"], recorded, undo=True)
        elif c["status"] == "todo":
            if not st.c.execute(f"SELECT 1 FROM step WHERE id=? AND {LIVE_CARD}", (cid,)).fetchone():
                raise ValueError("这张卡已经收起了")
            scheduled = day or c["scheduled_day"] or day_key()
            day = day or min(scheduled, day_key())
            start = (c["start_at"] or "") if c["scheduled_day"] == scheduled else ""
            st.set_step(cid, "done")
            if not start and scheduled <= day_key():
                t = now()
                pos = t.hour * 60 + (t.minute // 15) * 15
                start = _first_free(st, scheduled, c["minutes"], pos, 1440, cid)
            st.c.execute("UPDATE step SET completion_day=?, scheduled_day=?, start_at=?, rest_from='' WHERE id=?",
                         (day, scheduled, start, cid))
            if c["habit_id"]:
                journey.check_habit(st, c["habit_id"], day)
            st.log("plan", "完成了：" + c["title"])
        return get_card(st, cid)


def completion_xp(st, c: dict) -> dict | None:
    from . import growth

    day = completion_day(c)
    if c["habit_id"] and st.c.execute("SELECT 1 FROM xp WHERE ref=?", (f"habit:{c['habit_id']}:{day}",)).fetchone():
        return None
    return growth.award(st, "action", ref="step:" + c["id"], note="完成：" + c["title"])


def check_habit(st, hid: str, day: str = "", undo: bool = False) -> tuple[bool, dict | None]:
    day = journey._valid_day(day)
    with st.tx():
        logged = st.c.execute("SELECT 1 FROM habit_log WHERE habit_id=? AND day=?", (hid, day)).fetchone()
        if undo:
            for row in st.c.execute("SELECT * FROM step WHERE habit_id=? AND status='done'", (hid,)).fetchall():
                if completion_day(dict(row)) == day:
                    done(st, row["id"], undo=True)
            journey.check_habit(st, hid, day, undo=True)
            return False, None
        if not any(h["id"] == hid for h in journey.habits(st)):
            raise ValueError("没有这个进行中的习惯")
        if day > day_key():
            raise ValueError("还没到这一天")
        wk = monday(day)
        seed_habits(st, wk)
        card = st.c.execute(
            "SELECT id FROM step WHERE habit_id=? AND status IN ('todo','expired') "
            "AND (scheduled_day=? OR (week=? AND (coalesce(scheduled_day,'')='' OR substr(scheduled_day,1,10) BETWEEN ? AND ?))) "
            "ORDER BY scheduled_day=? DESC, coalesce(scheduled_day,'')='' DESC, scheduled_day, start_at, rowid LIMIT 1",
            (hid, day, wk.isoformat(), wk.isoformat(), (wk + timedelta(days=6)).isoformat(), day)).fetchone()
        completed = st.c.execute("SELECT * FROM step WHERE habit_id=? AND status='done'", (hid,)).fetchall()
        if any(completion_day(dict(r)) == day for r in completed):
            return False, None
        if not card:
            h = dict(st.c.execute("SELECT * FROM habit WHERE id=?", (hid,)).fetchone())
            minutes, ms, starter = _habit_shape(h)
            if ms and not st.c.execute("SELECT 1 FROM milestone WHERE id=? AND wish_id=?", (ms, h["wish_id"])).fetchone():
                ms = current_station(st, h["wish_id"])
            cid = _insert(st, h["title"], h["wish_id"], ms, minutes, starter, week=wk.isoformat(), habit_id=hid, day=day)
        else:
            cid = card["id"]
            st.c.execute("UPDATE step SET status='todo' WHERE id=? AND status='expired'", (cid,))
        c = done(st, cid, day=day)
        return not logged, completion_xp(st, c) if not logged else None


# ---------------------------------------------------------------- 习惯 → 每周的卡 ----

def _habit_shape(h: dict) -> tuple[int, str, str]:
    """habit.cue 存「分钟|里程碑|启动小步」（v4 起）；旧习惯的 cue 是「起床后」这种，当成启动提示。"""
    cue = h.get("cue") or ""
    if cue.count("|") >= 2:
        m, ms, starter = cue.split("|", 2)
        return _minutes(m), ms, starter
    return DEFAULT_MIN, "", (f"{cue}，先做第一下" if cue else "")


def seed_habits(st, week: date | None = None) -> int:
    """这一周的习惯卡发够：每个习惯这周该有 N 张（删掉的也算数，不补）。上几周没做、没排到这周的习惯卡收走。"""
    wk = monday(week)
    if wk < monday() or wk > monday() + timedelta(days=7):      # 只发这周和下周的
        return 0
    wks = wk.isoformat()
    made = 0
    with st.tx():
        if wk == monday():
            # 上几周没做的习惯卡：标成 expired（不是删掉）——周回顾里还算「计划了没做到」
            st.c.execute("UPDATE step SET status='expired' WHERE habit_id!='' AND status='todo' AND week<? "
                         "AND (scheduled_day='' OR scheduled_day<?)", (wks, wks))
        for r in st.c.execute("SELECT h.* FROM habit h LEFT JOIN wish w ON w.id=h.wish_id WHERE h.archived=0 AND (h.wish_id='' OR w.archived=0)").fetchall():
            h = dict(r)
            if (h["created_at"] or "")[:10] > (wk + timedelta(days=6)).isoformat():
                continue
            need = 7 if h["freq"] == "daily" else max(1, min(6, int(h["per_week"] or 1)))
            have = st.c.execute("SELECT COUNT(*) FROM step WHERE habit_id=? AND week=?", (h["id"], wks)).fetchone()[0]
            if have >= need:
                continue
            minutes, ms, starter = _habit_shape(h)
            if ms and not st.c.execute("SELECT 1 FROM milestone WHERE id=? AND wish_id=?", (ms, h["wish_id"])).fetchone():
                ms = ""
            for _ in range(need - have):
                _insert(st, h["title"], h["wish_id"], ms, minutes, starter, habit_id=h["id"], week=wks)
                made += 1
    return made


# ---------------------------------------------------------------- 帮我安排 ----

def arrange(st, week: str | None = None) -> list[str]:
    """把待安排的卡排进这周剩下的日子：照 TA 说的精力好的时段，一天别塞太多，同一件事尽量分开几天。返回排了哪些。"""
    today = now().date()
    wk = monday(week) if week else monday()
    days = [wk + timedelta(days=i) for i in range(7)]
    days = [d.isoformat() for d in days if d >= today]
    if not days:
        return []
    settings = prefs(st)
    pool = [c for c in board_pool(st) if not c["habit_id"] or c["week"] in ("", wk.isoformat())]
    load = {d: [_card(r) for r in st.c.execute(
        f"SELECT * FROM step WHERE scheduled_day=? AND (status='done' OR (status='todo' AND {LIVE_CARD}))", (d,))]
        for d in days}
    placed = []
    pool.sort(key=lambda c: -c["minutes"])
    for c in pool:
        preferred = wish_slots(settings, c["wish_id"], wk)
        slots = slot_times(settings, preferred)
        order = sorted(days, key=lambda d: (sum(1 for x in load[d] if x["title"] == c["title"]), len(load[d]), d))
        for d in order:
            with st.tx():
                t = _slot(st, d, c["minutes"], slots, today, skip=c["id"], strict=bool(preferred))
                if t:
                    place(st, c["id"], d, t)
                    load[d].append(c)
                    placed.append(c["id"])
                    break
    if placed:
        st.log("plan", f"{len(placed)} 张卡排进了时间表")
    return placed


def _slot(st, day: str, minutes: int, slots: list[str], today: date, skip: str = "", strict: bool = False) -> str:
    earliest = 0
    if day == today.isoformat():
        n = now()
        earliest = (n.hour * 60 + n.minute + 29) // 30 * 30 + 30
    for s in slots:
        t = max(_mins(s), earliest)
        end = (_mins(s) if strict else t) + 180
        while t < end:
            hm = f"{t // 60:02d}:{t % 60:02d}"
            if t + minutes <= 23 * 60 + 30 and not _overlap(st, day, hm, minutes, skip):
                return hm
            t += 30
    return ""


def unarrange(st, ids: list) -> int:
    n = 0
    with st.lock:
        for cid in ids or []:
            n += st.c.execute("UPDATE step SET scheduled_day='', start_at='', rest_from='' WHERE id=? AND status='todo'", (str(cid),)).rowcount
    return n


# ---------------------------------------------------------------- 周回顾 ----

def _week_cards(st, wk: date) -> list[dict]:
    a, b = wk.isoformat(), (wk + timedelta(days=6)).isoformat()
    return [_card(r) for r in st.c.execute(
        "SELECT * FROM step WHERE status!='dropped' AND (CASE "
        "WHEN coalesce(completion_day,'')!='' THEN completion_day "
        "WHEN coalesce(scheduled_day,'')!='' THEN scheduled_day "
        "WHEN status='done' THEN substr(done_at,1,10) ELSE week END) BETWEEN ? AND ? ORDER BY rowid", (a, b))]


def review_week(st) -> date:
    return monday() - timedelta(days=7)


def review_facts(st, wk: date | None = None) -> dict | None:
    wk = wk or review_week(st)
    a, b = wk.isoformat(), (wk + timedelta(days=6)).isoformat()
    cards = _week_cards(st, wk)
    groups = week_groups(st, wk, cards)
    reached = [dict(r) for r in st.c.execute(
        "SELECT id,title,wish_id FROM milestone WHERE status='done' AND substr(done_at,1,10) BETWEEN ? AND ?", (a, b))]
    if not groups and not reached:
        return None
    ws = {w["id"]: w for w in journey.wishes(st, include_archived=True)}
    per, habits = {}, []
    for g in groups:
        w = ws.get(g["wish_id"])
        if w:
            x = per.setdefault(w["id"], {"wish_id": w["id"], "title": w["title"], "category": w["category"], "done": 0, "total": 0})
            x["done"] += g["done"]
            x["total"] += g["total"]
        if g["habit_id"]:
            habits.append({"id": g["habit_id"], "title": g["title"], "done": g["done"], "total": g["total"], "freq": f"每周 {g['total']} 次"})
    practiced = {c["milestone_id"] for c in cards if c["status"] == "done" and c["milestone_id"]}
    checkpoint = None
    if practiced:
        for w in sorted(per.values(), key=lambda item: -item["done"]):
            if ws[w["wish_id"]].get("archived"):
                continue
            current = next((m for m in journey.milestones(st, w["wish_id"]) if m["status"] != "done"), None)
            if current and current["id"] in practiced:
                checkpoint = {"title": current["title"], "evidence": current["evidence"]}
                break
    return {"week": a, "end": b, "checkpoint": checkpoint, "done": sum(g["done"] for g in groups), "total": sum(g["total"] for g in groups),
            "minutes": sum(g["done_minutes"] for g in groups),
            "days": len(set().union(*(g["days"] for g in groups))),
            "wishes": sorted(per.values(), key=lambda x: -x["done"]), "habits": habits, "reached": reached,
            "left": [c["title"] for c in cards if c["status"] == "todo" and not c["habit_id"]][:6], "line": None}


def _line(done: int, total: int) -> str:
    if not done:
        return "这周没怎么动，也没关系。日子还在，下周从最小的一张开始就好。"
    if done >= total:
        return "这周排下的都做到了。照这个节奏走，很稳。"
    if done * 2 >= total:
        return f"做到了 {done} 张，一大半都落了地。"
    return f"做到了 {done} 张。每一张都是真的在往前走。"


def _with_line(f: dict | None) -> dict | None:
    if f:
        f["line"] = _line(f["done"], f["total"])
    return f


def review_due(st) -> dict | None:
    wk = review_week(st)
    done = st.profile().get("loop_reviews") or {}
    if wk.isoformat() in done:
        return None
    f = _with_line(review_facts(st, wk))
    if f:      # 每种卡的完成情况和上周排的时间：回顾对话里列出来，也交给小光排这周
        groups = actionable_groups(st, wk)
        f["groups"] = [{k: g[k] for k in ("ref", "title", "kind", "total", "done", "minutes", "when", "wish_id")} for g in groups]
        f["revision"] = week_revision(st, groups)
    return f


def save_review(st, choice: str, note: str = "", ease: list | None = None) -> dict:
    """兼容旧的周回顾入口，调轻只影响当前这一周。"""
    with st.tx():
        wk = review_week(st)
        key = wk.isoformat()
        reviews = dict(st.profile().get("loop_reviews") or {})
        if key in reviews:
            return reviews[key]
        choice = choice if choice in ("keep", "lighter", "change", "skip") else "keep"
        eased = []
        if choice == "lighter":
            seed_habits(st)
            ids = set(ease or [])
            for g in actionable_groups(st, wk):
                if g["habit_id"] in ids:
                    times = 3 if g["total"] == 7 else max(1, g["total"] - 1)
                    _carry(st, g, g["title"], g["minutes"], times, change=True)
                    eased.append(f"{g['title']}：本周 {times} 次")
        reviews[key] = {"choice": choice, "note": clip((note or "").strip(), 200), "eased": eased, "at": iso()}
        st.set_profile({"loop_reviews": dict(sorted(reviews.items())[-26:])})
        return reviews[key]


# ---------------------------------------------------------------- 回顾以后排这一周 ----
# 每周第一次进计划：先回顾上周（强制），再排这周。上周的卡按「一种事」分组（习惯按习惯、其他按名字），
# 每组：计划几次、做到几次、排在周几几点。小光据此出这周的方案（core/loop_flow.py 的 nextweek）：
#   keep 照旧（连时间一起：上周每晚 7 点健身，这周还是每晚 7 点）/ change 调整 / pause 这周先放下 / add 新加的卡。
# 用户勾选后 apply_week 一次落库。上周没做完的一次性卡本来就在待安排里，不用再发。

WD_CN = "一二三四五六日"


def week_groups(st, wk: date, cards: list[dict] | None = None) -> list[dict]:
    groups = {}
    cards = _week_cards(st, wk) if cards is None else cards
    for c in sorted(cards, key=lambda c: (c["scheduled_day"] or "9", c["start_at"] or "99")):
        key = c["habit_id"] or (c["title"], c["wish_id"], c["milestone_id"])
        g = groups.setdefault(key, {"title": c["title"], "habit_id": c["habit_id"], "wish_id": c["wish_id"],
                                    "milestone_id": c["milestone_id"], "minutes": c["minutes"], "starter": c["starter"],
                                    "total": 0, "done": 0, "done_minutes": 0, "days": set(), "places": [], "ids": []})
        g["total"] += 1
        g["ids"].append(c["id"])
        if c["status"] == "done":
            g["done"] += 1
            g["done_minutes"] += c["minutes"]
            if completion_day(c):
                g["days"].add(completion_day(c))
        if c["scheduled_day"] and c["start_at"]:
            g["places"].append([date.fromisoformat(c["scheduled_day"]).weekday(), c["start_at"]])
    a, b = wk.isoformat(), (wk + timedelta(days=6)).isoformat()
    for row in st.c.execute("SELECT h.*, l.day FROM habit_log l JOIN habit h ON h.id=l.habit_id WHERE l.day BETWEEN ? AND ?", (a, b)):
        h = dict(row)
        minutes, ms, starter = _habit_shape(h)
        g = groups.setdefault(h["id"], {"habit_id": h["id"], "wish_id": h["wish_id"], "title": h["title"], "milestone_id": ms,
                                        "minutes": minutes, "starter": starter, "total": 0, "done": 0, "done_minutes": 0,
                                        "days": set(), "places": [], "ids": []})
        if h["day"] not in g["days"]:
            g["days"].add(h["day"])
            g["done"] += 1
            g["done_minutes"] += minutes
        g["total"] = max(g["total"], g["done"])
    for g in groups.values():
        g["ref"] = g["habit_id"] or "g" + hashlib.sha256(",".join(sorted(g["ids"])).encode()).hexdigest()[:20]
        g["kind"] = "weekly" if g["habit_id"] else ("multi" if g["total"] > 1 else "once")
        g["when"] = "、".join(f"周{WD_CN[d]} {t}" for d, t in g["places"][:7])
    return list(groups.values())


def actionable_groups(st, wk: date) -> list[dict]:
    ws = {w["id"] for w in journey.wishes(st)}
    hs = {h["id"] for h in journey.habits(st)}
    return [g for g in week_groups(st, wk) if (not g["wish_id"] or g["wish_id"] in ws)
            and (not g["habit_id"] or g["habit_id"] in hs)]


def week_revision(st, groups: list[dict]) -> str:
    prev = [{k: v for k, v in g.items() if k != "days"} for g in groups]
    wk = monday().isoformat()
    current = [c for c in active_steps(st) if c["week"] == wk or (c["scheduled_day"] or "") >= wk]
    inputs = (prev, current, north_star(st), journey.wishes(st), journey.milestones(st), prefs(st))
    return hashlib.sha256(json.dumps(inputs, sort_keys=True).encode()).hexdigest()


def _place_at(st, cid: str, day: str, start: str, minutes: int) -> bool:
    t = _first_free(st, day, minutes, _mins(start), 24 * 60, skip=cid)
    if not t:
        return False
    st.c.execute("UPDATE step SET scheduled_day=?, start_at=?, rest_from='' WHERE id=?", (day, t, cid))
    return True


def _drop_cards(st, ids: list, status: str = "dropped") -> None:
    st.c.executemany("UPDATE step SET status=? WHERE status='todo' AND id=?", ((status, cid) for cid in ids))


def _carry(st, g: dict, title: str, minutes: int, count: int, change: bool = False) -> int:
    wk = monday()
    wid, mid, hid = g["wish_id"], g["milestone_id"], g["habit_id"]
    if mid and not st.c.execute("SELECT 1 FROM milestone WHERE id=? AND wish_id=?", (mid, wid)).fetchone():
        mid = current_station(st, wid)
    ids = []
    if hid:
        rows = st.c.execute("SELECT * FROM step WHERE habit_id=? AND week=? AND status IN ('todo','done') "
                            "ORDER BY status='done' DESC, scheduled_day='' ASC, scheduled_day, rowid", (hid, wk.isoformat())).fetchall()
        if not change:
            count = len(rows)
        count = max(0, count - sum(r["status"] == "done" for r in rows))
        todo = [_card(r) for r in rows if r["status"] == "todo"]
        _drop_cards(st, [r["id"] for r in todo[count:]])
        for c in todo[:count]:
            cid = c["id"]
            if change:
                conflict = c["start_at"] and minutes != c["minutes"] and (
                    _overlap(st, c["scheduled_day"], c["start_at"], minutes, cid) or _mins(c["start_at"]) + minutes > 1440)
                if conflict:
                    unplace(st, cid)
                st.c.execute("UPDATE step SET title=?,minutes=? WHERE id=?", (title, minutes, cid))
            ids.append(cid)
    else:
        _drop_cards(st, g["ids"], "expired")
    for _ in range(count - len(ids)):
        ids.append(_insert(st, title, wid, mid, minutes, g["starter"], habit_id=hid, week=wk.isoformat()))
    placed = 0
    settings = prefs(st)
    previous = (wk - timedelta(days=7)).isoformat()
    temporary = any(wid in settings["weekly_slots"].get(key, {}) for key in (previous, wk.isoformat()))
    preferred = wish_slots(settings, wid, wk)
    for (d, t), cid in zip(g["places"], ids):
        day = (wk + timedelta(days=d)).isoformat()
        c = get_card(st, cid)
        if day < day_key() or c["start_at"]:
            continue
        if temporary:
            start = _slot(st, day, minutes, slot_times(settings, preferred), now().date(), skip=cid, strict=bool(preferred))
            if start:
                place(st, cid, day, start)
                placed += 1
        elif _place_at(st, cid, day, t, minutes):
            placed += 1
    return placed


def apply_week(st, b: dict) -> dict:
    """一次保存用户确认的计划，重复提交返回原结果。"""
    request = {k: b.get(k) for k in ("week", "revision", "focus", "answers", "keep", "change", "pause", "add")}
    request_id = hashlib.sha256(json.dumps(request, sort_keys=True).encode()).hexdigest()
    with st.tx():
        wk = review_week(st)
        key = wk.isoformat()
        if b.get("week") != key:
            raise ValueError("这份回顾已过期，重新打开计划查看当前一周")
        reviews = dict(st.profile().get("loop_reviews") or {})
        prior = reviews.get(key) or {}
        if prior.get("request") == request_id:
            return prior["result"]
        if prior:
            raise ValueError("这周的计划已经保存，重新打开计划查看最新安排")
        seed_habits(st)
        groups = {g["ref"]: g for g in actionable_groups(st, wk)}
        if b.get("revision") != week_revision(st, list(groups.values())):
            raise ValueError("计划有更新，重新打开周回顾查看最新安排")
        placed = kept = changed = paused = added = 0
        used = set()
        for action in ("keep", "change", "pause"):
            for item in b.get(action) or []:
                item = item if isinstance(item, dict) else {"ref": item}
                ref = str(item.get("ref") or "")
                g = groups.get(ref)
                if not g or ref in used:
                    raise ValueError("这份回顾有失效或重复的任务，重新打开再试")
                used.add(ref)
                if action == "pause":
                    ids = g["ids"]
                    if g["habit_id"]:
                        ids = [r[0] for r in st.c.execute("SELECT id FROM step WHERE habit_id=? AND week=?",
                                                       (g["habit_id"], monday().isoformat()))]
                    _drop_cards(st, ids, "dropped" if g["habit_id"] else "expired")
                    paused += 1
                elif action == "change":
                    title = clip(str(item.get("title") or g["title"]).strip(), 40) or g["title"]
                    minutes = _minutes(item.get("minutes"), g["minutes"])
                    try:
                        times = max(1, min(7, int(item.get("times") or g["total"])))
                    except (TypeError, ValueError):
                        times = g["total"]
                    placed += _carry(st, g, title, minutes, times, change=True)
                    changed += 1
                elif g["kind"] != "once":
                    placed += _carry(st, g, g["title"], g["minutes"], g["total"])
                    kept += 1
        for c in (b.get("add") or [])[:4]:
            if not isinstance(c, dict) or not str(c.get("title") or "").strip():
                continue
            wid, mid = card_target(st, c)
            added += len(add_card(st, str(c["title"]), wid, mid, c.get("minutes"), str(c.get("starter") or ""),
                                  c.get("times") or 1, bool(c.get("weekly"))))
        result = {"placed": placed, "kept": kept, "changed": changed, "paused": paused, "added": added}
        ans = b.get("answers") if isinstance(b.get("answers"), dict) else {}
        reviews[key] = {"answers": {k: clip(str(v), 400) for k, v in ans.items() if isinstance(v, (str, int))},
                        "request": request_id, "result": result, "at": iso()}
        st.set_profile({"loop_reviews": dict(sorted(reviews.items())[-26:]), "loop_focus": clip(str(b.get("focus") or ""), 30),
                        "loop_focus_week": monday().isoformat()})
        st.log("plan", f"回顾了上周，排好这周：照旧 {kept} 种，调整 {changed} 种，先放下 {paused} 种，新加 {added} 张")
        return result


def card_target(st, c: dict) -> tuple[str, str]:
    name = str(c.get("wish") or "").strip()
    ws = [w for w in journey.wishes(st) if name in (w["id"], w["title"])]
    if name and len(ws) != 1:
        raise ValueError(f"找不到唯一对应的愿望「{name}」")
    wid = ws[0]["id"] if ws else ""
    station = str(c.get("milestone") or "").strip()
    if station:
        ms = [m for m in journey.milestones(st, wid) if wid and station in (m["id"], m["title"])]
        if len(ms) != 1:
            raise ValueError(f"找不到愿望里的站点「{station}」")
        return wid, ms[0]["id"]
    return wid, current_station(st, wid)


# ---------------------------------------------------------------- 打包给前端 ----

def board_pool(st) -> list[dict]:
    today = day_key()
    return [_card(r) for r in st.c.execute(
        f"SELECT * FROM step WHERE status='todo' AND {LIVE_CARD} AND (scheduled_day='' OR scheduled_day IS NULL OR scheduled_day<? OR start_at='' OR start_at IS NULL) "
        "ORDER BY created_at, rowid", (today,))]


def board(st, week: str | None = None) -> dict:
    seed_habits(st)
    wk = monday(week) if week else monday()
    if wk != monday():
        seed_habits(st, wk)
    a, b = wk.isoformat(), (wk + timedelta(days=6)).isoformat()
    cards = [_card(r) for r in st.c.execute(
        f"SELECT * FROM step WHERE status NOT IN ('dropped','expired') AND (status='done' OR ({LIVE_CARD})) AND scheduled_day>=? AND scheduled_day<=? ORDER BY scheduled_day, start_at",
        (a, b))]
    active = {c["id"] for c in active_steps(st)}
    this_wk = [c for c in _week_cards(st, monday()) if c["status"] == "done" or c["id"] in active]
    ws = journey.wishes(st)
    ms = journey.milestones(st)
    out_w = []
    for w in ws:
        mine = [m for m in ms if m["wish_id"] == w["id"]]
        cur = next((m for m in mine if m["status"] != "done"), None)
        wc = [c for c in this_wk if c["wish_id"] == w["id"]]
        out_w.append({"id": w["id"], "title": w["title"], "category": w["category"], "label": w["label"],
                      "vision": w["vision_text"], "milestones": mine, "current": cur["id"] if cur else "",
                      "week_done": sum(c["status"] == "done" for c in wc), "week_total": len(wc)})
    return {
        "north_star": north_star(st),
        "wishes": out_w,
        "week": a, "week_end": b, "today": day_key(),
        "cards": cards,
        "pool": board_pool(st),
        "review": review_due(st),
        "today_cards": today_cards(st) if not week or monday(week) == monday() else [],
        "prefs": prefs(st),
        "slots": {k: v[0] for k, v in SLOTS.items()},
    }


# ---------------------------------------------------------------- 给小光看的 ----
# 每轮对话的系统提示里放这两段（core/agent.py）：只放 v4 的结构，短，带 [id] 方便工具引用。

def agent_text(st) -> str:
    """每个愿望一行：正在走的站点、这周的卡做了几张。"""
    b = board(st)
    out = []
    for w in b["wishes"]:
        cur = next((m for m in w["milestones"] if m["id"] == w["current"]), None)
        done = sum(m["status"] == "done" for m in w["milestones"])
        out.append(f"- [{w['id']}] {w['title']}：站点 {done}/{len(w['milestones'])}"
                   + (f"，正在走 [{cur['id']}] {cur['title']}" + (f"（计划 {cur['due_day']}）" if cur["due_day"] else "") if cur else "，还没有站点")
                   + (f"；这周的卡 {w['week_done']}/{w['week_total']}" if w["week_total"] else ""))
    hs = [h for h in journey.habits(st)]
    if hs:
        out.append("每周会自动发卡的事：" + "；".join(f"[{h['id']}] {h['title']}（{journey.freq_text(h)}）" for h in hs[:8]))
    return "\n".join(out)


def schedule_text(st) -> str:
    """今天的日程（几点、做完没）+ 待安排几张 + 这周回顾做没做。"""
    today = day_key()
    rows = [_card(r) for r in st.c.execute(
        "SELECT * FROM step WHERE scheduled_day=? AND start_at!='' AND status IN ('todo','done') ORDER BY start_at", (today,))]
    lines = []
    if rows:
        lines.append(f"今天的日程（{sum(c['status'] == 'done' for c in rows)}/{len(rows)} 做完）：" + "；".join(
            f"{c['start_at']} [{c['id']}] {c['title']}" + ("✓" if c["status"] == "done" else "") for c in rows))
    else:
        lines.append("今天的日程表上还没有卡。")
    pool = board_pool(st)
    if pool:
        lines.append(f"待安排的卡 {len(pool)} 张，比如：" + "、".join(dict.fromkeys(c["title"] for c in pool[:12])) + "（TA 自己拖进时间表）")
    if review_due(st):
        lines.append("这周还没做每周回顾：TA 下次进蜕变计划会先回顾上周。")
    return "\n".join(lines)


def today_cards(st) -> list[dict]:
    """侧边栏「今天」：今天日程表上的卡，按时间排。"""
    return [_card(r) for r in st.c.execute(
        "SELECT * FROM step WHERE scheduled_day=? AND start_at!='' AND status IN ('todo','done') ORDER BY start_at", (day_key(),))]
