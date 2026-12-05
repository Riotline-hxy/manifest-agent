"""Per-user storage: one SQLite file per user at data/u/<uid>/mind.db.

Isolation is physical: the only way to open a store is Store(uid), and uid
comes from the authenticated session. Nothing in here takes a path or uid
from request data.

Tables
  profile(k, v)               core memory block (always in the prompt)
  memory(id, kind, text, source, status, ...) + memory_fts (bigram FTS5)
      status: active | guess | archived     guess = 小光推测，等用户确认
  step(id, title, why, status, wish, due_day, done_at)   plan micro-steps
  record(id, type, text, day)   good / rest / find
  msg(id, role, content, meta, thread, created_at)        chat transcript
  activity(id, kind, text, at)  audit log shown under the avatar
  inbox(id, text, cue, created_at, seen)                  proactive messages
  scene_run(id, scene, step, answers, status)             灵感 scene progress
  xp(id, day, source, amount, ref, note)                  经验账本（growth.py）
  coin(id, day, kind, amount, ref, note)                  金币账本：收入为正、花费为负（growth.py）
  town_item(id, kind, x, y, rot, placed, note, story, …)  小镇里的建筑和仓库（town.py）
  kick_run(id, task, mode, route, cur, log, status, …)    两分钟启动的一次会话（kickstart.py）
  kick_memory(id, run_id, day, task, mode, text, data)     《两分钟启动记忆》：用户勾了「让小光记住」才写
"""
from __future__ import annotations

import math
import re
import sqlite3
import threading
from contextlib import contextmanager

from . import metrics
from .util import DATA, clip, day_key, dumps, fts_doc, fts_query, iso, loads, new_id, now, parse_iso, tokens

UID_RE = re.compile(r"^u_[0-9a-f]{16}$")

KIND_WEIGHT = {"identity": 1.25, "intent": 1.3, "preference": 1.15, "boundary": 1.4,
               "insight": 1.0, "event": 0.9}

DEFAULT_PROFILE = {
    "agent_name": "小光", "agent_hue": "", "agent_avatar_id": "cloud.moon.jelly", "theme": "forest",
    "nickname": "", "intent_primary": "", "intent_why": "", "schedule_hint": "",
    "traits": [], "mbti_hint": "", "boundaries": [], "onboarded": False,
    "proactive": "normal",  # more | normal | less | off
    # 互动偏好：中断时希望小光怎么做 + 一次问几个问题 + 是否接受被主动问候
    "care_style": "",       # nudge | analyze | quiet | ""
    "pace": "gentle",       # gentle | steady
    "persona": "gentle",    # 小光的性格：gentle 温柔 | clear 有条理 | lively 活泼
    # 陪伴偏好（设置里选，和上面的 care_style 放在同一张表里）：都是一句短话，空着就是没选
    "chat_style": "",       # 聊天时希望小光怎么陪：如「多听你说，不急着给建议」
    "energy_time": "",      # 一天里比较有精神的时候：早上 / 下午 / 晚上 / 不太固定
    "custom_moods": [],     # 用户自己加的心情词
    "digest_on": True,      # 例行任务「夜里整理记忆」的开关
    "notebook": {},         # 小光的笔记本：夜里整理时更新的、关于 TA 的长期笔记 {text, updated_at}
    "portrait": {},         # 「小光眼中的你」一句话 {text, by: digest|user, updated_at}
    "last_week_page": "",   # 笔记本：最近一次试着写定稿的那一周（周一的日期）
    "finds": [],            # 小光的发现：小光翻笔记本时注意到的事 [{id, text, evidence[], at}]（core/finds.py）
    "finds_at": "",         # 上一次试着写「小光的发现」的时间：隔几天才写一次（以前没列在这里，set_profile 存不进去，结果每晚都写）
    "insight_fb": {},       # 小光的发现：TA 点的「像我」yes /「不太像」no，按发现 id
    "topic": {},            # 正在聊的点子话题 {id, at}：30 分钟没再聊就算结束（core/topics.py）
    "last_digest_day": "", "current_wish": "", "cheer": {},
    # v4 成长闭环（core/loop.py）：北极星、时间与精力、这周的重点、每周回顾
    "north_star": {}, "loop_prefs": {}, "loop_focus": "", "loop_reviews": {}, "loop_intro": {}, "loop_focus_week": "",
    "last_proactive_kind": "",   # 上一条主动消息聊的是哪种（chat / plan / feature / cheer），下一条换一种
    "xp": 0, "last_chat_at": "", "last_proactive_at": "", "created_at": "",
    # 我的小镇（town.py）：名字、数据版本、已经庆祝过的等级、第一次进小镇时的欢迎（new / migrated）
    "town_name": "", "town_v": 0, "town_seen_level": 0, "town_welcome": "",
    "level_floor": 1,       # 老账号按旧算法到过的等级：换成递增曲线后不掉级
    "daily_pick": {},       # 今天的每日任务和今日推荐的练习 {day, ids, scene}，当天定下就不变
}

_locks: dict[str, threading.RLock] = {}
_locks_guard = threading.Lock()


