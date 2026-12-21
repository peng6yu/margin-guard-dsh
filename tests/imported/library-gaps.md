# 器件库缺口清单（交 case-eng / data/parts 所有者）

由 tests/imported/<name>/extract/evidence.json 与原始网表生成：4 块基底板里带 LCSC 编号、但不在 data/parts/（26 条记录）的器件。数据手册链接取自网表元件属性 Datasheet（EasyEDA 属性字段，未验证内容）。缺 DC-bias 曲线的电容另见各板 review.json 的 B 类 undetermined 明细。

## openemg（未命中位号 122，缺数据 LCSC 代码 56；库命中 5）

| LCSC | 位号 | 型号 / 描述 | 数据手册 |
|---|---|---|---|
| C85858 | C1, C6, C7, C9, C47, C48, C49, C77, C78, C82, C84, C90, C94, C97, C99, C100, C103 | GCM155R71H104KE02D — 100nF ±10% 50V | https://item.szlcsc.com/datasheet/GCM155R71H104KE02D/87034.html |
| C5137468 | C2, C3 | FCC0402B104K160AT — 100nF ±10% 16V | https://item.szlcsc.com/datasheet/FCC0402B104K160AT/5746970.html |
| C282242 | C4, C10 | CC0402CRNPO9BN9R0 — 9pF 50V | https://atta.szlcsc.com/upload/public/pdf/source/20181008/C309499_21CC21451B82C39E3D92150FD6B30293.pdf |
| C7472948 | C5, C8, C75, C93, C95, C96 | HGC0402R5105K500NTEJ — 1uF ±10% 50V | https://item.szlcsc.com/datasheet/HGC0402R5105K500NTEJ/8532795.html |
| C6119795 | C44, C76, C80, C81, C83, C89, C91, C98 | CGA0402X5R475M250GT — 4.7uF ±20% 25V | https://item.szlcsc.com/datasheet/CGA0402X5R475M250GT/7062501.html |
| C272875 | C45 | CC0402KRX7R9BB473 — 47nF ±10% 50V | https://item.szlcsc.com/datasheet/CC0402KRX7R9BB473/261267.html |
| C76898 | C46, C105 | GJM1555C1H1R0BB01D — ±0.1pF 1pF 50V | https://item.szlcsc.com/datasheet/GJM1555C1H1R0BB01D/78025.html |
| C106200 | C79 | CC0402JRNPO9BN101 — 100pF ±5% 50V | https://item.szlcsc.com/datasheet/CC0402JRNPO9BN101/107415.html |
| C106201 | C85, C86, C87, C88 | CC0402JRNPO9BN120 — 12pF ±5% 50V | https://item.szlcsc.com/datasheet/CC0402JRNPO9BN120/107416.html |
| C119050 | C92 | CA45-B025K106T — 10uF ±10% 25V | https://item.szlcsc.com/datasheet/CA45-B025K106T/120319.html |
| C170151 | C101, C102 | CL05A225KO5NQNC — 2.2uF ±10% 16V | https://item.szlcsc.com/datasheet/CL05A225KO5NQNC/181536.html |
| C307452 | C104 | CL05C821JB5NNNC — 820pF ±5% 50V | https://item.szlcsc.com/datasheet/CL05C821JB5NNNC/291126.html |
| C41360986 | CN1, CN2 | PH1.0-02-05PWS — 2x5P 间距:1mm 方针 立贴 | https://item.szlcsc.com/datasheet/PH1.0-02-05PWS/43104213.html |
| C393944 | CN3 | 1.25-3P — 米色 1x3P 间距:1.25mm 卧贴 系列:PicoBlade(MX 1.25) | https://item.szlcsc.com/datasheet/1.25-3P/372556.html |
| C89185 | D1 | CH412Z — ESD 3.3V截止 峰值浪涌电流：5A | https://item.szlcsc.com/datasheet/CH412Z/90365.html |
| C70179 | F1 | SL1210210 — 6V 2.1A 1210自恢复 | https://item.szlcsc.com/datasheet/SL1210210/71274.html |
| C54950607 | H1 | LAIL-PZ2.54-6P-L — 1x6P 间距:2.54mm 方针 直插 | https://item.szlcsc.com/datasheet/LAIL-PZ2.54-6P-L/58519960.html |
| C127620 | L1 | RFECA3216060A1T — 2.4 GHz ISM频段工作频率的陶瓷天线 | https://item.szlcsc.com/datasheet/RFECA3216060A1T/138903.html |
| C910650 | L2 | LQW15DN100M00D — 10uH ±20% 120mA | https://atta.szlcsc.com/upload/public/pdf/source/20230630/1FD8E6B315B46B322CAEAF0711532ED5.pdf |
| C86132 | L3 | LQW18AN15NG00D — 15nH ±2% | https://item.szlcsc.com/datasheet/LQW18AN15NG00D/87308.html |
| C86083 | L4 | LQM18FN100M00D — 10uH ±20% 50mA 停产 | https://item.szlcsc.com/datasheet/LQM18FN100M00D/87259.html |
| C13818 | L5 | SDCL1608C3N9STDF — ±0.3nH 3.9nH | https://item.szlcsc.com/datasheet/SDCL1608C3N9STDF/14473.html |
| C1030 | L6 | VHF160808H4N7ST — 4.7nH ±0.3nH | https://atta.szlcsc.com/upload/public/pdf/source/20230223/8EF545BE87E825DABED9AF3380ABCE94.pdf |
| C97000 | L7 | UPZ1608U601-1R3TF — 单路 0603磁珠 阻抗600Ω@100MHz | https://item.szlcsc.com/datasheet/UPZ1608U601-1R3TF/98205.html |
| C965883 | LED1 | XL-3210SURUGC — 红翠绿双色贴片式发光二极管 | https://item.szlcsc.com/datasheet/XL-3210SURUGC/1051492.html |
| C55072291 | LED2 | GL-1606UB01 — 0602蓝灯侧帖 | https://item.szlcsc.com/datasheet/GL-1606UB01/58705889.html |
| C51933293 | LED4 | GL0603UG01 — 0603 翠绿 高亮 | https://item.szlcsc.com/datasheet/GL0603UG01/54645989.html |
| C20069125 | Q1, Q4 | S8050 — hFE:200-350，丝印:J3Y NPN 500mA 25V | https://item.szlcsc.com/datasheet/S8050/21397163.html |
| C15127 | Q2, Q3 | AO3401A — 1个P沟道 耐压:30V 电流:4A | https://item.szlcsc.com/datasheet/AO3401A/15801.html |
| C236887 | Q5 | FDC6303N — 2个N沟道 耐压:25V 电流:0.68A | https://item.szlcsc.com/datasheet/FDC6303N/236317.html |
| C114765 | R1, R4, R22, R23, R39, R40, R41, R42, R46, R47 | RC0402FR-0722RL — 厚膜电阻 22Ω ±1% 62.5mW | https://item.szlcsc.com/datasheet/RC0402FR-0722RL/116009.html |
| C102746 | R2 | RTT02000JTH — 0Ω ±5% 62.5mW | https://atta.szlcsc.com/upload/public/pdf/source/20170408/1491642591959.pdf |
| C11702 | R3, R8, R9, R20 | 0402WGF1001TCE — 厚膜电阻 1kΩ ±1% | https://item.szlcsc.com/datasheet/0402WGF1001TCE/12256.html |
| C25764 | R5 | 0402WGF2003TCE — 200kΩ ±1% 62.5mW 厚膜电阻 | https://item.szlcsc.com/datasheet/0402WGF2003TCE/26507.html |
| C25741 | R6, R18, R21, R33, R36 | 0402WGF1003TCE — 厚膜电阻 100kΩ ±1% | https://item.szlcsc.com/datasheet/0402WGF1003TCE/26484.html |
| C852709 | R12, R13 | RT0402BRD072K94L — 薄膜电阻 2.94kΩ ±0.1% 62.5mW | https://item.szlcsc.com/datasheet/RT0402BRD072K94L/913031.html |
| C17168 | R14, R15, R16, R24, R43, R44 | 0402WGF0000TCE — 厚膜电阻 0Ω ±1% | https://item.szlcsc.com/datasheet/0402WGF0000TCE/17853.html |
| C2906861 | R17, R19, R32, R45 | FRC0402F1002TS — 10kΩ ±1% 62.5mW 厚膜电阻 | https://item.szlcsc.com/datasheet/FRC0402F1002TS/3180374.html |
| C36157922 | R25 | RP0402BRD0756K2L — 薄膜电阻 56.2kΩ ±0.1% 62.5mW | https://item.szlcsc.com/datasheet/RP0402BRD0756K2L/37883089.html |
| C25792 | R26, R27 | 0402WGF4702TCE — 厚膜电阻 47kΩ ±1% | https://item.szlcsc.com/datasheet/0402WGF4702TCE/26535.html |
| C25900 | R28, R37, R38 | 0402WGF4701TCE — 厚膜电阻 4.7kΩ ±1% | https://item.szlcsc.com/datasheet/0402WGF4701TCE/26643.html |
| C25117 | R29 | 0402WGF4700TCE — 厚膜电阻 470Ω ±1% | https://item.szlcsc.com/datasheet/0402WGF4700TCE/25860.html |
| C852711 | R30 | RT0402BRD072KL — 薄膜电阻 2kΩ ±0.1% 62.5mW | https://item.szlcsc.com/datasheet/RT0402BRD072KL/913033.html |
| C861070 | R34 | RT0603BRD07104KL — 薄膜电阻 104kΩ ±0.1% 100mW | https://item.szlcsc.com/datasheet/RT0603BRD07104KL/921408.html |
| C25743 | R35 | 0402WGF1073TCE — 107kΩ ±1% 62.5mW 厚膜电阻 | https://item.szlcsc.com/datasheet/0402WGF1073TCE/26486.html |
| C496552 | RF1 | BWIPX-1-001E — 内针 IPEX | https://item.szlcsc.com/datasheet/BWIPX-1-001E/508501.html |
| C393942 | SW1 | TS24CA — 4.55*1.8*3.5mm 卧贴 轻触开关 | https://item.szlcsc.com/datasheet/TS24CA/372554.html |
| C575586 | U1 | BQ24232HRGTR — 兼容USB的锂离子电池充电器及电源路径管理IC | https://www.ti.com/cn/lit/ds/symlink/bq24232h.pdf |
| C126672 | U3 | LSM6DSLTR — 3D数字加速度计和3D数字陀螺仪 | https://item.szlcsc.com/datasheet/LSM6DSLTR/137952.html |
| C473398 | U5 | LM27762DSSR — 低噪声正负输出集成电荷泵加LDO | https://www.ti.com/cn/lit/ds/symlink/lm27762.pdf |
| C1337280 | U7 | STM32L432KCU6 — ARM Cortex-M4 80MHz 闪存：256K@x8bit RAM：64KB | https://atta.szlcsc.com/upload/public/pdf/source/20210121/C1337280_6043F2ED9796FD4C4AFE3B790095774B.pdf |
| C22466350 | U8 | BAT54C — 电压:30V 电流:0.2A | https://item.szlcsc.com/datasheet/BAT54C/24165509.html |
| C917079 | U9 | DW01 — 锂离子/锂聚合物电池保护IC | https://item.szlcsc.com/datasheet/DW01/991575.html |
| C515348 | X1 | TFX-04-32.768K — 32.768kHz ±20ppm 4pF | https://atta.szlcsc.com/upload/public/pdf/source/20200917/C515346_EDFB4A3F7406CD145B2E2A90CB656616.pdf |
| C7500573 | X5 | XKHEL89CGI-112YLC-32.768K — YSX2012SK 32.768KHZ 2P 2012 12.5PF ±20PPM -40~85℃ | https://item.szlcsc.com/datasheet/XKHEL89CGI-112YLC-32.768K/8579117.html |
| C18214312 | X6 | XL4EL89CMI-111YLC-32M — YSX1612SL 32MHZ 4P 1612 10PF ±10PPM -40~85℃ (±20PPM) | https://atta.szlcsc.com/upload/public/pdf/source/20240329/D9025446BDBD7B39CDD0BF685E81FE1D.pdf |

