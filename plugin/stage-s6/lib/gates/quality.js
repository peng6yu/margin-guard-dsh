// 布线质量度量（S5 产物 routes.json）：拐角/碎段，供 scripts/route-quality.mjs 与 S6 Q4 硬闸门共用同一套口径。
// 口径（2026-12-27，2026-12-29 加 45° 倒角识别）：同网同层相邻段首尾相接（TOL 0.06mil）的转向：>5° 计 joint；
// 5°–70° 45°、70°–135° 90°、>135° 折返；jog = 两侧都是拐角且中间段 < max(6, 1.5×线宽)；shortTurns = 中间段 <15mil。
// 同网相邻段首尾相反、夹角≈180° 的共线重叠（MST 分支在结点处拼接的伪影）不是拐角，不计 joint/turn/foldback。
// 45° 倒角（2026-12-29 起布线器默认把 90° 拐角切成 10mil 斜段）：
// 一段短斜段两侧都是约 45° 的 joint → 记 1 次 chamfer，两侧 joint 与这段斜段不再计 turn / jog / shortTurn。
// turns 只统计没被倒角吃掉的尖角；bends = turns + chamfers（总转向数）。
// chamferPct（2026-12-29 修正）= chamfers / (chamfers + turn90 + foldbacks)：需要倒角的尖角（90°/折返）里被倒角吃掉的占比；
// 天然 45° 转向（长斜线、relaxed 斜步的 45° joint）不是直角折线，不再拉低倒角覆盖率。
export function analyzeCorners(segs, edges) {
  const byNet = new Map();
  for (const s of segs || []) {
    if (!byNet.has(s.net)) byNet.set(s.net, []);
    byNet.get(s.net).push(s);
  }
  const TOL = 0.06;
  const lenOf = (s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  let joints = 0, turns = 0, turn90 = 0, turn45 = 0, foldbacks = 0, jogs = 0, shortTurns = 0, chamfers = 0;
  for (const list of byNet.values()) {
    const jointOf = []; // jointOf[k] = list[k-1] 与 list[k] 的连接角（null = 不相接/换层）
    // 先算所有 joint（角度值），再识别倒角段，最后才归入 turn 类别。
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
            if (j > 175) j = null;
            else joints++;
          }
        }
      }
      jointOf[i] = j;
    }
    // 倒角识别：中间段是 45° 短斜段，且两侧 joint 都是 5°–70°。
    const isChamferSeg = new Array(list.length).fill(false);
    const consumedJoint = new Array(list.length).fill(false);
    for (let k = 1; k + 1 < list.length; k++) {
      const b = list[k], jIn = jointOf[k], jOut = jointOf[k + 1];
      if (jIn == null || jOut == null) continue;
      if (!(jIn > 5 && jIn < 70 && jOut > 5 && jOut < 70)) continue;
      const dx = Math.abs(b.x2 - b.x1), dy = Math.abs(b.y2 - b.y1);
      if (!(dx > TOL && dy > TOL)) continue;
      const len = Math.hypot(dx, dy);
      if (Math.abs(dx - dy) > Math.max(0.2, len * 0.02)) continue; // 必须 45°
      if (len > 60) continue; // 倒角段应短；长斜线走线不算倒角
      isChamferSeg[k] = true;
      consumedJoint[k] = true;
      consumedJoint[k + 1] = true;
      chamfers++;
    }
    for (let i = 1; i < list.length; i++) {
      const j = jointOf[i];
      if (j == null || consumedJoint[i]) continue;
      if (j > 5) {
        turns++;
        if (j > 135) foldbacks++; else if (j > 70) turn90++; else turn45++;
      }
    }
    for (let k = 1; k + 1 < list.length; k++) {
      if (isChamferSeg[k] || consumedJoint[k] || consumedJoint[k + 1]) continue;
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
  const bends = turns + chamfers;
  const sharp90 = turn90 + foldbacks;
  return {
    joints, turns, turn90, turn45, foldbacks, sharp90, jogs, shortTurns, chamfers, bends,
    turnsPerEdge: e ? r2(turns / e) : null,
    bendsPerEdge: e ? r2(bends / e) : null,
    chamferPct: (chamfers + sharp90) ? Math.round(1000 * chamfers / (chamfers + sharp90)) / 10 : 100,
    // 2026-12-29：倒角被单独计入 chamfers 后，「未倒角拐角里 90° 占多少」按不含折返的口径统计，
    // 折返（>135°）由 foldbackPct 单独反映。
    turn90Pct: (turns - foldbacks) > 0 ? Math.round(1000 * turn90 / (turns - foldbacks)) / 10 : 0,
    turn45Pct: turns ? Math.round(1000 * turn45 / turns) / 10 : 0,
    foldbackPct: turns ? Math.round(1000 * foldbacks / turns) / 10 : 0,
    jogsPerEdge: e ? r2(jogs / e) : null,
  };
}
