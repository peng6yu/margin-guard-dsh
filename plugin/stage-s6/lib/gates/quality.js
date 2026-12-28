// 布线质量度量（S5 产物 routes.json）：拐角/碎段，供 scripts/route-quality.mjs 与 S6 Q4 硬闸门共用同一套口径。
// 口径（2026-12-27）：同网同层相邻段首尾相接（TOL 0.06mil）的转向：>5° 计 turn；
// 5°–70° 45°、70°–135° 90°、>135° 折返；jog = 两侧都是拐角且中间段 < max(6, 1.5×线宽)；shortTurns = 中间段 <15mil。
export function analyzeCorners(segs, edges) {
  const byNet = new Map();
  for (const s of segs || []) {
    if (!byNet.has(s.net)) byNet.set(s.net, []);
    byNet.get(s.net).push(s);
  }
  const TOL = 0.06;
  const lenOf = (s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  let joints = 0, turns = 0, turn90 = 0, turn45 = 0, foldbacks = 0, jogs = 0, shortTurns = 0;
  for (const list of byNet.values()) {
    const jointOf = []; // jointOf[k] = list[k-1] 与 list[k] 的连接角（null = 不相接/换层）
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i];
      let j = null;
      if (a.layer === b.layer) {
        const fwd = Math.abs(a.x2 - b.x1) <= TOL && Math.abs(a.y2 - b.y1) <= TOL;
        const rev = Math.abs(a.x2 - b.x2) <= TOL && Math.abs(a.y2 - b.y2) <= TOL;
        if (fwd || rev) {
          const adx = a.x2 - a.x1, ady = a.y2 - a.y1;
          const bdx = fwd ? b.x2 - b.x1 : b.x1 - b.x2;
          const bdy = fwd ? b.y2 - b.y1 : b.y1 - b.y2;
          const la = Math.hypot(adx, ady), lb = Math.hypot(bdx, bdy);
          if (la > 1e-6 && lb > 1e-6) {
            const cos = Math.max(-1, Math.min(1, (adx * bdx + ady * bdy) / (la * lb)));
            j = Math.acos(cos) * 180 / Math.PI;
            joints++;
            if (j > 5) {
              turns++;
              if (j > 135) foldbacks++; else if (j > 70) turn90++; else turn45++;
            }
          }
        }
      }
      jointOf[i] = j;
    }
    for (let k = 1; k + 1 < list.length; k++) {
      const jIn = jointOf[k], jOut = jointOf[k + 1];
      if (jIn == null || jOut == null) continue;
      if (jIn > 5 && jOut > 5) {
        const b = list[k];
        const w = Number(b.widthMil) || 10;
        const len = lenOf(b);
        if (len < Math.max(6, 1.5 * w)) jogs++;
        if (len < 15) shortTurns++;
      }
    }
  }
  const e = Number(edges) || 0;
  const r2 = (v) => Math.round(v * 100) / 100;
  return {
    joints, turns, turn90, turn45, foldbacks, jogs, shortTurns,
    turnsPerEdge: e ? r2(turns / e) : null,
    turn90Pct: turns ? Math.round(1000 * turn90 / turns) / 10 : 0,
    turn45Pct: turns ? Math.round(1000 * turn45 / turns) / 10 : 0,
    foldbackPct: turns ? Math.round(1000 * foldbacks / turns) / 10 : 0,
    jogsPerEdge: e ? r2(jogs / e) : null,
  };
}