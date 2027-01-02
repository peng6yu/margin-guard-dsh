# 扩展验收计分卡（三块新板）

> 自动生成：`node scripts/ext-scorecard.mjs`（内部调用 `scripts/check-ext.mjs --json`）。**勿手改**；改了判据或重跑后请重新生成。
>
> 判据文件：`docs/验收/ext-criteria.json`；核对脚本：`scripts/check-ext.mjs`；工具链与三块新板证据见 `docs/evidence/2026-12-30-ext-*.md`。
>
> 生成时间：2027-01-02T10:53:24.344Z；核对项合计 223，未通过 0。

## 1. 总览

| 板 | 名称 | 核对项 | PASS | FAIL | 结论 |
| --- | --- | --- | --- | --- | --- |
| ext_hs_if_6l | 中高速接口板（USB 2.0 HS + 100BASE-TX RMII + CAN-FD） | 71 | 71 | 0 | ✅ 达成 |
| ext_afe_4l | 精密模拟前端板（2 通道 INA333 + 精密运放 + 16 位 ΔΣ ADC + 外部 2.5V 基准） | 73 | 73 | 0 | ✅ 达成 |
| ext_pwrdc_6l | 48V 大电流直流电源板（外层 2oz、母线电容纹波/寿命、PI 核算） | 79 | 79 | 0 | ✅ 达成 |

（判据文件里 `achieved` 目标 3 块；本次核对达成 3 块。）

## 2. 判据定义（D1–D6）

| 编号 | 名称 | 规则 |
| --- | --- | --- |
| D1 | 层数/叠层/尺寸 | 按 boards[].D1；stackup 必须是结构化 spec.pcb.stackup（layers 含 ordinal/kind/net/copper_oz；相邻层对均有 dielectric 的 thickness_mil 与 er）；信号层必须相邻参考面（外层相邻 plane，内层上下皆 plane） |
| D2 | 规模 | 按 boards[].D2 的下限：位号数、原理图页数、库外件数（不在 data/parts 与 data/libgeo 的器件，且带手册/参数）、网数、布线边数（edges）、板宽高 |
| D3 | 能力（协议/模拟链/功率轨） | 按 boards[].D3；全部由 spec 声明并由 S6 闸门核算，不接受手写报告 |
| D4 | 新闸门逐项 pass | 按 boards[].D4 列出的闸门 item 前缀，在 s6-report.gates[*].items 中全部 verdict=pass（该项能力必须出现为 pass，不接受 N/A）；同时 s6 ok=true（G1–G6 全部通过）。D4 只列该板必须真计算的新闸门（其余新闸门在该板为 N/A pass 亦可） |
| D5 | 缺陷注入 | 按 boards[].D5 的注入清单，eval-ext.mjs 每条至少 1 例：对锁定 spec / routes 副本打补丁，runGates 后预期该闸门 fail；结果写 eval/results/ext-injection-<board>.json，check-ext 复核 passed=total |
| D6 | 无回归与制版 | common.s7 + common.gerber 三件齐（Gerber G36 非零：外层铺铜与内层平面/铺铜均进入 Gerber）；全部 s4/s5/s6/s7 报告与锁定版本一致 |

公共判据（common）：S4 A1–A13 13/13；S5 100% 布通、DRC 0、飞线 0、外层 GND 铺铜填充非空；S6 G1–G6 全 pass 且 D4 所列新闸门 item 全部 pass（不允许 N/A）；S7 selfprove.ok 且 regressed 仅允许 BOM 成本项（G4 pass）；Gerber 三件齐且外层铺铜与内层平面 G36 非零。

## 3. 逐板核对明细

### ext_hs_if_6l — 中高速接口板（USB 2.0 HS + 100BASE-TX RMII + CAN-FD）

- 工作区：`tests/cases/ext_hs_if_6l`；状态：✅ 达成（71/71）

