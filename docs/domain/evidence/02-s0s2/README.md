# S0–S2 端到端证据

> 2026-12-07。这是**在浏览器里真点出来**的一次完整流程产物，不是单测产物。

## 证明了什么

一条完整路径：需求对话 → 草案 → 确认推导值 → 反向检查 → 接受风险 →
锁定，且锁定后的哈希可独立复算。

| 文件 | 说明 |
| --- | --- |
| `specs/v1.json` | 锁定的方案快照（只读，不可变） |
| `specs/v1.manifest.json` | 环境清单 + hash |
| `draft-before-lock.json` | 锁定前的草案（可对比两者的差异） |
| `events.jsonl` | 关键事件（spec_locked 等） |

## 当时的操作序列

1. 新建会话（空 body）
2. 把"成本维度"关掉（此时还没有草案）
3. 两个阻塞问题都答"不知道，按建议来"
   → 草案自动生成；`acceptance.G4.required` 随成本开关为 `false`
4. 把成本维度打开 → `G4.required` 变回 `true`
5. 进 S1，逐个确认 4 项模型推导值（电源轨 BATT / 3V3、架构 regulator / radio）
6. 进 S2，跑反向检查，接受 14 条候选风险
7. 13/13 通过，三点确认，锁定

## 怎么验证它是真的

```bash
cd margin-guard
python3 - <<'PY'
import json, hashlib
spec = json.load(open("evidence/02-s0s2/specs/v1.json"))
for k in ("locked_at", "locked_by", "session_id"):
    spec.pop(k, None)
canonical = json.dumps(spec, sort_keys=True, ensure_ascii=False,
                       separators=(",", ":"), allow_nan=False)
print("recomputed:", hashlib.sha256(canonical.encode()).hexdigest()[:16])
print("manifest  :", json.load(open("evidence/02-s0s2/specs/v1.manifest.json"))["hash"])
PY
```

两者必须一致。这是"锁定"这件事唯一有意义的证据。

## 这一轮从浏览器里抓出来的 bug（都已修）

| # | 现象 | 根因 |
| --- | --- | --- |
| 1 | 答完问题界面不刷新 | `answer` 返回信封缺 `state`/`questions` |
| 2 | 草案把 3.0V 锂电接 3.3V LDO | 模板物理错误（LDO 不能升压） |
| 3 | S2 第 4 项无法通过 | S1 没有"确认模型推导值"的入口 |
| 4 | 锁定后状态栏仍"未锁定" | 锁定后没刷新 state |
| 5 | S1 永远显示"正在校验…" | 首次加载从不调用校验接口 |
| 6 | 成本关闭时选项仍显示"+¥8" | 只过滤了真实价格，没过滤文案 |
| 7 | 无草案时成本开关点了没反应 | 开关走 PATCH，没草案必然 409 |

**7 个里没有一个能被单元测试发现**，全部是"接口各自正确、连起来不通"。
