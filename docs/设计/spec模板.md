# Spec 模板（2026-12-29，W6）

`data/templates/` 下四份 JSON 是**字段形状骨架**：只含默认规则与结构，所有板相关字段（spec 版本、目标、位号、网表、板框、器件）都是空数组或 null。模板不是设计结果，也不替代 MarginGuard（MG）的 S0–S3 流程，只是让新板从正确形状起步。

| 模板 | 适用板 | 额外声明字段 | 相关闸门 |
| --- | --- | --- | --- |
| `pi-dc.json` | 电源树 / 配电板（DC 电源分配、多轨级联） | `pcb.power_integrity` 骨架 | G2.E、G5.ir_drop / G5.via_current / G5.ipc |
| `hs-interface.json` | 中高速接口板（USB HS / RMII / CAN-FD） | `pcb.stackup` 6 层骨架、`pcb.high_speed` | G1.protocol、G5.impedance、G5.length_match |
| `precision-analog.json` | 精密模拟前端（INA / 运放 / ADC / 基准） | 顶层 `analog_chains` | G3.analog |
| `power-electronics.json` | 功率电子 DC（48V 输入、多级 buck、2oz 外层） | `pcb.stackup` 2oz/1oz 骨架、`pcb.power_integrity`、`spacing_class3` 占位 | G2.D、G2.F、G5.ipc、G5.spacing、G5.ir_drop、G5.via_current |

## 公共骨架

- 顶层：`schema_version`(1)、`spec`(null，锁定后写 vN)、`goal`、`origin`、`constraints`、`acceptance`、`power_tree`、`blocks`、`interfaces`、`parts`、`nets`、`sheets`、`pcb`。
- `constraints.board.value`：`{width_mm, height_mm, layers, stackup}`，模板为 null，设计时填目标板型。
- `constraints.environment.value`：`{temp_min, temp_max}`（°C；G3.analog 的 ΔT 取距 25°C 最远值，G2.F 用 thermal 环境温度）。
- `constraints.thermal.value`：`{ambient_c, max_temp_rise_c, copper_weight_oz}`（默认 25 / 10 / 1）。
- `acceptance`：G2 降额默认值（derating 0.8、cap_voltage_derating 0.5、current_derating 0.6、input_protection_derating 0.75、capacitor_ripple_derating 0.8）、G3 输出容差、G6 allow_discontinued。
- `pcb`：`board`（width/height/unit/layers）、`rules`（min_spacing_mil 6 / min_track_mil 6 / time_budget_ms / cell_mil 2.5）、`fab_vendor`（默认 jlc）、`stackup`、`placements`。`pcb.stackup.layers[].copper_oz` 缺省/未声明时 G6 铜厚检查与 G5 阻抗/压降按不适用或回退默认，不会凭空通过。

## 各模板要点

### pi-dc
- `power_tree.rails` 每轨：`{kind, vin?, vout, vmin, vmax, current_max_a, regulator?, order, source}`；输入轨要有保险丝（F1 等）与 `current_max_a`，稳压轨要有 `iout_max` 与器件额定输出（G2.E）。
- `pcb.power_integrity = {enabled:false, nets:[]}`；声明时每网 `{net, source_desig, max_drop_mv}`，并在器件库/叠层里给铜厚与过孔镀铜（G5.ir_drop / via_current）。
- 模板不含 `topology/inductor/bus_capacitors`（那是 power-electronics 的 G2.F 字段）。

### hs-interface
- `pcb.stackup.layers` 6 层骨架：L1 signal / L2 plane GND / L3 signal / L4 plane（net 待填）/ L5 plane GND / L6 signal；`dielectrics[].thickness_mil` 与 `er` 是 null，必须按板厂与叠层填写后阻抗公式才是数值（缺失 → G5.impedance undetermined）。
- `pcb.high_speed`：`{pairs:[{id,p,n,target_ohm,tol_pct,gap_mil,max_skew_mil,max_uncoupled_mil}], groups:[{id,nets,max_skew_mil}], nets:[{net,target_ohm,tol_pct}]}`；`gap_mil` 必填。
- `interfaces[]` 加 `{name, protocol:"usb2-hs"|"ethernet-100base-tx"|"can-fd", signals:{协议信号名:网名}, mode?:"rmii"}`；协议要求见 `data/standards/interface-protocols.json`。
- 受控阻抗/等长由 router 自动做（G5.impedance/length_match 自算 routes 与 stackup）。

### precision-analog
- `analog_chains` 每条链：`{id, full_scale_input_uv, signal_bandwidth_hz, source:{desig,pin,impedance_ohm,common_mode_v}, amplifiers:[{desig,topology:"instrumentation"|"non_inverting"|"inverting",gain,rg,rf?,gain_constant_ohm?}], adc:{desig,channel,vref_rail}, targets:{max_total_error_uv,max_noise_uv_rms}, supply_ripple_mv?}`。
- 器件参数取 `spec.parts[].params` 优先、库 `data/parts/<lcsc>.json` 兜底；库缺的（如 INA 的 GBW、ADC 的 offset/noise）必须在 spec 中带 source 覆盖，否则对应分项 undetermined。
- DC / noise / bandwidth 三项各自只要求自己用到的参数；`G3.analog` 未声明链时单条 pass N/A。

### power-electronics
- `pcb.stackup.layers` 外层 2oz / 内层 1oz / 6 层骨架（G6.fab.copper_oz 对板厂 copper_options 核对，G5.ipc 按层铜厚算载流）。
- 开关轨（`topology:"buck"`）要声明 `inductor`（位号，器件参数 `inductance_uh` 或 spec 覆盖）、`ripple_max_mv`、`capacitor_life_hours`、`bus_capacitors:{input:[位号],output:[位号]}`；电容需 `capacitance`、`esr`、`ripple_current_rating`、`life_hours`、`max_temp_c`，否则 G2.F 对应项 undetermined。
- 高压输入轨（如 48V）若要求更严间距，在 `power_tree.rails.<rail>` 标 `spacing_class3:true`（G5.spacing 加严一档）；`pcb.power_integrity` 声明大电流网（如 48V/12V/5V）。
- G2.D 结温按稳压器效率/θJA/环境温度算，需器件参数。

## 校验

`node scripts/check-templates.mjs` 断言四份模板可解析、必需键存在、板相关数组为空/null、且不含真实板数据（LCSC 位号、真实网表/位号）；并核对文档 `docs/设计/spec模板.md` 存在、S1 guidance 提到模板目录。