无 LCSC、无法查库的位号：R31, TP1, TP2, TP3, TP4, TP5, TP6, TP7, TP8, TP9, TP10, U4

## gps-tracker（未命中位号 23，缺数据 LCSC 代码 14；库命中 8）

| LCSC | 位号 | 型号 / 描述 | 数据手册 |
|---|---|---|---|
| C1779 | C3 | CL21A475KAQNNNE — 4.7uF ±10% 25V | https://item.szlcsc.com/datasheet/CL21A475KAQNNNE/2131.html |
| C1711 | C4, C5, C6, C8, C9 | CL21B104KBCNNNC — 100nF ±10% 50V | https://item.szlcsc.com/datasheet/CL21B104KBCNNNC/2063.html |
| C77447 | C11, C12 | 0603N330J101CT — 33pF ±5% 100V | https://atta.szlcsc.com/upload/public/pdf/source/20190509/C384834_C04286DA86A56A9914642D37A195BF18.pdf |
| C28323 | C13 | CL21B105KBFNNNE — 1uF ±10% 50V | https://item.szlcsc.com/datasheet/CL21B105KBFNNNE/29074.html |
| C5159618 | J1 | X9821WR-02R-LPSN — 1x2P 间距:1.25mm 弯插 | https://atta.szlcsc.com/upload/public/pdf/source/20220913/DCD40B395168B122A8ECD0EF8F9A7F50.pdf |
| C9900004566 | J2 | 0.96OLED_4P_MODULE_JX —  | （网表未带） |
| C20165746 | R1 | RT0603FRE10100RL — 薄膜电阻 100Ω ±1% 100mW | https://item.szlcsc.com/datasheet/RT0603FRE10100RL/21491720.html |
| C2904521 | R2, R3, R8, R9 | HoLTT0603-1/10W-4.7K-1% — 厚膜电阻 4.7kΩ ±1% 100mW | https://item.szlcsc.com/datasheet/HoLTT0603-1%252F10W-4.7K-1%2525/3164221.html |
| C22935 | R5, R6 | 0603WAF1004T5E — 1MΩ ±1% 100mW 厚膜电阻 | https://item.szlcsc.com/datasheet/0603WAF1004T5E/23662.html |
| C841192 | U1 | RT9080-33GJ5 — 3.3V 600mA 5.5V | https://item.szlcsc.com/datasheet/RT9080-33GJ5/897967.html |
| C189624 | U2A | LIS2DW12TR — 高性能超低功耗3轴加速度计 | https://item.szlcsc.com/datasheet/LIS2DW12TR/202249.html |
| C15134 | U2B | LIS3DHTR — MEMS数字输出运动传感器：超低功耗、高性能三轴加速度计 | https://item.szlcsc.com/datasheet/LIS3DHTR/15808.html |
| C97521 | U3 | W25Q128JVSIQ — 编带 支持双路/四路SPI接口的3V、128Mbit 串行闪存 | https://item.szlcsc.com/datasheet/W25Q128JVSIQ/98729.html |
| C2838031 | U4 | L76K — L76K | https://atta.szlcsc.com/upload/public/pdf/source/20211010/C2838031_C4E4F00C546749C3824D0125FC66C790.pdf |