def _lock_for(uid: str) -> threading.RLock:
    # 可重入：发奖励、买建筑要把几步写操作包在一把锁里，中间还会调 set_profile 这类自己也加锁的方法
    with _locks_guard:
        return _locks.setdefault(uid, threading.RLock())


class Store:
    def __init__(self, uid: str):
        if not UID_RE.match(uid or ""):
            raise ValueError("bad uid")
        self.uid = uid
        self.dir = DATA / "u" / uid
        self.dir.mkdir(parents=True, exist_ok=True)
        self.lock = _lock_for(uid)
        self.c = sqlite3.connect(self.dir / "mind.db", check_same_thread=False, isolation_level=None, timeout=10)
        self.c.row_factory = sqlite3.Row
        self.c.execute("PRAGMA journal_mode=WAL")
        with self.lock:
            self._schema()
        metrics.push_user(uid)  # 这个线程接下来的模型调用记到这个人头上

    def close(self):
        metrics.pop_user(self.uid)
        self.c.close()

    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.close()

    @contextmanager
    def tx(self):
        """一把锁 + 一个写事务：几步写操作要么都成，要么都不成（发奖励、买建筑）。
        嵌套调用时里层直接用外层的事务。"""
        with self.lock:
            if self.c.in_transaction:
                yield
                return
            self.c.execute("BEGIN IMMEDIATE")
            try:
                yield
            except BaseException:
                self.c.execute("ROLLBACK")
                raise
            self.c.execute("COMMIT")

    def _schema(self):
        self.c.executescript(
            """
            CREATE TABLE IF NOT EXISTS profile(k TEXT PRIMARY KEY, v TEXT);
            CREATE TABLE IF NOT EXISTS memory(
              id TEXT PRIMARY KEY, kind TEXT, text TEXT, source TEXT, status TEXT,
              created_at TEXT, updated_at TEXT, hits INTEGER DEFAULT 0);
            CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(id UNINDEXED, tok);
            CREATE TABLE IF NOT EXISTS step(
              id TEXT PRIMARY KEY, title TEXT, why TEXT, status TEXT, wish TEXT,
              due_day TEXT, created_at TEXT, done_at TEXT);
            CREATE TABLE IF NOT EXISTS record(id TEXT PRIMARY KEY, type TEXT, text TEXT, day TEXT, created_at TEXT);
            CREATE TABLE IF NOT EXISTS msg(
              id TEXT PRIMARY KEY, role TEXT, content TEXT, meta TEXT, created_at TEXT);
            CREATE TABLE IF NOT EXISTS activity(id TEXT PRIMARY KEY, kind TEXT, text TEXT, at TEXT);
            CREATE TABLE IF NOT EXISTS inbox(id TEXT PRIMARY KEY, text TEXT, cue TEXT, created_at TEXT, seen INTEGER DEFAULT 0);
            CREATE TABLE IF NOT EXISTS scene_run(
              id TEXT PRIMARY KEY, scene TEXT, step INTEGER, answers TEXT, status TEXT, created_at TEXT);
            CREATE TABLE IF NOT EXISTS xp(
              id TEXT PRIMARY KEY, day TEXT, source TEXT, amount INTEGER, ref TEXT,
              note TEXT, created_at TEXT);
            CREATE INDEX IF NOT EXISTS xp_day ON xp(day, source);
            CREATE TABLE IF NOT EXISTS article_read(
              id TEXT PRIMARY KEY, at TEXT);
            CREATE TABLE IF NOT EXISTS badge(id TEXT PRIMARY KEY, at TEXT);   -- 旧徽章（已下架，数据保留不读）
            CREATE TABLE IF NOT EXISTS coin(
              id TEXT PRIMARY KEY, day TEXT, kind TEXT, amount INTEGER, ref TEXT, note TEXT, created_at TEXT);
            CREATE INDEX IF NOT EXISTS coin_day ON coin(day, kind);
            CREATE UNIQUE INDEX IF NOT EXISTS coin_ref ON coin(ref) WHERE ref != '';
            CREATE TABLE IF NOT EXISTS town_item(
              id TEXT PRIMARY KEY, kind TEXT, x INTEGER, y INTEGER, placed INTEGER DEFAULT 1,
              note TEXT DEFAULT '', story TEXT DEFAULT '', source TEXT DEFAULT 'shop', price INTEGER DEFAULT 0,
              ref TEXT DEFAULT '', created_at TEXT, placed_at TEXT);
            CREATE UNIQUE INDEX IF NOT EXISTS town_cell ON town_item(x, y) WHERE placed = 1;
            CREATE TABLE IF NOT EXISTS stat(k TEXT PRIMARY KEY, n INTEGER DEFAULT 0);
            CREATE TABLE IF NOT EXISTS digest(
              day TEXT PRIMARY KEY, summary TEXT, highlights TEXT, stats TEXT, ops TEXT,
              by_model INTEGER DEFAULT 0, created_at TEXT);
            CREATE TABLE IF NOT EXISTS week_page(
              week TEXT PRIMARY KEY, page TEXT, final INTEGER DEFAULT 1, created_at TEXT);
            CREATE TABLE IF NOT EXISTS wish(
              id TEXT PRIMARY KEY, title TEXT, category TEXT, now_text TEXT, vision_text TEXT, scene TEXT,
              started TEXT, archived INTEGER DEFAULT 0, sort INTEGER DEFAULT 0, created_at TEXT);
            CREATE TABLE IF NOT EXISTS moment(
              id TEXT PRIMARY KEY, wish_id TEXT, day TEXT, text TEXT, feeling TEXT, mood TEXT, source TEXT,
              created_at TEXT, updated_at TEXT);
            CREATE INDEX IF NOT EXISTS moment_wish_day ON moment(wish_id, day);
            CREATE TABLE IF NOT EXISTS insight(
              id TEXT PRIMARY KEY, wish_id TEXT, text TEXT, claim TEXT, basis TEXT, status TEXT,
              created_at TEXT, answered_at TEXT);
            CREATE TABLE IF NOT EXISTS habit(
              id TEXT PRIMARY KEY, wish_id TEXT, title TEXT, freq TEXT, per_week INTEGER,
              archived INTEGER DEFAULT 0, created_at TEXT);
            CREATE TABLE IF NOT EXISTS habit_log(
              id TEXT PRIMARY KEY, habit_id TEXT, day TEXT, created_at TEXT, UNIQUE(habit_id, day));
            CREATE TABLE IF NOT EXISTS habit_skip(
              habit_id TEXT, day TEXT, created_at TEXT, UNIQUE(habit_id, day));
            CREATE TABLE IF NOT EXISTS milestone(
              id TEXT PRIMARY KEY, wish_id TEXT, title TEXT, due_day TEXT, status TEXT,
              done_at TEXT, created_at TEXT);
            CREATE TABLE IF NOT EXISTS memory_rev(
              id TEXT PRIMARY KEY, memory_id TEXT, old_text TEXT, new_text TEXT,
              reason TEXT, evidence TEXT, at TEXT);
            CREATE TABLE IF NOT EXISTS kick_run(
              id TEXT PRIMARY KEY, task TEXT, mode TEXT, ctx TEXT, answers TEXT, qs TEXT, route TEXT, first_route TEXT,
              cur INTEGER DEFAULT 0, log TEXT, say TEXT, cheer TEXT, status TEXT, awarded INTEGER DEFAULT 0,
              created_at TEXT, updated_at TEXT, guess TEXT DEFAULT '', mark TEXT DEFAULT '');
            CREATE TABLE IF NOT EXISTS kick_memory(
              id TEXT PRIMARY KEY, run_id TEXT, day TEXT, task TEXT, mode TEXT, text TEXT, data TEXT, created_at TEXT);
            """
        )
        cols = {r["name"] for r in self.c.execute("PRAGMA table_info(step)")}
        if "wish_id" not in cols:
            self.c.execute("ALTER TABLE step ADD COLUMN wish_id TEXT DEFAULT ''")
        if "scheduled_day" not in cols:   # 用户把小步安排到哪天（蜕变计划的日历）；空 = 还没安排。due_day 是旧字段，存的是加进来那天
            self.c.execute("ALTER TABLE step ADD COLUMN scheduled_day TEXT DEFAULT ''")
        if "rest_from" not in cols:   # 偷懒日从哪天挪过来的：取消偷懒时只把这些挪回去
            self.c.execute("ALTER TABLE step ADD COLUMN rest_from TEXT DEFAULT ''")
        # v4 成长闭环（core/loop.py）：一件小步 = 时间表上的一张日程卡
        for col, kind in (("start_at", "TEXT DEFAULT ''"),       # 几点开始（HH:MM）；空 = 那天随时
                          ("minutes", "INTEGER DEFAULT 0"),      # 大概多久
                          ("milestone_id", "TEXT DEFAULT ''"),   # 为哪个里程碑
                          ("habit_id", "TEXT DEFAULT ''"),       # 从哪个习惯来的（每周 N 张）
                          ("week", "TEXT DEFAULT ''"),           # 习惯卡属于哪一周（周一）
                          ("completion_day", "TEXT DEFAULT ''"), ("starter", "TEXT DEFAULT ''")):       # 启动小步：只是提示，不打勾
            if col not in cols:
                self.c.execute(f"ALTER TABLE step ADD COLUMN {col} {kind}")
        wcols = {r["name"] for r in self.c.execute("PRAGMA table_info(wish)")}
        if "target_day" not in wcols:
            self.c.execute("ALTER TABLE wish ADD COLUMN target_day TEXT DEFAULT ''")
        if "prompts" not in wcols:
            self.c.execute("ALTER TABLE wish ADD COLUMN prompts TEXT DEFAULT '[]'")
        mcols = {r["name"] for r in self.c.execute("PRAGMA table_info(memory)")}
        if "cat" not in mcols:   # 「了解你」的六个大类（core/portrait.py）；空着就按 kind 猜
            self.c.execute("ALTER TABLE memory ADD COLUMN cat TEXT DEFAULT ''")
        dcols = {r["name"] for r in self.c.execute("PRAGMA table_info(digest)")}
        if "page" not in dcols:   # 小光笔记本里这一晚的一页 {title, body, quote}
            self.c.execute("ALTER TABLE digest ADD COLUMN page TEXT DEFAULT ''")
        kcols = {r["name"] for r in self.c.execute("PRAGMA table_info(kick_run)")}
        if "guess" not in kcols:   # 两分钟启动：小光对这件事的理解、这一步从什么时候开始算
            self.c.execute("ALTER TABLE kick_run ADD COLUMN guess TEXT DEFAULT ''")
            self.c.execute("ALTER TABLE kick_run ADD COLUMN mark TEXT DEFAULT ''")
        hcols = {r["name"] for r in self.c.execute("PRAGMA table_info(habit)")}
        if "cue" not in hcols:   # 习惯挂在每天哪个时候做（「调整现有计划」里定的：起床后 / 睡前……）
            self.c.execute("ALTER TABLE habit ADD COLUMN cue TEXT DEFAULT ''")
        mocols = {r["name"] for r in self.c.execute("PRAGMA table_info(moment)")}
        if "photo" not in mocols:   # 瞬间的照片（core/photos.py 的 id）；空 = 没有照片
            self.c.execute("ALTER TABLE moment ADD COLUMN photo TEXT DEFAULT ''")
        mscols = {r["name"] for r in self.c.execute("PRAGMA table_info(milestone)")}
        if "evidence" not in mscols:
            self.c.execute("ALTER TABLE milestone ADD COLUMN evidence TEXT NOT NULL DEFAULT ''")
        if "position" not in mscols:
            self.c.execute("ALTER TABLE milestone ADD COLUMN position INTEGER")
        if "done_at" not in {r["name"] for r in self.c.execute("PRAGMA table_info(scene_run)")}:
            with self.tx():
                self.c.execute("ALTER TABLE scene_run ADD COLUMN done_at TEXT")
                self.c.execute("UPDATE scene_run SET done_at=COALESCE((SELECT x.created_at FROM xp x WHERE "
                               "x.source='practice' AND x.ref='scene:'||scene_run.id LIMIT 1), created_at) WHERE status='done'")
                self.c.execute("UPDATE scene_run SET status='abandoned',answers='[]' WHERE scene IN "
                               "('seven_steps_lite','relearn') AND status='active'")
                self.c.execute("DELETE FROM profile WHERE k='flow_end'")
        self._goodnews_gone()
        self._review_gone()
        tcols = {r["name"] for r in self.c.execute("PRAGMA table_info(town_item)")}
        if "rot" not in tcols:   # 大建筑可以转 90°
            self.c.execute("ALTER TABLE town_item ADD COLUMN rot INTEGER DEFAULT 0")

    # ---- profile (core memory) ---------------------------------------------
    def profile(self) -> dict:
        p = dict(DEFAULT_PROFILE)
        for r in self.c.execute("SELECT k, v FROM profile"):
            p[r["k"]] = loads(r["v"], r["v"])
        return p

    def set_profile(self, patch: dict) -> dict:
        with self.lock:
            for k, v in patch.items():
                if k in DEFAULT_PROFILE:
                    self.c.execute("INSERT OR REPLACE INTO profile(k, v) VALUES(?,?)", (k, dumps(v)))
        return self.profile()

    def _goodnews_gone(self) -> None:
        """2026-11 好消息（小确幸）下线，换成「瞬间」：旧的好消息、新发现、内心戏连同它们的动态一起删掉；
        小光记忆里「好消息」这一类并进「发生过的事」，内容留着。经验和金币的账不动（不倒扣）。每个账号只做一次。"""
        if self.c.execute("SELECT 1 FROM profile WHERE k='goodnews_gone'").fetchone():
            return
        with self.lock:
            self.c.execute("DELETE FROM record WHERE type IN ('good','find','meme')")
            self.c.execute("DELETE FROM activity WHERE kind='record' OR text LIKE '%小确幸%' OR text LIKE '%好消息%'")
            self.c.execute("UPDATE memory SET kind='event' WHERE kind='good_news'")
            self.c.execute("INSERT OR REPLACE INTO profile(k, v) VALUES('goodnews_gone', 'true')")

    def _review_gone(self) -> None:
        """2026-11 阶段回望下线（愿望卡上换成蜕变报告的入口）、陪伴偏好里的「多久提醒一次」去掉（和主动消息重了）：
        写过的回望连同动态一起删掉，提醒频率这一项清空。经验和金币的账不动。每个账号只做一次。"""
        if self.c.execute("SELECT 1 FROM profile WHERE k='review_gone'").fetchone():
            return
        with self.lock:
            self.c.execute("DROP TABLE IF EXISTS reflection")
            self.c.execute("DELETE FROM activity WHERE text LIKE '%阶段回望%'")
            self.c.execute("DELETE FROM profile WHERE k='remind_pref'")
            self.c.execute("INSERT OR REPLACE INTO profile(k, v) VALUES('review_gone', 'true')")

    # ---- memory -------------------------------------------------------------
    def add_memory(self, text: str, kind: str = "insight", source: str = "chat", status: str = "active", cat: str = "") -> dict:
        text = clip(text, 240)
        mid = new_id("m")
        t = now().isoformat(timespec="microseconds")
        with self.tx():
            self.c.execute("INSERT INTO memory(id, kind, text, source, status, created_at, updated_at) VALUES(?,?,?,?,?,?,?)",
                           (mid, kind, text, source, status, t, t))
            self.c.execute("INSERT INTO memory_fts(id, tok) VALUES(?,?)", (mid, fts_doc(text + " " + kind)))
            if cat:
                self.c.execute("UPDATE memory SET cat=? WHERE id=?", (cat, mid))
        return self.get_memory(mid)

    def set_cat(self, mid: str, cat: str) -> None:
        with self.tx():
            self.c.execute("UPDATE memory SET cat=? WHERE id=?", (cat, mid))

    def get_memory(self, mid: str) -> dict | None:
        r = self.c.execute("SELECT * FROM memory WHERE id=?", (mid,)).fetchone()
        return dict(r) if r else None

    def update_memory(self, mid: str, text: str | None = None, status: str | None = None, kind: str | None = None,
                      reason: str = "", evidence: str = "") -> dict | None:
        m = self.get_memory(mid)
        if not m:
            return None
        with self.tx():
            if text is not None and text != m["text"]:
                text = clip(text, 240)
                self.c.execute("UPDATE memory SET text=?, updated_at=? WHERE id=?", (text, iso(), mid))
                self.c.execute("DELETE FROM memory_fts WHERE id=?", (mid,))
                self.c.execute("INSERT INTO memory_fts(id, tok) VALUES(?,?)", (mid, fts_doc(text + " " + (kind or m["kind"]))))
                self._rev(mid, m["text"], text, reason or "edit", evidence)
            if status is not None:
                self.c.execute("UPDATE memory SET status=?, updated_at=? WHERE id=?", (status, iso(), mid))
            if kind is not None:
                self.c.execute("UPDATE memory SET kind=? WHERE id=?", (kind, mid))
        return self.get_memory(mid)

    def delete_memory(self, mid: str, reason: str = "forget", evidence: str = "") -> bool:
        m = self.get_memory(mid)
        with self.tx():
            n = self.c.execute("DELETE FROM memory WHERE id=?", (mid,)).rowcount
            self.c.execute("DELETE FROM memory_fts WHERE id=?", (mid,))
            if n and m:
                self._rev(mid, m["text"], None, reason, evidence)
        return n > 0

    def _rev(self, mid: str, old: str | None, new: str | None, reason: str, evidence: str = "") -> None:
        """Every change to a memory keeps its before/after and why — the
        「变更依据」 that lets a user see how 小光 came to believe something."""
        self.c.execute("INSERT INTO memory_rev(id, memory_id, old_text, new_text, reason, evidence, at) VALUES(?,?,?,?,?,?,?)",
                       (new_id("v"), mid, old, new, reason, clip(evidence or "", 200), now().isoformat(timespec="microseconds")))

    def revisions(self, limit: int = 40) -> list[dict]:
        return [dict(r) for r in self.c.execute("SELECT * FROM memory_rev ORDER BY at DESC, rowid DESC LIMIT ?", (limit,))]

    # ---- counters --------------------------------------------------------------
    def stat(self, k: str) -> int:
        r = self.c.execute("SELECT n FROM stat WHERE k=?", (k,)).fetchone()
        return int(r["n"]) if r else 0

    def bump(self, k: str, n: int = 1) -> int:
        with self.lock:
            self.c.execute("INSERT INTO stat(k, n) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET n = n + ?", (k, n, n))
        return self.stat(k)

    # ---- daily digests -------------------------------------------------------
    def digests(self, limit: int = 14) -> list[dict]:
        from . import memory

        gone = memory.forgotten(self)
        out = []
        for r in self.c.execute("SELECT * FROM digest ORDER BY day DESC LIMIT ?", (limit,)):
            d = dict(r)
            d["highlights"] = loads(d["highlights"], [])
            d["stats"] = loads(d["stats"], {})
            d["ops"] = loads(d["ops"], [])
            d["page"] = loads(d.get("page") or "", {}) or {}
            at = d["day"]
            d = memory.redact_fields(d, at, gone, "summary", "highlights")
            d["page"] = memory.redact_fields(d["page"], at, gone, "title", "body", "quote")
            d["ops"] = [o for item in d["ops"] if (o := memory.redact_fields(item, at, gone, "text", "old")).get("text")]
            out.append(d)
        return out

    def save_digest(self, day: str, summary: str, highlights: list, stats: dict, ops: list, by_model: bool,
                    page: dict | None = None) -> None:
        with self.lock:
            self.c.execute("INSERT OR REPLACE INTO digest(day, summary, highlights, stats, ops, by_model, created_at, page) "
                           "VALUES(?,?,?,?,?,?,?,?)", (day, summary, dumps(highlights), dumps(stats), dumps(ops),
                                                       1 if by_model else 0, iso(), dumps(page) if page else ""))

    # ---- 小光的笔记本：一周一页（core/weekly.py）--------------------------------
    def _week_page(self, r, gone: list[dict]) -> dict:
        from . import memory

        page = memory.redact_fields(loads(r["page"], {}) or {}, r["week"], gone, "title", "body", "quotes", "bits")
        return {"week": r["week"], "page": page, "final": bool(r["final"]), "at": r["created_at"]}

    def week_pages(self, limit: int = 16) -> list[dict]:
        from . import memory

        gone = memory.forgotten(self)
        return [self._week_page(r, gone) for r in self.c.execute("SELECT * FROM week_page ORDER BY week DESC LIMIT ?", (limit,))]

    def week_page(self, week: str) -> dict | None:
        from . import memory

        r = self.c.execute("SELECT * FROM week_page WHERE week=?", (week,)).fetchone()
        return self._week_page(r, memory.forgotten(self)) if r else None

    def save_week(self, week: str, page: dict, final: bool = True) -> None:
        with self.lock:
            self.c.execute("INSERT OR REPLACE INTO week_page(week, page, final, created_at) VALUES(?,?,?,?)",
                           (week, dumps(page), 1 if final else 0, iso()))

    def memories(self, status: str | None = None, limit: int = 200, statuses: tuple | None = None) -> list[dict]:
        if statuses:
            q = ",".join("?" * len(statuses))
            rows = self.c.execute(f"SELECT * FROM memory WHERE status IN ({q}) ORDER BY created_at DESC, rowid DESC LIMIT ?", (*statuses, limit))
        elif status:
            rows = self.c.execute("SELECT * FROM memory WHERE status=? ORDER BY created_at DESC, rowid DESC LIMIT ?", (status, limit))
        else:
            rows = self.c.execute("SELECT * FROM memory WHERE status!='archived' ORDER BY created_at DESC, rowid DESC LIMIT ?", (limit,))
        return [dict(r) for r in rows]

    def search(self, query: str, k: int = 6, include_guess: bool = False, fallback: bool = False) -> list[dict]:
        """Hybrid retrieval: FTS5 BM25 relevance × recency decay × memory-kind weight.

        Without embeddings (the relay has no /v1/embeddings) this is a
        lexical retriever, which handles the short, personal facts we store
        well. fallback=True: when nothing matches lexically, return the most recent ones (used for the per-turn context).
        """
        q = fts_query(query)
        cand: dict[str, float] = {}
        if q:
            try:
                for r in self.c.execute("SELECT id, bm25(memory_fts) AS s FROM memory_fts WHERE memory_fts MATCH ? ORDER BY s LIMIT 40", (q,)):
                    cand[r["id"]] = -r["s"]  # bm25 is lower-is-better
            except sqlite3.OperationalError:
                cand = {}
        ok = ("active", "guess") if include_guess else ("active",)
        out = []
        ref = now()
        for mid, rel in cand.items():
            m = self.get_memory(mid)
            if not m or m["status"] not in ok:
                continue
            age_days = max(0.0, (ref - (parse_iso(m["updated_at"]) or ref)).total_seconds() / 86400)
            recency = 0.6 + 0.4 * math.exp(-age_days / 21)
            m["score"] = round((rel + 1e-6) * recency * KIND_WEIGHT.get(m["kind"], 1.0) * 1e6, 3)
            out.append(m)
        out.sort(key=lambda m: m["score"], reverse=True)
        out = out[:k]
        if not out and fallback:   # 一个词都没对上：退回最近的几条，免得小光对 TA 一无所知
            out = [m for m in self.memories(statuses=ok, limit=k)]
        if out:
            with self.lock:
                self.c.executemany("UPDATE memory SET hits=hits+1 WHERE id=?", [(m["id"],) for m in out])
        return out

    def similar(self, text: str, k: int = 5, statuses: tuple = ("active", "guess")) -> list[dict]:
        """和一句话最像的几条记忆（字的两两组合重合度，Dice 系数 0–1）。
        写记忆前查重（mem0 的 ADD / UPDATE / NOOP）、更正记忆时找是哪一条，都用它。"""
        a = set(tokens(text))
        if not a:
            return []
        q = ",".join("?" * len(statuses))
        out = []
        for r in self.c.execute(f"SELECT * FROM memory WHERE status IN ({q})", statuses):
            b = set(tokens(r["text"]))
            if b:
                m = dict(r)
                m["sim"] = round(2 * len(a & b) / (len(a) + len(b)), 3)
                out.append(m)
        out.sort(key=lambda m: m["sim"], reverse=True)
        return [m for m in out[:k] if m["sim"] > 0]

    PINNED_KINDS = ("boundary", "identity", "preference", "intent")
    PROTECTED_SOURCES = ("chat:explicit", "confirmed", "onboarding", "scene:relearn", "scene:seven_steps_lite")

    def pinned(self, max_chars: int = 700) -> list[dict]:
        """一直放在小光眼前的要点（Letta 的 core memory block）：边界、身份、偏好、想要的，
        TA 亲口让记的、确认过的排前面，新的排前面；总字数有上限，再多的靠每轮检索。"""
        q = ",".join("?" * len(self.PINNED_KINDS))
        rows = [dict(r) for r in self.c.execute(
            f"SELECT * FROM memory WHERE status='active' AND kind IN ({q}) ORDER BY updated_at DESC", self.PINNED_KINDS)]
        rows.sort(key=lambda m: (m["kind"] != "boundary", m["source"] not in self.PROTECTED_SOURCES))
        out, used = [], 0
        for m in rows:
            if used + len(m["text"]) > max_chars:
                continue
            used += len(m["text"])
            out.append(m)
        return out

    # ---- plan steps ---------------------------------------------------------
    def add_step(self, title: str, why: str = "", wish: str = "", due_day: str | None = None, wish_id: str = "",
                 scheduled_day: str = "") -> dict:
        sid = new_id("s")
        if not wish_id:
            wish_id = self.profile().get("current_wish") or ""
        with self.lock:
            self.c.execute("INSERT INTO step(id, title, why, status, wish, due_day, created_at, wish_id, scheduled_day) "
                           "VALUES(?,?,?,?,?,?,?,?,?)",
                           (sid, clip(title, 80), clip(why, 160), "todo", clip(wish, 80), due_day or day_key(), iso(), wish_id,
                            scheduled_day or ""))
        return dict(self.c.execute("SELECT * FROM step WHERE id=?", (sid,)).fetchone())

    def step(self, sid: str) -> dict | None:
        r = self.c.execute("SELECT * FROM step WHERE id=?", (sid,)).fetchone()
        return dict(r) if r else None

    def schedule_step(self, sid: str, day: str) -> dict | None:
        """把一件还没做的小步安排到某天（day 为空 = 不安排了）。手动改过日期，就不再算偷懒日挪过来的。"""
        with self.lock:
            n = self.c.execute("UPDATE step SET scheduled_day=?, rest_from='' WHERE id=? AND status='todo'",
                               (day or "", sid)).rowcount
        return self.step(sid) if n else None

    def steps(self, limit: int = 100) -> list[dict]:
        # rowid 兜底：同一秒加进来的几步（比如一起加进计划的）也保持加入的先后
        return [dict(r) for r in self.c.execute("SELECT * FROM step ORDER BY created_at DESC, rowid DESC LIMIT ?", (limit,))]

    def set_step(self, sid: str, status: str) -> dict | None:
        with self.lock:
            done = iso() if status == "done" else None
            n = self.c.execute("UPDATE step SET status=?, done_at=? WHERE id=?", (status, done, sid)).rowcount
        if not n:
            return None
        return dict(self.c.execute("SELECT * FROM step WHERE id=?", (sid,)).fetchone())

    def complete_step(self, sid: str | None = None, title: str | None = None) -> dict | None:
        """Mark a todo step done by id, or by fuzzy title match (the model often only knows the title)."""
        from . import loop

        hit = self.find_todo_step(sid, title)
        return loop.done(self, hit["id"]) if hit else None

    def find_todo_step(self, sid: str | None = None, title: str | None = None) -> dict | None:
        from .loop import active_steps
        from .util import tokens

        todo = active_steps(self)
        if sid:
            return next((x for x in todo if x["id"] == sid), None)
        t = (title or "").strip()
        if not t:
            return None
        today = day_key()
        todo = [x for x in todo if (x["scheduled_day"] or "") <= today and (x["week"] or "") <= today]
        todo.sort(key=lambda x: (x["scheduled_day"] != today, not x["scheduled_day"], x["start_at"] or ""))
        exact = next((x for x in todo if x["title"] == t), None)
        if exact:
            return exact
        hit = next((x for x in todo if t in x["title"] or x["title"] in t), None)
        if hit:
            return hit
        want = set(tokens(t))
        score, candidate = max(((len(want & set(tokens(x["title"]))), x) for x in todo),
                               key=lambda item: item[0], default=(0, None))
        return candidate if score >= 2 else None

    # ---- records（现在只剩偷懒日 rest；好消息 2026-11 下线，换成了瞬间）---------
    def add_record(self, type_: str, text: str, day: str | None = None) -> dict:
        rid = new_id("r")
        with self.lock:
            self.c.execute("INSERT INTO record(id, type, text, day, created_at) VALUES(?,?,?,?,?)",
                           (rid, type_, clip(text, 200), day or day_key(), iso()))
        return dict(self.c.execute("SELECT * FROM record WHERE id=?", (rid,)).fetchone())

    def records(self, limit: int = 500) -> list[dict]:
        """偷懒日（rest）。"""
        return [dict(r) for r in self.c.execute("SELECT * FROM record ORDER BY day DESC, created_at DESC LIMIT ?", (limit,))]

    # ---- transcript ---------------------------------------------------------
    def add_msg(self, role: str, content: str, meta: dict | None = None, at: str | None = None) -> dict:
        mid = new_id("c")
        with self.lock:
            self.c.execute("INSERT INTO msg(id, role, content, meta, created_at) VALUES(?,?,?,?,?)",
                           (mid, role, content, dumps(meta or {}), at or iso()))
        return {"id": mid, "role": role, "content": content, "meta": meta or {}, "created_at": at or iso()}

    def msgs(self, limit: int = 80) -> list[dict]:
        rows = self.c.execute("SELECT * FROM msg ORDER BY created_at DESC, rowid DESC LIMIT ?", (limit,)).fetchall()
        return [{**dict(r), "meta": loads(r["meta"], {})} for r in reversed(rows)]

    def msgs_on(self, day: str) -> list[dict]:
        rows = self.c.execute("SELECT * FROM msg WHERE substr(created_at,1,10)=? ORDER BY created_at, rowid", (day,)).fetchall()
        return [{**dict(r), "meta": loads(r["meta"], {})} for r in rows]

    # ---- activity log -------------------------------------------------------
    def log(self, kind: str, text: str) -> None:
        with self.lock:
            self.c.execute("INSERT INTO activity(id, kind, text, at) VALUES(?,?,?,?)", (new_id("a"), kind, clip(text, 140), iso()))

    def activity(self, limit: int = 40) -> list[dict]:
        return [dict(r) for r in self.c.execute("SELECT * FROM activity ORDER BY at DESC, rowid DESC LIMIT ?", (limit,))]

    # ---- inbox (proactive) --------------------------------------------------
    def push_inbox(self, text: str, cue: str) -> dict:
        iid = new_id("i")
        with self.lock:
            self.c.execute("INSERT INTO inbox(id, text, cue, created_at) VALUES(?,?,?,?)", (iid, text, cue, iso()))
        return {"id": iid, "text": text, "cue": cue}

    def unseen_inbox(self) -> list[dict]:
        return [dict(r) for r in self.c.execute("SELECT * FROM inbox WHERE seen=0 ORDER BY created_at")]

    def mark_inbox_seen(self) -> None:
        with self.lock:
            self.c.execute("UPDATE inbox SET seen=1 WHERE seen=0")

    # ---- scene runs ---------------------------------------------------------
    def scene_active(self) -> dict | None:
        r = self.c.execute("SELECT * FROM scene_run WHERE status='active' ORDER BY created_at DESC LIMIT 1").fetchone()
        return {**dict(r), "answers": loads(r["answers"], [])} if r else None

    def scene_start(self, scene: str) -> dict:
        with self.lock:
            self.c.execute("UPDATE scene_run SET status='abandoned' WHERE status='active'")
            rid = new_id("sc")
            self.c.execute("INSERT INTO scene_run(id, scene, step, answers, status, created_at) VALUES(?,?,?,?,?,?)",
                           (rid, scene, 0, "[]", "active", iso()))
        return self.scene_active()

    def scene_update(self, rid: str, step: int, answers: list, status: str = "active") -> None:
        with self.lock:
            self.c.execute("UPDATE scene_run SET step=?, answers=?, status=?, "
                           "done_at=CASE WHEN ?='done' THEN COALESCE(done_at,?) ELSE done_at END WHERE id=?",
                           (step, dumps(answers), status, status, iso(), rid))

    def scenes_done(self) -> list[dict]:
        return [dict(r) for r in self.c.execute("SELECT scene, created_at FROM scene_run WHERE status='done'")]

    # ---- academy read marks -------------------------------------------------
    def mark_read(self, article_id: str) -> None:
        with self.lock:
            self.c.execute("INSERT OR IGNORE INTO article_read(id, at) VALUES(?,?)", (article_id, iso()))

    def read_ids(self) -> set[str]:
        return {r["id"] for r in self.c.execute("SELECT id FROM article_read")}

    # ---- aggregates ---------------------------------------------------------
    def counts(self) -> dict:
        q = lambda sql, *a: self.c.execute(sql, a).fetchone()[0]
        created = parse_iso(self.profile().get("created_at")) or now()
        return {
            "days": max(1, (now().date() - created.date()).days + 1),
            "moments": q("SELECT COUNT(*) FROM moment"),
            "rest": q("SELECT COUNT(DISTINCT day) FROM record WHERE type='rest'"),
            "done": q("SELECT COUNT(*) FROM step WHERE status='done'"),
            "todo": q("SELECT COUNT(*) FROM step WHERE status='todo'"),
            "memories": q("SELECT COUNT(*) FROM memory WHERE status='active'"),
            "guesses": q("SELECT COUNT(*) FROM memory WHERE status='guess'"),
        }

    # names used by the agent / scenes / scheduler layers
    add_message = add_msg
    messages = msgs
    add_inbox = push_inbox

    def inbox(self, unseen_only: bool = False) -> list[dict]:
        if unseen_only:
            return self.unseen_inbox()
        return [dict(r) for r in self.c.execute("SELECT * FROM inbox ORDER BY created_at DESC LIMIT 20")]

    def start_scene(self, scene: str) -> dict:
        return self.scene_start(scene)

    def get_scene(self, rid: str) -> dict | None:
        r = self.c.execute("SELECT * FROM scene_run WHERE id=?", (rid,)).fetchone()
        if not r:
            return None
        d = {**dict(r), "answers": loads(r["answers"], [])}
        d["status"] = "open" if d["status"] == "active" else d["status"]
        return d

    def update_scene(self, rid: str, step: int, answers: list, status: str = "active") -> None:
        self.scene_update(rid, step, answers, status)

