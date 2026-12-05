// 生活轮：北极星画像的六块（core/loop.py AREAS 同一份）和一张雷达图。
// 建档时 TA 给每块打 1–5 分（现在过得怎么样），北极星页上也画这一张，看得见自己的起点。
export const AREAS = [
  ["body", "身体与作息", "身体", "leaf", "var(--c-mint)"],
  ["work", "工作与学业", "工作", "sparkles", "var(--c-lemon)"],
  ["mind", "情绪与内心", "情绪", "wind", "var(--c-sky)"],
  ["relation", "关系与陪伴", "关系", "heart", "var(--c-pink)"],
  ["grow", "兴趣与成长", "成长", "book", "var(--c-violet)"],
  ["life", "生活与财务", "生活", "sun", "var(--c-coral)"],
];
export const areaOf = (k) => AREAS.find((a) => a[0] === k) || AREAS[5];

// vals: {body: 1–5, ...}；没打分的那一块画在 0。labels：外圈写短名字
export function radarSVG(vals = {}, { size = 200, labels = true, cls = "" } = {}) {
  const c = size / 2, R = size * (labels ? 0.33 : 0.44);
  const pt = (i, r) => { const a = (-90 + i * 60) * Math.PI / 180; return [c + r * Math.cos(a), c + r * Math.sin(a)]; };
  const poly = (r) => AREAS.map((_, i) => pt(i, r).map((v) => v.toFixed(1)).join(",")).join(" ");
  const rings = [1, 2, 3, 4, 5].map((n) => `<polygon points="${poly((R * n) / 5)}" class="rd-ring ${n === 5 ? "out" : ""}"/>`).join("");
  const axes = AREAS.map((_, i) => { const [x, y] = pt(i, R); return `<line x1="${c}" y1="${c}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="rd-axis"/>`; }).join("");
  const has = AREAS.some(([k]) => vals[k]);
  const shape = AREAS.map(([k], i) => pt(i, (R * (vals[k] || 0)) / 5).map((v) => v.toFixed(1)).join(",")).join(" ");
  const dots = AREAS.map(([k, , , , col], i) => { if (!vals[k]) return ""; const [x, y] = pt(i, (R * vals[k]) / 5); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${size > 120 ? 4 : 2.6}" style="fill:${col}"/>`; }).join("");
  const lbl = labels ? AREAS.map(([, , short], i) => {
    const [x, y] = pt(i, R + size * 0.1);
    const anchor = Math.abs(x - c) < 4 ? "middle" : x > c ? "start" : "end";
    return `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="${anchor}" class="rd-lbl">${short}</text>`;
  }).join("") : "";
  return `<svg class="radar ${cls}" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">
    ${rings}${axes}${has ? `<polygon points="${shape}" class="rd-shape"/>` : ""}${dots}${lbl}</svg>`;
}
