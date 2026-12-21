# case2_decoupling_derating — B 类去耦电容/DC-Bias/额定电压降额单缺陷用例

对合成基线板 ldo_mcu 逐一条列 B 类缺陷（去耦容值不足 / 高 DC-Bias 劣化介质 / 额定电压降额不足），期望 G2 规则 B 在对应引脚或电容上 fail 且 clean 板 G2 pass。

## 运行

```bash
node tests/case2_decoupling_derating/test.mjs
# gates 缺失时先由 gates-eng 交付 scripts/gates.mjs；本脚本调用：node scripts/gates.mjs <tmp板> --json --no-write
# 临时目录可用 MG_EVAL_TMP 覆盖（默认 os.tmpdir()/mg-cases）
```

## 期望结果

- clean 板（eval/fixtures/ldo_mcu）：G2 = pass，G2 fail 项 = 0（若 fail 则是误报）。
- 6 个单缺陷变体（B1 / B2 / B3 / B4 / B5 / B6）：每个都 G2 = fail，且规则 B 的失败项命中预期 target。
- 每行输出格式：`id|target|G2|ruleFail item ids|target命中|OK/FAIL`。
- 退出码：`0` 全部符合预期；`1` 有用例不符合（打印 PROBLEM 行）；`2` 环境/输入错误（gates CLI 缺失、clean 读不到、gates 致命 exit 2）。

## 出处

- 注入定义：`eval/inject.mjs`（INJECTIONS 中 rule=B 且 board=ldo_mcu）。
- 夹具生成：`eval/fixtures/build-fixtures.mjs`；缺陷只改真实数据（器件选型 / 网表 / 轨顺序）。
- G2 规则实现：`plugin/stage-s6/lib/gates/g2.js`（gates-eng）；判据见 `docs/设计/S6六道闸门实现口径.md`。
- 结果存档：`eval/results/w4-results.json` / `.md`。
