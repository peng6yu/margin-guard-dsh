# EthBridge —— 多协议工业通信桥接板

> **完整技术文档**：  
> 👉 [个人wiki · EthBridge 详细文档](https://wiki.qryy.fun/finished/ethbridge)

> **源码与工程仓库**：  
👉 [硬件工程（Github · EthBridge_Hardware）](https://github.com/BaLuoBiYa/EthBridge_Hardware) \
👉 [下位机固件（Github · EthBridge_Firmware）](https://github.com/BaLuoBiYa/EthBridge_Firmware) \
👉 [上位机驱动（Github · EthBridge_Driver）](https://github.com/BaLuoBiYa/EthBridge_Driver)

> **打样与贴片说明**：本项目 BOM 已针对 SMT 贴片进行优化，尽量选用立创基础库元件，减少换料费。  

> **特别鸣谢**：板载电源部分全部采用 MPS 芯源解决方案，非常感谢 **MPS 大学计划** 对本项目的大力支持。

---

## 一、项目简介与核心规格

![EthBridge 实物概览](https://wiki.qryy.fun/assets/DJ1cRtCvR/31b545891e5d9cdc.webp)

EthBridge 是一块面向机器人与工业控制场景的紧凑型通信桥接与配电板（**90.0 mm × 70.0 mm，4 层板**），单板集成 **双口 EtherCAT 菊花链、百兆以太网、4 路 RS-485、2 路 CAN FD** 以及 **可调大功率受控电源输出**，全接口均配备 ESD / TVS 防护。

| 项目 | 规格说明 | 核心器件 |
| :--- | :--- | :--- |
| **板卡规格** | 90.0 mm × 70.0 mm，圆角 R3.0 mm，4 层板，四角 M3 安装孔 | 4 层叠层（Top / GND / Signal / Bottom） |
| **主控 MCU** | ARM Cortex-M33，LQFP-64，25 MHz 外部晶振 | `STM32H563RGT6`（后续版本计划评估切换 `STM32H7`） |
| **EtherCAT 从站** | 双口菊花链 100BASE-TX，SQI 通信接口，外挂 64Kb EEPROM | `LAN9252I/PT` + `M24C64` + `HR911205C` |
| **标准以太网** | 10/100M RMII 接口，单口带变压器 RJ45 | `LAN8720A-CP-TR` + `HR911105A` |
| **RS-485 总线** | 4 路自动收发方向控制，自带 120 Ω 终端与 TVS 防护 | 4× `MAX13488EESA+T` + `PSM712-LF-T7` |
| **CAN / CAN FD** | 2 路高速 CAN，3.3V VIO 电平匹配，自带 120 Ω 终端与 ESD | 2× `TJA1051T/3/1J` + `PESD1CAN,215` |
| **电源输入与保护** | XT30 宽压输入，10A 保险丝 + 30V 双向 TVS | `XT30PW-M` + `0451010.MRL` + `SMAJ30CA` |
| **对外受控供电** | 可调大功率同步 Buck（约 10.7~21.2V，典型 19V），支持 MCU 使能 | `MP9931GR-Z` + 2× `AON7264E` + `XT30PW-F` |
| **板载系统电源** | +5V 同步降压（2A 自恢复保险丝）+ 3 路独立低噪 3.3V LDO 分域供电 | `MP9943GQ-Z` + 3× `MP20045DQ-33-LF-P` |
| **音频与交互** | I2S 数字音频功放（背面喇叭口）、WS2812B RGB、SWD 调试口 | `MAX98357AETE+T`、`WS2812B-2020`、`CN8` |

---

## 二、电源方案与实测表现

板载电源采用三级分域设计：
1. **大功率可调 Buck（`MP9931GR-Z`）**：通过 `VR1`（5 kΩ 电位器）可将输出 `VPC` 在 **10.7 V ~ 21.2 V**（典型 19 V 给上位机/工控机供电）之间调整，由 MCU `EN_PC` 引脚控制通断。
2. **系统 5V 降压（`MP9943GQ-Z`）**：为总线收发器、功放、RGB 灯及后级 LDO 供电。
3. **三域独立 3.3V LDO（3× `MP20045DQ-33-LF-P`）**：分别为 **MCU 域（`H5_3V3`）**、**EtherCAT 域（`CAT_3V3`）**、**以太网 PHY 域（`ETH_3V3`）** 独立供电并配合磁珠滤波，降低数字与高速模拟链路间的电源串扰。

| 空载输入功耗（24.00V / 0.051A，1.223W） | 满载输入功耗（24.00V / 4.121A，98.86W） | 电子负载输出（19.00V / 4.99A，94.94W） |
| :---: | :---: | :---: |
| ![可调输出空载功耗](https://wiki.qryy.fun/assets/RyDqjrRdg/6e4944b73353751e.webp) | ![可调输出满载功耗](https://wiki.qryy.fun/assets/RyDqjrRdg/7c8988c776c3c7ea.webp) | ![电子负载19V5A测试](https://wiki.qryy.fun/assets/RyDqjrRdg/70b31582ea329fa0.webp) |

> 24 V 直流输入，可调输出设定为 19.00 V / 5 A 恒流负载（实测输出 **94.94 W**）时，整板输入 **98.86 W**（整机空载 **1.223 W**），含板载系统供电在内的整机效率约 **96.0%**，扣除静态功耗后 Buck 级转换效率约 **97.2%**。

| 19V 空载纹波 | 19V 满载纹波 |
| :---: | :---: |
| ![19V空载纹波](https://wiki.qryy.fun/assets/RyDqjrRdg/ea1cb6c162293c11.webp) | ![19V满载纹波](https://wiki.qryy.fun/assets/RyDqjrRdg/fe9e6ae894e1d314.webp) |

> 注：当前环路设计下为优化体积选择了小电感，在19V纹波偏大，可通过调整 `RAMP` 引脚的斜坡档位进行修正，由于下级还有稳压，对纹波要求不大，**暂时未调整**

| 5V 电源纹波 | 3.3V LDO 纹波 |
| :---: | :---: |
| ![5V电源纹波](https://wiki.qryy.fun/assets/RyDqjrRdg/6d699d9924a94e6f.webp) | ![3.3V LDO纹波](https://wiki.qryy.fun/assets/RyDqjrRdg/96e02ee1a795e412.webp) |

| 电源局部热成像（最高 65.66°C） | 满载 40 min 整板热成像（最高 69.47°C） |
| :---: | :---: |
| ![电源局部热成像](https://wiki.qryy.fun/assets/RyDqjrRdg/3fb629c43bf4eff3.webp) | ![满载40min整板热成像](https://wiki.qryy.fun/assets/RyDqjrRdg/a217c8141c098473.webp) |

---

## 三、接口定义一览

| 位号 | 接口类型 | 功能 | 引脚定义（Pin 1 → N） |
| :--- | :--- | :--- | :--- |
| `CN1` | `XT30PW-M` | 宽压电源输入 | `1: GND`, `2: VIN` |
| `U6` | `XT30PW-F` | 受控可调电源输出 (`VPC`) | `1: VPC`, `2: GND` |
| `RJ4` | `HR911205C` | EtherCAT 双口菊花链 | 双口标准 RJ45 (Port A / Port B) |
| `U1` | `HR911105A` | 标准百兆以太网口 | 标准 RJ45 (MDI) |
| `CN2` / `CN4` / `CN6` / `CN7` | `GH1.25-2P` | 4 路 RS-485 (`UART5/4/6/1`) | `1: A`, `2: B`（固定脚接 GND） |
| `CN3` / `CN5` | `GH1.25-2P` | 2 路 CAN FD (`FDCAN1/2`) | `1: CANH`, `2: CANL` |
| `CN8` | `53261-0471` (4P) | SWD 调试口 | `1: SWDIO`, `2: SWCLK`, `3: GND`, `4: +5V` |
| `CN9` | `GH1.25-2P` (背面) | 扬声器输出 | `1: OUT+`, `2: OUT-` |

---

## 四、固件与资料
详细电路解析、反馈计算、引脚分配及后续勘误更新请移步个人 Wiki：[https://wiki.qryy.fun/finished/ethbridge/hardware](https://wiki.qryy.fun/finished/ethbridge/hardware)。

---

## 更新日志
- **2026.12.2** — V1 版本硬件：完成首版打样、基础电源与通信链路验证。

---

## 开源协议

Copyright (C) 2026 BaLuoBiYa

本项目采用 **[GNU General Public License v3.0 (GPL-3.0)](https://github.com/BaLuoBiYa/EthBridge_Hardware/blob/master/LICENSE)** 开源协议：
- 允许自由使用、复制、修改、分发及商业用途；
- 必须保留原始版权声明与协议文本，并注明所做修改；
- 基于本项目修改或衍生的硬件设计与软件代码，必须同样以 **GPL-3.0** 协议开源。