| 分组 | 结果 | 说明 |
| --- | --- | --- |
| 版本与事件 | ✅ | 工作区存在 tests/cases/ext_hs_if_6l |
| 版本与事件 | ✅ | 存在锁定 spec 版本 |
| 版本与事件 | ✅ | 最新版本 v4 hash 与 manifest 一致（sha256:82e3677c611e91ff…） |
| 版本与事件 | ✅ | v4 有 spec_locked 事件 |
| 版本与事件 | ✅ | 事件 project_built 存在 |
| 版本与事件 | ✅ | 事件 project_checked 存在 |
| 版本与事件 | ✅ | 事件 board_routed 存在 |
| 版本与事件 | ✅ | 事件 fabrication_exported 存在 |
| 版本与事件 | ✅ | s4-report 存在且版本 = v4 |
| 版本与事件 | ✅ | s5-report 存在且版本 = v4 |
| 版本与事件 | ✅ | s6-report 存在且版本 = v4 |
| 版本与事件 | ✅ | S7 regressed 仅允许 cost 项（regressed=0，非 cost=） |
| S4 布局校验（A1–A13） | ✅ | S4 A1–A13 全 pass（pass=13，缺=无，非pass=） |
| S4 布局校验（A1–A13） | ✅ | A11 分区框 pass |
| S4 布局校验（A1–A13） | ✅ | A13 器件庭院 pass |
| S5 布线与铺铜 | ✅ | S5 ok=true |
| S5 布线与铺铜 | ✅ | S5 100% 布通（edges=126，routed=126，unrouted=0） |
| S5 布线与铺铜 | ✅ | S5 DRC 0 违例（state=passed，failedItems=0） |
| S5 布线与铺铜 | ✅ | S5 飞线 0（ratlines=0） |
| S5 布线与铺铜 | ✅ | S5 外层 GND 铺铜 applied（L1=254，L2=81，failures=0） |
| S5 布线与铺铜 | ✅ | epcb2 外层 POUR/POURED 非空（POUR=2，filled=18） |
| S6 六道闸门 | ✅ | S6 ok=true |
| S6 六道闸门 | ✅ | S6 闸门 G1 = pass |
| S6 六道闸门 | ✅ | S6 闸门 G2 = pass |
| S6 六道闸门 | ✅ | S6 闸门 G3 = pass |
| S6 六道闸门 | ✅ | S6 闸门 G4 = pass |
| S6 六道闸门 | ✅ | S6 闸门 G5 = pass |
| S6 六道闸门 | ✅ | S6 闸门 G6 = pass |
| S6 六道闸门 | ✅ | G4 成本闸门 pass（S7 回退允许条件） |
| S7 自证 | ✅ | selfprove 存在 |
| S7 自证 | ✅ | S7 selfprove.ok=true（verdict=improved） |
| Gerber 制版 | ✅ | Gerber gerber.zip 存在 |
| Gerber 制版 | ✅ | Gerber pick-and-place.csv 存在 |
| Gerber 制版 | ✅ | Gerber bom.csv 存在 |
| Gerber 制版 | ✅ | Gerber 外层 G36 非零（Gerber_TopLayer.GTL:27, Gerber_BottomLayer.GBL:10） |
| Gerber 制版 | ✅ | Gerber 内层平面层 G36 非零（G1:313, G3:286, G4:313；全部内层 Gerber_InnerLayer1.G1:313, Gerber_InnerLayer2.G2:0, Gerber_InnerLayer3.G3:286, Gerber_InnerLayer4.G4:313） |
| D1 叠层与板框 | ✅ | D1 叠层 6 层 = 6 层 |
| D1 叠层与板框 | ✅ | D1 叠层逐层 ordinal/kind/net/copper_oz 与判据一致 |
| D1 叠层与板框 | ✅ | D1 相邻层对都有 dielectric（thickness_mil>0、er>1） |
| D1 叠层与板框 | ✅ | D1 信号层都有相邻参考面 |
| D1 叠层与板框 | ✅ | D1 板框 120×80mm 在判据 [100×70..120×80] 内 |
| D1 叠层与板框 | ✅ | D1 板层数 = 6 |
| D2 规模 | ✅ | D2 位号 84 ≥ 80 |
| D2 规模 | ✅ | D2 原理图页 4 ≥ 3 |
| D2 规模 | ✅ | D2 库外件 13 ≥ 8 |
| D2 规模 | ✅ | D2 网数 78 ≥ 60 |
| D2 规模 | ✅ | D2 布线边 126 ≥ 120 |
| D3 能力声明 | ✅ | D3 接口协议 usb2-hs 已声明 |
| D3 能力声明 | ✅ | D3 接口协议 ethernet-100base-tx 已声明 |
| D3 能力声明 | ✅ | D3 接口 ethernet-100base-tx mode=rmii |
| D3 能力声明 | ✅ | D3 接口协议 can-fd 已声明 |
| D3 能力声明 | ✅ | D3 差分对 4 ≥ 3 |
| D3 能力声明 | ✅ | D3 差分对约束不宽于判据（tol≤10%，skew≤50mil，uncoupled≤350mil） |
| D3 能力声明 | ✅ | D3 等长组 1 ≥ 1 |
| D3 能力声明 | ✅ | D3 至少一个等长组含 ≥7 网 |
| D3 能力声明 | ✅ | D3 等长组 max_skew 不宽于判据 |
| D4 新闸门逐项 pass | ✅ | D4 G1.protocol 项全 pass（匹配 3 项） |
| D4 新闸门逐项 pass | ✅ | D4 G5.impedance 项全 pass（匹配 1 项） |
| D4 新闸门逐项 pass | ✅ | D4 G5.length_match 项全 pass（匹配 1 项） |
| D4 新闸门逐项 pass | ✅ | D4 G5.pour 项全 pass（匹配 1 项） |
| D4 新闸门逐项 pass | ✅ | D4 G5.quality 项全 pass（匹配 1 项） |
| D4 新闸门逐项 pass | ✅ | D4 G5.drc 项全 pass（匹配 1 项） |
| D4 新闸门逐项 pass | ✅ | D4 G2.E 项全 pass（匹配 5 项） |
| D5 缺陷注入 | ✅ | D5 注入报告存在 eval/results/ext-injection-ext_hs_if_6l.json |
| D5 缺陷注入 | ✅ | D5 注入报告对应当前锁定版本 v4 与 hash |
| D5 缺陷注入 | ✅ | D5 注入基线 gates_ok=true |
| D5 缺陷注入 | ✅ | D5 注入报告 ok=true |
| D5 缺陷注入 | ✅ | D5 用例 prot_missing_signal（G1.protocol）命中预期 fail：G1.protocol.usb2-hs |
| D5 缺陷注入 | ✅ | D5 用例 impedance_width（G5.impedance）命中预期 fail：G5.impedance |
| D5 缺陷注入 | ✅ | D5 用例 length_skew（G5.length_match）命中预期 fail：G5.length_match |
| D5 缺陷注入 | ✅ | D5 用例 uncoupled（G5.length_match）命中预期 fail：G5.length_match |