无 LCSC、无法查库的位号：ANT1, M1, SW2, SW3

## ra6e2（未命中位号 32，缺数据 LCSC 代码 20；库命中 3）

| LCSC | 位号 | 型号 / 描述 | 数据手册 |
|---|---|---|---|
| C14445 | C1, C3, C15 | CL05A105KP5NNNC — 1uF ±10% 10V | https://atta.szlcsc.com/upload/public/pdf/source/20160218/1457707763339.pdf |
| C77020 | C2, C4, C7, C8, C12, C13, C14 | GRM155R71H104KE14D — 100nF ±10% 50V | https://atta.szlcsc.com/upload/public/pdf/source/20180326/C77020_39BD49C951FF1AF0DB1F1FAC5AC1E401.pdf |
| C1547 | C5, C6 | 0402CG120J500NT — 12pF ±5% 50V | https://atta.szlcsc.com/upload/public/pdf/source/20200305/C486355_26A10D38EF8C2A5C37091D0039909270.pdf |
| C882568 | C10, C11 | GJM1555C1H200GB01D — 20pF ±2% 50V | https://atta.szlcsc.com/upload/public/pdf/source/20201228/C882568_63DAAAA92CA14299472D29B32CD406FC.pdf |
| C106258 | C16 | CC0402KRX5R7BB224 — 220nF ±10% 16V | https://atta.szlcsc.com/upload/public/pdf/source/20181008/C309506_01C87B2C86DBD1236B532041A9B60642.pdf |
| C2935929 | H1 | HDR-M_2.54_1x4P —  | （网表未带） |
| C50981 | H2, H3 | HDR-M_2.54_1x20P — 间距:2.54mm;总PIN位数:20;排数:1;插针结构:-;行距:-;安装类型:直插;圆针/方针:-;额定电流:-;额定电压:-;配合针长度:-;塑高:-; | （网表未带） |
| C2937625 | H4 | HDR-M_2.54_1x3P —  | （网表未带） |
| C82942 | LDO1 | ME6211C33M5G-N — ME6211C33M5G-N | https://atta.szlcsc.com/upload/public/pdf/source/20170918/C82942_1505727073070976520.pdf |
| C84263 | LED1 | LED_0603-R —  | （网表未带） |
| C84266 | LED2 | LED_0603-B —  | （网表未带） |
| C25756 | R2 | 0402WGF1502TCE — 15kΩ ±1% 62.5mW 厚膜电阻 | https://atta.szlcsc.com/upload/public/pdf/source/20200306/C422600_1E6D84923E4A46A82E41ADD87F860B5C.pdf |
| C11702 | R3, R4 | 0402WGF1001TCE — 1kΩ ±1% 62.5mW 厚膜电阻 | https://atta.szlcsc.com/upload/public/pdf/source/20200306/C422600_1E6D84923E4A46A82E41ADD87F860B5C.pdf |
| C25776 | R5 | 0402WGF3002TCE — 30kΩ ±1% 62.5mW 厚膜电阻 | https://atta.szlcsc.com/upload/public/pdf/source/20200306/C422600_1E6D84923E4A46A82E41ADD87F860B5C.pdf |
| C25900 | R7 | 0402WGF4701TCE — 4.7kΩ ±1% 62.5mW 厚膜电阻 | https://atta.szlcsc.com/upload/public/pdf/source/20200306/C422600_1E6D84923E4A46A82E41ADD87F860B5C.pdf |
| C60490 | R8 | RC0402FR-0710KL — 厚膜电阻 10kΩ ±1% 62.5mW | https://atta.szlcsc.com/upload/public/pdf/source/20170925/C131467_1506321478108990263.pdf |
| C500065 | SW1 | TS-1101-B-W — 6*3.6*2.5mm 立贴 轻触开关 | https://atta.szlcsc.com/upload/public/pdf/source/20211011/D0E0CAF534F7B19DDE4CE68748A25BD3.pdf |
| C20353637 | U1 | R7FA6E2BB3CNE#BA0 — R7FA6E2BB3CNE#BA0 | https://atta.szlcsc.com/upload/public/pdf/source/20240126/88C80BBAE5D26A21966BF37D2892F00F.pdf |
| C620155 | X1 | X321532768KGD2SI — 32.768kHz ±20ppm 12.5pF | https://atta.szlcsc.com/upload/public/pdf/source/20240329/3A7650FD985DD0DE85694D3785AB4916.pdf |
| C20617584 | X2 | XL2SI-111-20M — YSX321SL 20MHZ 4P 3225 20PF ±10PPM -40~85℃ (±20PPM) | https://atta.szlcsc.com/upload/public/pdf/source/20240329/19D5F850207469550BEB00D7DFEDBC7A.pdf |

