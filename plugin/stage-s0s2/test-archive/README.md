# 归档测试：等做到那一步再启用

> 2026-12-10 归档。当前只做 S0，所以验证 S1/S2 及以上阶段的测试暂时不跑。
> **不是删掉，是收起**——做到那一步时移回 `test/`，并跑通。

## 为什么归档

`npm test` 只跑 `test/*.test.js`。S0 做完之前，跑一堆 S2 的锁定校验测试
会产生误导：测试全绿会让人以为"整个系统都好了"，而实际上 S1 之后的分支还没走通。

**原则：一个阶段只跑这个阶段的测试。** 与 [开发标准 · 不跳步](../参考/开发标准-不跳步.md)
同一条纪律——一个环节跑通了才进下一个。

## 归档了什么

| 文件 | 测什么 | 属于哪一步 | 什么时候移回 |
| --- | --- | --- | --- |
| `acceptance.test.js` | check 7 验收判据 R0–R8 | **S0 也在用**（意图六项含 acceptance）→ **已移回 test/** | — |
| `domain.test.js` | 19 项锁定检查 + 意图六项 + 哈希 | 主要是 S2；意图六项那 4 条已移进 `s0.test.js` | 做 S2 锁定时 |
| `three-properties.test.js` | R-S1/R-C1/R-T1 + K9 电气安全 | R-S1 属于 S0；R-C1/K9 属于 S2 | 做 S2 锁定时 |
| `store.test.js` | 锁定、版本、事件链、审计 | S2 | 做 S2 锁定时 |
| `lock-state.test.js` | 锁定状态持久化、用户门、解锁重锁 | S2 | 做 S2 锁定时 |
| `orphans.test.js` | 每个字段都说得出谁读它 | S2 | 做 S2 锁定时 |
| `plan-card.test.js` | 右侧方案卡的所有图表推导 | 面板 | 做面板时 |
| `catalog.test.js` | 价格阶梯、快照 id | S3 取数 | 做 S3 时 |

## 现在 `test/` 里剩什么

| 文件 | 测什么 | 为什么留下 |
| --- | --- | --- |
| `s0.test.js` | 决策留痕、提问配额、进展检测、意图六项 | **S0 的核心** |
| `acceptance.test.js` | check 7（含"与意图六项同源"那条回归） | 意图六项里的 `acceptance` 就靠它 |
| `patch.test.js` | 写入闸（路径白名单、类型、范围） | S0 的每次写入都过它 |
| `guard.test.js` | 直写文件 / bash 绕行 / 自锁拦截 | S0 的写入路径靠它守 |
| `guidance.test.js` | 运行时规范注入只在 MarginGuard 工作区生效 | S0 的提问纪律写在 guidance 里 |
| `fixtures.js` | 共用夹具 | `acceptance.test.js` 依赖 |

**共 61 项，全绿。**

## 怎么移回

```bash
# 做 S2 时，把锁定期测试移回来
mv plugin/stage-s0s2/test-archive/domain.test.js plugin/stage-s0s2/test/
mv plugin/stage-s0s2/test-archive/three-properties.test.js plugin/stage-s0s2/test/
# ... 其余按上表
```

移回后要确认 `fixtures.js` 还够用；`domain.test.js` 原来依赖它。

## 归档不等于不管

- 这些测试描述的是**已经写好的行为**（19 项检查、锁定、版本、审计都在代码里）
- 归档后如果改了相关代码，**先移回来跑一遍**再改，否则会静默改坏
- 归档期间它们不会保护代码——这是"只做 S0"阶段已知的代价，写在这里不是遗忘
