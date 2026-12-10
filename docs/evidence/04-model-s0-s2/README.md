# 真模型驱动的 S0–S2 证据

> 2026-12-07。**全部由真实大模型生成，不是 scripted 预设题组。**

## 用的什么

- 端点：`https://amr-link.open-design.ai/v1`（OpenAI 兼容）
- 模型：`deepseek-v4.1-flash`
- 密钥：运行时注入环境变量，未入库

## 完整路径（浏览器真点）

```
用户："做个贴墙安装的室内温湿度监测节点，电池供电，续航越久越好"
  ↓ 模型实时生成 3 个问题（2 个阻塞）
答两个阻塞问题（都点"不知道，按建议来"）
  → radio = zigbee（模型推荐项）
  → battery = aa_x2（模型推荐项）
  ↓ 草案自动生成
S1：确认 4 项模型推导值
S2：反向检查 → 接受 9 条风险 → 13/13
  ↓
锁定 v1，sha256:09700edb42259059
```

## 草案的关键数字（能不能用，看这里）

| 项 | 值 | 来源 |
| --- | --- | --- |
| 电池 | 2×AA 碱性，标称 3.0V，2.0–3.2V | `library`（带出处说明） |
| 稳压拓扑 | **boost** | 由 2.0–3.2V → 3.3V 推导 |
| 无线 | zigbee | 用户接受模型推荐 |
| 接口 | `Zigbee/Thread` | 跟随无线选择，不是写死 BLE |

**注意拓扑是 boost 不是 buck_boost**：2×AA 最高 3.2V，始终低于 3.3V，
只能升压。同一份代码在选锂电（3.0–4.2V）时会判成 buck_boost。

## 怎么验证

```bash
python3 - <<'PY'
import json, hashlib
s = json.load(open("evidence/04-model-s0-s2/specs/v1.json"))
for k in ("locked_at", "locked_by", "session_id"): s.pop(k, None)
c = json.dumps(s, sort_keys=True, ensure_ascii=False,
               separators=(",", ":"), allow_nan=False)
print("recomputed:", hashlib.sha256(c.encode()).hexdigest()[:16])
print("manifest  :", json.load(open("evidence/04-model-s0-s2/specs/v1.manifest.json"))["hash"])
PY
```

## 这一轮真模型暴露的问题（都已修）

| # | 问题 | 为什么单测抓不到 |
| --- | --- | --- |
| 1 | `NO_PROXY` 含 `[::1]`，httpx 构造即抛异常 | 测试用假 provider，不走 httpx |
| 2 | "不知道"对模型题无效（choice=null） | 默认值表只认 scripted 题号 |
| 3 | 接口名写死 BLE | 只在选非 BLE 时才暴露 |
| 4 | 电池选型不影响电源轨电压 | 需要真实回答才会触发 |
| 5 | 文字改决定不进 spec | 需要真实对话序列 |
| 6 | 模型自造 path（`batt_type`）产生重复矛盾节点 | 需要模型自由发挥才会出现 |
| 7 | 模型自造取值（`2xAA_LiFeS2`）匹配不上词表 | 同上 |

**共同点：全是"接口各自正确、连起来/真实输入下才错"。**

## 由此确立的设计原则

**模型只能在代码定义的词表里选，不能自造 key。**

- path 词表：`comms.radio`、`power.battery`、`power.load` 等，写进提示词
- 取值词表：电池/无线各自枚举
- 别名归一化：`batt_type`/`battery`/`power.chemistry` → `power.battery`
- 写前查重：同义路径更新已有节点，不新建

模型负责「选哪个、为什么」，代码负责「叫什么、写到哪」。
这条不修，用户会遇到"我改了电池但方案没变"——比崩溃更糟，因为它安静地错。