### ext_afe_4l — 精密模拟前端板（2 通道 INA333 + 精密运放 + 16 位 ΔΣ ADC + 外部 2.5V 基准）

- 工作区：`tests/cases/ext_afe_4l`；状态：✅ 达成（73/73）

| 分组 | 结果 | 说明 |
| --- | --- | --- |
| 版本与事件 | ✅ | 工作区存在 tests/cases/ext_afe_4l |
| 版本与事件 | ✅ | 存在锁定 spec 版本 |
| 版本与事件 | ✅ | 最新版本 v1 hash 与 manifest 一致（sha256:c6250bf3d2d77cb2…） |
| 版本与事件 | ✅ | v1 有 spec_locked 事件 |
| 版本与事件 | ✅ | 事件 project_built 存在 |
| 版本与事件 | ✅ | 事件 project_checked 存在 |
| 版本与事件 | ✅ | 事件 board_routed 存在 |
| 版本与事件 | ✅ | 事件 fabrication_exported 存在 |
| 版本与事件 | ✅ | s4-report 存在且版本 = v1 |
| 版本与事件 | ✅ | s5-report 存在且版本 = v1 |
| 版本与事件 | ✅ | s6-report 存在且版本 = v1 |
| 版本与事件 | ✅ | S7 regressed 仅允许 cost 项（regressed=0，非 cost=） |
| S4 布局校验（A1–A13） | ✅ | S4 A1–A13 全 pass（pass=13，缺=无，非pass=） |
| S4 布局校验（A1–A13） | ✅ | A11 分区框 pass |
| S4 布局校验（A1–A13） | ✅ | A13 器件庭院 pass |
| S5 布线与铺铜 | ✅ | S5 ok=true |
| S5 布线与铺铜 | ✅ | S5 100% 布通（edges=55，routed=55，unrouted=0） |
| S5 布线与铺铜 | ✅ | S5 DRC 0 违例（state=passed，failedItems=0） |
| S5 布线与铺铜 | ✅ | S5 飞线 0（ratlines=0） |
| S5 布线与铺铜 | ✅ | S5 外层 GND 铺铜 applied（L1=91，L2=23，failures=0） |
| S5 布线与铺铜 | ✅ | epcb2 外层 POUR/POURED 非空（POUR=2，filled=2） |
| S6 六道闸门 | ✅ | S6 ok=true |
| S6 六道闸门 | ✅ | S6 闸门 G1 = pass |
| S6 六道闸门 | ✅ | S6 闸门 G2 = pass |
| S6 六道闸门 | ✅ | S6 闸门 G3 = pass |
| S6 六道闸门 | ✅ | S6 闸门 G4 = pass |
| S6 六道闸门 | ✅ | S6 闸门 G5 = pass |
| S6 六道闸门 | ✅ | S6 闸门 G6 = pass |
| S6 六道闸门 | ✅ | G4 成本闸门 pass（S7 回退允许条件） |
| S7 自证 | ✅ | selfprove 存在 |
| S7 自证 | ✅ | S7 selfprove.ok=true（verdict=unchanged） |
| Gerber 制版 | ✅ | Gerber gerber.zip 存在 |
| Gerber 制版 | ✅ | Gerber pick-and-place.csv 存在 |
| Gerber 制版 | ✅ | Gerber bom.csv 存在 |
| Gerber 制版 | ✅ | Gerber 外层 G36 非零（Gerber_TopLayer.GTL:11, Gerber_BottomLayer.GBL:2） |
| Gerber 制版 | ✅ | Gerber 内层平面层 G36 非零（G1:109, G2:107；全部内层 Gerber_InnerLayer1.G1:109, Gerber_InnerLayer2.G2:107） |
| D1 叠层与板框 | ✅ | D1 叠层 4 层 = 4 层 |
| D1 叠层与板框 | ✅ | D1 叠层逐层 ordinal/kind/net/copper_oz 与判据一致 |
| D1 叠层与板框 | ✅ | D1 相邻层对都有 dielectric（thickness_mil>0、er>1） |
| D1 叠层与板框 | ✅ | D1 信号层都有相邻参考面 |
| D1 叠层与板框 | ✅ | D1 板框 60×40mm 在判据 [60×40] 内 |
| D1 叠层与板框 | ✅ | D1 板层数 = 4 |
| D2 规模 | ✅ | D2 位号 46 ≥ 40 |
| D2 规模 | ✅ | D2 原理图页 3 ≥ 2 |
| D2 规模 | ✅ | D2 库外件 7 ≥ 3 |
| D2 规模 | ✅ | D2 网数 31 ≥ 30 |
| D2 规模 | ✅ | D2 布线边 55 ≥ 40 |
| D3 能力声明 | ✅ | D3 模拟链 2 ≥ 2 |
| D3 能力声明 | ✅ | D3 模拟链含 instrumentation 级 |
| D3 能力声明 | ✅ | D3 链 CH0 有 ADC |
| D3 能力声明 | ✅ | D3 链 CH0 有 vref_rail |
| D3 能力声明 | ✅ | D3 链 CH0 目标 DC 500µV ≤ 500µV |
| D3 能力声明 | ✅ | D3 链 CH0 目标噪声 30µVrms ≤ 30µVrms |
| D3 能力声明 | ✅ | D3 链 CH0 实测 DC 334.7µV ≤ 500µV 且 pass |
| D3 能力声明 | ✅ | D3 链 CH0 实测噪声 2.015µVrms ≤ 30µVrms 且 pass |
| D3 能力声明 | ✅ | D3 链 CH1 有 ADC |
| D3 能力声明 | ✅ | D3 链 CH1 有 vref_rail |
| D3 能力声明 | ✅ | D3 链 CH1 目标 DC 500µV ≤ 500µV |
| D3 能力声明 | ✅ | D3 链 CH1 目标噪声 30µVrms ≤ 30µVrms |
| D3 能力声明 | ✅ | D3 链 CH1 实测 DC 334.7µV ≤ 500µV 且 pass |
| D3 能力声明 | ✅ | D3 链 CH1 实测噪声 2.015µVrms ≤ 30µVrms 且 pass |
| D4 新闸门逐项 pass | ✅ | D4 G3.analog 项全 pass（匹配 6 项） |
| D4 新闸门逐项 pass | ✅ | D4 G2.E 项全 pass（匹配 5 项） |
| D4 新闸门逐项 pass | ✅ | D4 G5.pour 项全 pass（匹配 1 项） |
| D4 新闸门逐项 pass | ✅ | D4 G5.quality 项全 pass（匹配 1 项） |
| D4 新闸门逐项 pass | ✅ | D4 G5.drc 项全 pass（匹配 1 项） |
| D5 缺陷注入 | ✅ | D5 注入报告存在 eval/results/ext-injection-ext_afe_4l.json |
| D5 缺陷注入 | ✅ | D5 注入报告对应当前锁定版本 v1 与 hash |
| D5 缺陷注入 | ✅ | D5 注入基线 gates_ok=true |
| D5 缺陷注入 | ✅ | D5 注入报告 ok=true |
| D5 缺陷注入 | ✅ | D5 用例 analog_dc_vos（G3.analog）命中预期 fail：G3.analog.CH0.dc |
| D5 缺陷注入 | ✅ | D5 用例 analog_noise（G3.analog）命中预期 fail：G3.analog.CH0.noise |
| D5 缺陷注入 | ✅ | D5 用例 analog_bandwidth（G3.analog）命中预期 fail：G3.analog.CH0.bandwidth |