## ethbridge（未命中位号 148，缺数据 LCSC 代码 53；库命中 62）

| LCSC | 位号 | 型号 / 描述 | 数据手册 |
|---|---|---|---|
| C13585 | C2, C132 | CL31A106KBHNNNE — 10uF ±10% 50V | https://item.szlcsc.com/datasheet/CL31A106KBHNNNE/14236.html |
| C1622 | C3 | CL10B473KB8NNNC — 47nF ±10% 50V | https://item.szlcsc.com/datasheet/CL10B473KB8NNNC/1974.html |
| C23630 | C5, C94, C103 | CL10A225KO8NNNC — 2.2uF ±10% 16V | https://item.szlcsc.com/datasheet/CL10A225KO8NNNC/24366.html |
| C22367835 | C6, C116, C117, C118, C119, C130, C131 | HGC1206R5476M250NSPJ — 47uF ±20% 25V | https://item.szlcsc.com/datasheet/HGC1206R5476M250NSPJ/23841140.html |
| C19666 | C8 | CL10A475KO8NNNC — 4.7uF ±10% 16V | https://item.szlcsc.com/datasheet/CL10A475KO8NNNC/20375.html |
| C1644 | C9, C10, C76, C77, C95, C96 | CL10C150JB8NNNC — 15pF ±5% 50V | https://item.szlcsc.com/datasheet/CL10C150JB8NNNC/1996.html |
| C9196 | C11, C80 | 1206B102K202NT — 1nF ±10% 2kV | https://atta.szlcsc.com/upload/public/pdf/source/20200305/C486355_26A10D38EF8C2A5C37091D0039909270.pdf |
| C1620 | C13 | 0603B471K500NT — 470pF ±10% 50V | https://item.szlcsc.com/datasheet/0603B471K500NT/1972.html |
| C96446 | C19, C106, C109 | CL10A106MA8NRNC — 10uF ±20% 25V | https://item.szlcsc.com/datasheet/CL10A106MA8NRNC/97651.html |
| C431092 | CN1 | XT30PW-M30.G.Y — AMASS(艾迈斯)航模插头电调机插座锂电池连接器 PCB板卧式 公头XT30PW-M30.G.Y | https://item.szlcsc.com/datasheet/XT30PW-M30.G.Y/426930.html |
| C3029377 | CN2, CN3, CN4, CN5, CN6, CN7, CN9 | WAFER-GH1.25-2PWB — 1x2P 间距:1.25mm 卧贴 系列:GH | https://item.szlcsc.com/datasheet/WAFER-GH1.25-2PWB/3561389.html |
| C240847 | CN8 | 532610471 — 1x4P 间距:1.25mm 卧贴 系列:PicoBlade(MX 1.25) | https://www.molex.com/content/dam/molex/molex-dot-com/products/automated/en-us/salesdrawingpdf/532/53261/532610471_sd.pdf?inline |
| C83322 | D1 | SMAJ30CA — 双向TVS 30V截止 峰值浪涌电流：8.3A | https://item.szlcsc.com/datasheet/SMAJ30CA/84486.html |
| C106794 | D2, D8, D9, D14 | TPD4E02B04DQAR — 双向ESD | https://www.ti.com/cn/lit/gpn/tpd4e02b04 |
| C32677 | D10, D11, D12, D13 | PSM712-LF-T7 — 单向TVS 12V截止 峰值浪涌电流：34A@8/20us 30A@8/20us | https://item.szlcsc.com/datasheet/PSM712-LF-T7/33642.html |
| C15771 | D15, D16 | PESD1CAN,215 — 双向ESD 24V截止 峰值脉冲电流：3A@8/20us | https://item.szlcsc.com/datasheet/PESD1CAN%252C215/16453.html |
| C2685749 | F1 | BSMD1206-200-16V — 16V 2A 1206自恢复 | https://item.szlcsc.com/datasheet/BSMD1206-200-16V/2785981.html |
| C720477 | H5_BOOT, H5_RST | TS-1088-AR02016 — 3.9*3*2mm 立贴 轻触开关 | https://item.szlcsc.com/datasheet/TS-1088-AR02016/763484.html |
| C49261490 | L1 | AAPS0660M4R7F — 4.7uH ±20% 10.5A | https://item.szlcsc.com/datasheet/AAPS0660M4R7F/51704361.html |
| C14709 | L2, L3, L5, L6, L7, L8, L9 | BLM18PG121SN1D — 单路 0603磁珠 阻抗120Ω@100MHz | https://item.szlcsc.com/datasheet/BLM18PG121SN1D/15379.html |
| C39676074 | L15 | FTC404020S100MGCA — 10uH ±20% 3.4A | https://item.szlcsc.com/datasheet/FTC404020S100MGCA/41398075.html |
| C2286 | LED1 | KT-0603R — 0603 红灯 高亮 | https://item.szlcsc.com/datasheet/KT-0603R/2659.html |
| C52917434 | LED2 | WS2812B-2020-V6 — 智能外控集成LED光源，内置信号整形和复位电路，支持单线通讯，颜色一致性好 | https://item.szlcsc.com/datasheet/WS2812B-2020-V6/55827425.html |
| C431191 | Q1, Q2 | AON7264E — 1个N沟道 耐压:60V 电流:28A | https://item.szlcsc.com/datasheet/AON7264E/427203.html |
| C22859 | R1, R5 | 0603WAF100JT5E — 10Ω ±1% 100mW 厚膜电阻 | https://item.szlcsc.com/datasheet/0603WAF100JT5E/23586.html |
| C25808 | R2, R15 | 0603WAF1203T5E — 厚膜电阻 120kΩ ±1% | https://item.szlcsc.com/datasheet/0603WAF1203T5E/26551.html |
| C23185 | R3, R6, R9, R10, R37, R38, R39, R40, R42, R43, R44, R45 | 0603WAF499JT5E — 49.9Ω ±1% 100mW 厚膜电阻 | https://item.szlcsc.com/datasheet/0603WAF499JT5E/23912.html |
| C22827 | R4 | 0603WAF1803T5E — 厚膜电阻 180kΩ ±1% | https://item.szlcsc.com/datasheet/0603WAF1803T5E/23554.html |
| C23162 | R7, R18, R49, R50, R93 | 0603WAF4701T5E — 厚膜电阻 4.7kΩ ±1% | https://item.szlcsc.com/datasheet/0603WAF4701T5E/23889.html |
| C7420012 | R8 | FRM121WFR008TM — 8mΩ ±1% 1W 合金电阻 | https://item.szlcsc.com/datasheet/FRM121WFR008TM/8395305.html |
| C705723 | R11, R41 | RT0603BRD0712K1L — 薄膜电阻 12.1kΩ ±0.1% 100mW | https://atta.szlcsc.com/upload/public/pdf/source/20200720/C705723_02E4E38BCD6AB61E308217FE7CAC788A.pdf |
| C23179 | R12, R14, R51, R52, R54, R55, R58, R60, R64, R67, R70, R71, R74 | 0603WAF4700T5E — 厚膜电阻 470Ω ±1% | https://item.szlcsc.com/datasheet/0603WAF4700T5E/23906.html |
| C17927 | R16, R53 | 1206W4F1004T5E — 厚膜电阻 1MΩ ±1% | https://item.szlcsc.com/datasheet/1206W4F1004T5E/18615.html |
| C23345 | R17, R56, R61, R62, R66, R68, R72, R76, R77, R78, R79, R80, R81 | 0603WAF220JT5E — 22Ω ±1% 100mW 厚膜电阻 | https://atta.szlcsc.com/upload/public/pdf/source/20200306/C422600_1E6D84923E4A46A82E41ADD87F860B5C.pdf |
| C2906999 | R23, R102 | FRC0603F1803TS — 180kΩ ±1% 100mW 厚膜电阻 | （网表未带） |
| C22787 | R57, R59, R63, R65, R69, R73 | 0603WAF1200T5E — 120Ω ±1% 100mW 厚膜电阻 | https://item.szlcsc.com/datasheet/0603WAF1200T5E/23514.html |
| C4216 | R103 | 0603WAF3302T5E — 厚膜电阻 33kΩ ±1% | https://item.szlcsc.com/datasheet/0603WAF3302T5E/4623.html |
| C191736 | RJ4 | HR911205C — 弯插 带LED | https://item.szlcsc.com/datasheet/HR911205C/217493.html |
| C9900010004 | U1 | HR911105A — HR911105A | （网表未带） |
| C45223 | U2 | LAN8720A-CP-TR — 小型RMIl 10/100以太网收发器，支持HP Auto-MDIX | https://item.szlcsc.com/datasheet/LAN8720A-CP-TR/46225.html |
| C44479 | U3 | 0451010.MRL — 125V贴片式保险丝 | https://item.szlcsc.com/datasheet/0451010.MRL/45481.html |
| C42409723 | U4 | MP9931GR-Z — 100V输入同步降压控制器 | https://item.szlcsc.com/datasheet/MP9931GR-Z/44385728.html |
| C3744342 | U5, U10, U13 | MP20045DQ-33-LF-P — 输入5.5V 输出3.3V 1A | https://atta.szlcsc.com/upload/public/pdf/source/20240116/7634B9C46DE7B7F61C1E1B684F793DF0.pdf |
| C2913282 | U6 | XT30PW-F20.G.Y — AMASS(艾迈斯)电源连接器 航模插头电调机插座锂电池连接器 PCB板卧式 母头 XT30PW-F20.G.Y | https://item.szlcsc.com/datasheet/XT30PW-F20.G.Y/3199518.html |
| C80933 | U11 | LAN9252I/PT — 集成���太网PHY的2/3端口EtherCAT从站控制器 | https://item.szlcsc.com/datasheet/LAN9252I%252FPT/82083.html |
| C79988 | U12 | M24C64-RMN6TP — 64 Kbit串行I2C总线EEPROM | https://item.szlcsc.com/datasheet/M24C64-RMN6TP/81133.html |
| C156258 | U15, U17, U19, U20 | MAX13488EESA+T — 半双工 RS-485/RS-422 兼容收发器，带自动方向控制 | https://item.szlcsc.com/datasheet/MAX13488EESA%252BT/167601.html |
| C38695 | U16, U18 | TJA1051T/3/1J — TJA1051T/3/1J | https://www.nxp.com/docs/en/data-sheet/TJA1051.pdf |
| C22470894 | U21 | STM32H563RGT6 — Arm Cortex-M33 32位微控制器 + TrustZone + 浮点运算单元，375 DMIPS，250 MHz，2 Mbyte闪存，640 Kbyt | https://item.szlcsc.com/datasheet/STM32H563RGT6/24189171.html |
| C910544 | U22 | MAX98357AETE+T — 微型、低成本、PCM 类 D 级放大器具有 AB 级性能 | https://item.szlcsc.com/datasheet/MAX98357AETE%252BT/978950.html |
| C477821 | U23 | MP9943GQ-Z — 降压型 3A 4V~36V | https://item.szlcsc.com/datasheet/MP9943GQ-Z/484763.html |
| C27974760 | VR1 | 3224W-1-502E — 贴片多圈可调W5K | https://item.szlcsc.com/datasheet/3224W-1-502E/29710601.html |
| C9006 | X1, X2, X3 | X322525MOB4SI — YSX321SL 25MHZ 4P 3225 12PF ±10PPM -40~85℃ (±20PPM) | https://item.szlcsc.com/datasheet/X322525MOB4SI/9526.html |

无 LCSC、无法查库的位号：R24, SCREW3, SCREW4, SCREW7, SCREW8
