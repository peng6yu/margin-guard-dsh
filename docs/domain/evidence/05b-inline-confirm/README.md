# 就地确认修复后的复跑证据

> 2026-12-07 18:59。证明 S2「第 4 项就地确认」这个修复本身在浏览器里真的生效，
> 且整条流程仍能锁到 13/13。

## 这次专门验证的

**修复前**：第 4 项失败，S2 面板只显示 `power_tree.rails.3V3` 这个路径，
面板里没有任何按钮能确认它，用户得自己切回 S1 找左侧栏。

**修复后**：第 4 项失败项下方直接出现两个按钮：

```
✗ 4.model_derived_confirmed  1 个模型推导值未确认  硬
  power_tree.rails.3V3
  [确认 电源轨 3V3（300mA · ← BATT）]
  [确认 架构 power.regulator（系统默认：boost（可改选或确认））]
```

点确认后**当场**变绿，没有切面板、没有刷新页面。

## 这一轮的 hash

`sha256:b8a63912d4680a4a`（与 `05-llm-ready` 的 `a7db61c3...` 不同——
两次的 spec 参数不同：这次上报间隔选了 5 分钟，架构默认值也不同）。

## 验证

```bash
cd margin-guard
python3 - <<'PY'
import json, hashlib
spec = json.load(open("evidence/05b-inline-confirm/specs/v1.json"))
for k in ("locked_at", "locked_by", "session_id"):
    spec.pop(k, None)
canon = json.dumps(spec, sort_keys=True, ensure_ascii=False,
                   separators=(",", ":"), allow_nan=False)
print("recomputed:", "sha256:" + hashlib.sha256(canon.encode()).hexdigest()[:16])
print("manifest  :", json.load(open("evidence/05b-inline-confirm/specs/v1.manifest.json"))["hash"])
PY
```

预期两者都是 `sha256:b8a63912d4680a4a`。