### ext_pwrdc_6l — 48V 大电流直流电源板（外层 2oz、母线电容纹波/寿命、PI 核算）

- 工作区：`tests/cases/ext_pwrdc_6l`；状态：✅ 达成（79/79）

| 分组 | 结果 | 说明 |
| --- | --- | --- |
| 版本与事件 | ✅ | 工作区存在 tests/cases/ext_pwrdc_6l |
| 版本与事件 | ✅ | 存在锁定 spec 版本 |
| 版本与事件 | ✅ | 最新版本 v3 hash 与 manifest 一致（sha256:352ef4a1d373d855…） |
| 版本与事件 | ✅ | v3 有 spec_locked 事件 |
| 版本与事件 | ✅ | 事件 project_built 存在 |
| 版本与事件 | ✅ | 事件 project_checked 存在 |
| 版本与事件 | ✅ | 事件 board_routed 存在 |
| 版本与事件 | ✅ | 事件 fabrication_exported 存在 |
| 版本与事件 | ✅ | s4-report 存在且版本 = v3 |
| 版本与事件 | ✅ | s5-report 存在且版本 = v3 |
| 版本与事件 | ✅ | s6-report 存在且版本 = v3 |
| 版本与事件 | ✅ | S7 regressed 仅允许 cost 项（regressed=0，非 cost=） |
| S4 布局校验（A1–A13） | ✅ | S4 A1–A13 全 pass（pass=13，缺=无，非pass=） |
| S4 布局校验（A1–A13） | ✅ | A11 分区框 pass |
| S4 布局校验（A1–A13） | ✅ | A13 器件庭院 pass |
| S5 布线与铺铜 | ✅ | S5 ok=true |
| S5 布线与铺铜 | ✅ | S5 100% 布通（edges=92，routed=92，unrouted=0） |
| S5 布线与铺铜 | ✅ | S5 DRC 0 违例（state=passed，failedItems=0） |
| S5 布线与铺铜 | ✅ | S5 飞线 0（ratlines=0） |
| S5 布线与铺铜 | ✅ | S5 外层 GND 铺铜 applied（L1=180，L2=16，failures=0） |
| S5 布线与铺铜 | ✅ | epcb2 外层 POUR/POURED 非空（POUR=2，filled=10） |
| S6 六道闸门 | ✅ | S6 ok=true |
| S6 六道闸门 | ✅ | S6 闸门 G1 = pass |
| S6 六道闸门 | ✅ | S6 闸门 G2 = pass |
| S6 六道闸门 | ✅ | S6 闸门 G3 = pass |
| S6 六道闸门 | ✅ | S6 闸门 G4 = pass |
| S6 六道闸门 | ✅ | S6 闸门 G5 = pass |
| S6 六道闸门 | ✅ | S6 闸门 G6 = pass |
| S6 六道闸门 | ✅ | G4 成本闸门 pass（S7 回退允许条件） |
| S7 自证 | ✅ | selfprove 存在 |
| S7 自证 | ✅ | S7 selfprove.ok=true（verdict=improved） |
| Gerber 制版 | ✅ | Gerber gerber.zip 存在 |
| Gerber 制版 | ✅ | Gerber pick-and-place.csv 存在 |
| Gerber 制版 | ✅ | Gerber bom.csv 存在 |
| Gerber 制版 | ✅ | Gerber 外层 G36 非零（Gerber_TopLayer.GTL:8, Gerber_BottomLayer.GBL:1） |
| Gerber 制版 | ✅ | Gerber 内层平面层 G36 非零（G1:136, G3:158, G4:136；全部内层 Gerber_InnerLayer1.G1:136, Gerber_InnerLayer2.G2:0, Gerber_InnerLayer3.G3:158, Gerber_InnerLayer4.G4:136） |
| D1 叠层与板框 | ✅ | D1 叠层 6 层 = 6 层 |
| D1 叠层与板框 | ✅ | D1 叠层逐层 ordinal/kind/net/copper_oz 与判据一致 |
| D1 叠层与板框 | ✅ | D1 相邻层对都有 dielectric（thickness_mil>0、er>1） |
| D1 叠层与板框 | ✅ | D1 信号层都有相邻参考面 |
| D1 叠层与板框 | ✅ | D1 板框 120×90mm 在判据 [100×70] 内 |
| D1 叠层与板框 | ✅ | D1 板层数 = 6 |
| D2 规模 | ✅ | D2 位号 78 ≥ 60 |
| D2 规模 | ✅ | D2 原理图页 4 ≥ 3 |
| D2 规模 | ✅ | D2 库外件 27 ≥ 8 |
| D2 规模 | ✅ | D2 网数 41 ≥ 40 |
| D2 规模 | ✅ | D2 布线边 92 ≥ 80 |
| D3 能力声明 | ✅ | D3 开关轨 2 ≥ 2 |
| D3 能力声明 | ✅ | D3 电源轨 4 ≥ 4 |
| D3 能力声明 | ✅ | D3 最大轨电流 5A ≥ 5A |
| D3 能力声明 | ✅ | D3 轨 12V ≥ 5A 已声明 |
| D3 能力声明 | ✅ | D3 轨 5V ≥ 3A 已声明 |
| D3 能力声明 | ✅ | D3 轨 3.3V ≥ 0.3A 已声明 |
| D3 能力声明 | ✅ | D3 开关轨声明完整（topology/inductor/ripple_max_mv/life≥20000/bus_capacitors） |
| D3 能力声明 | ✅ | D3 开关轨声明完整（topology/inductor/ripple_max_mv/life≥20000/bus_capacitors） |
| D3 能力声明 | ✅ | D3 power_integrity 网数 3 ≥ 3 |
| D3 能力声明 | ✅ | D3 至少一轨声明 spacing_class3 |
| D3 能力声明 | ✅ | D3 铜厚 外层 2oz / 内层 1oz |
| D4 新闸门逐项 pass | ✅ | D4 G2.E 项全 pass（匹配 7 项） |
| D4 新闸门逐项 pass | ✅ | D4 G2.F 项全 pass（匹配 8 项） |
| D4 新闸门逐项 pass | ✅ | D4 G5.ir_drop 项全 pass（匹配 3 项） |
| D4 新闸门逐项 pass | ✅ | D4 G5.via_current 项全 pass（匹配 3 项） |
| D4 新闸门逐项 pass | ✅ | D4 G5.ipc 项全 pass（匹配 7 项） |
| D4 新闸门逐项 pass | ✅ | D4 G5.spacing 项全 pass（匹配 1 项） |
| D4 新闸门逐项 pass | ✅ | D4 G2.D 项全 pass（匹配 3 项） |
| D4 新闸门逐项 pass | ✅ | D4 G5.pour 项全 pass（匹配 1 项） |
| D4 新闸门逐项 pass | ✅ | D4 G5.quality 项全 pass（匹配 1 项） |
| D4 新闸门逐项 pass | ✅ | D4 G5.drc 项全 pass（匹配 1 项） |
| D5 缺陷注入 | ✅ | D5 注入报告存在 eval/results/ext-injection-ext_pwrdc_6l.json |
| D5 缺陷注入 | ✅ | D5 注入报告对应当前锁定版本 v3 与 hash |
| D5 缺陷注入 | ✅ | D5 注入基线 gates_ok=true |
| D5 缺陷注入 | ✅ | D5 注入报告 ok=true |
| D5 缺陷注入 | ✅ | D5 用例 cap_ripple_current（G2.F）命中预期 fail：G2.F.12V.ripple_in |
| D5 缺陷注入 | ✅ | D5 用例 cap_ripple_voltage（G2.F）命中预期 fail：G2.F.12V.ripple_v |
| D5 缺陷注入 | ✅ | D5 用例 cap_life（G2.F）命中预期 fail：G2.F.12V.life |
| D5 缺陷注入 | ✅ | D5 用例 ir_drop（G5.ir_drop）命中预期 fail：G5.ir_drop.48V_IN |
| D5 缺陷注入 | ✅ | D5 用例 via_current（G5.via_current）命中预期 fail：G5.via_current.48V_IN |
| D5 缺陷注入 | ✅ | D5 用例 copper_2oz（G5.ipc）命中预期 fail：G5.ipc.48V_IN |
| D5 缺陷注入 | ✅ | D5 用例 spacing_48v（G5.spacing）命中预期 fail：G5.spacing |

## 4. 复现

```bash
node scripts/check-ext.mjs            # 全量核对（三块新板）
node scripts/check-ext.mjs --board ext_afe_4l
node scripts/eval-ext.mjs --board ext_afe_4l   # 重跑 D5 注入（需先有该板 s4/s5/s6 报告与锁定版本）
node scripts/ext-scorecard.mjs         # 重新生成本文件
```
