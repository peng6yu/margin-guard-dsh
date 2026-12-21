# 多板型泛化验证（board-agnostic）

> 对象：`plugin/stage-s0s2/test/multi-board.test.js`（本次新增，唯一改动的产品代码文件）。
> 方式：只读内核 + 在 `/tmp` 建临时工作区做黑盒实测；`plugin/stage-s0s2/lib/` 一个字节未改。
> **本文件是发现记录，不构成认证**：每条结论都能按文中的 `file:line` 与复现命令重查。

## §0 结论

**泛化成立**：三块形态完全不同的板（2/4/6 层、5/10/13 个位号、1/2/3 个块、3/6/8 条网络、1/1/3 页）走**同一套函数**、**同一批 22 项判据**，全部锁定成功（v1），逐项结论一致；换板型只需要换数据，内核没有板名/板型判断。

一句话证据链：`attach → S0 意图 → advanceStage S1 → writeDraft → validateDraft（6/6 过） → advanceStage S2 → lockDraft（22/22 pass，严格口径 can_lock=true） → readState（locked/v1/base_hash=null） → verifyLocked（intact=true）`，三块板各跑一遍，阶段门拒绝信息逐字节相同。

## §1 三块板夹具摘要

| # | 夹具 | 板型 | 层 | 尺寸 | 页 | 块 | 位号 | 网络 | 电源轨 | 覆盖的检查项 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `pwr-ldo` / PWR-LDO-20 | 纯电源板：5V→3.3V LDO，无源件为主 | 2 | 20×20mm | 1 | 1 | 5（U1、C1/C2、J1/J2） | 3（vin5 / v3v3 / gnd） | 2（vin5→v3v3） | 22/22 |
| 2 | `tc-afe` / TC-AFE-30 | 模拟传感器：K 型热电偶 + 仪表放大器 + 24bit ΔΣ ADC + NTC 冷端 | 4 | 30×30mm | 1 | 2（afe / adc） | 10（U1/U2、R1-R3、RT1、C1-C3、J1） | 6（v3v3/vref/adc_in/gnd/tc_p/tc_n） | 3（vin5→v3v3→vref） | 22/22 |
| 3 | `mix-rf` / MIX-RF-40 | 混合信号/无线：RISC-V MCU + 2.4GHz 收发 + 两级 LDO | 6 | 40×30mm | 3（power/mcu/rf） | 3（power/mcu/rf） | 13（U1-U4、Y1、C1-C5、R1、J1/J2） | 8（vin5/v3v3/v1v8/gnd/swd_io/swclk/rf_fe/rf_ant） | 3（vin5→v3v3→v1v8） | 22/22 |

三块板的差异是**结构性的**，不是为了凑数改文案：

- 块数 1→2→3：`tc-afe` 把「放大」与「ADC/基准」拆成两块，`mix-rf` 拆成电源/ MCU / 射频三块；块定义 → 实例 `slots` → `parts[]` 的映射在三块板上分别走 1、2、3 遍。
- 页数 1→1→3：`mix-rf` 是唯一的多页板，`20.sheet_binding` 的「位号全板唯一 + 一位号只属一页」在它上面才真正被行使。
- 电源树 2→3→3 条轨，且 `tc-afe` 引入 `kind: 'ref'` 的基准轨——`8b.power_tree_order` 的「子轨 order 必须晚于上游」在三种拓扑上都生效。
- 所有板都带 `power_tree.rails`、`blocks.instances`、`sheets[]`，所以 22 项里没有一项是靠 `skipped` 蒙混过去的（`pwr-ldo` 这类小板上 8a/8b/10/13a/13b/13c/20 都是**有数据可查**，不是「没查=通过」）。

一件需要说明的口径：`16.electrical_safety` 在 S2 阶段对三块板的**全部位号**都是「未选型 → skipped」，因此 verdict 是 `pass` 且 `measured` 为空（`plugin/stage-s0s2/lib/domain/electrical.js` 的阶段边界：无 `lcsc`/`part_number` 即跳过）。这是 S2「只定要求、S3 才选型」的既定语义，不是本测试放宽了判据；测试对三块板用的是**空器件库 `{}`** 独立复算，结论仍是 22/22 pass。

## §2 断言结果

### 2.1 node:test 计数

| 项 | 值 |
| --- | --- |
| `TMPDIR=/tmp node --test plugin/stage-s0s2/test/multi-board.test.js` | **11 tests / 11 pass / 0 fail** |
| 全套 `TMPDIR=/tmp npm test` | **220 tests / 220 pass / 0 fail**（基线 209 + 新增 11） |
| 流水线内断言（`makeAsserts` 记账） | **291 条 / 0 失败**：每块板 61 条（共 183），跨板对比 108 条 |
| `node --check plugin/stage-s0s2/test/multi-board.test.js` | 通过（无输出） |

### 2.2 逐条测试

| # | 测试 | 结果 | 断言点 |
| --- | --- | --- | --- |
| 1 | `pwr-ldo` 走完 S0→S1→S2 并锁定 v1 | pass | 61 条：attach 落 S0、S0 五项意图、S0 门拦 parts/sheets、S0→S1、S1 写 parts、S1 门拦 part_number/lcsc/params/块内 pins（4 条，均 `STAGE_GATE` 且被拦写入不落盘）、writeDraft、validateDraft 6 项、S1→S2、S2 门拦 params/part_number、反向检查、lockDraft=v1、state（locked/v1/base_version=null/base_hash=null/spec_hash 一致）、verifyLocked（intact/spec_intact/manifest_intact 全 true）、22 项全 pass |
| 2 | `tc-afe` 同上 | pass | 同上 61 条 |
| 3 | `mix-rf` 同上 | pass | 同上 61 条 |
| 4 | 三块板：validateDraft 同一批检查给出同一组结论 | pass | 三份 `id:ok` 指纹 deepEqual；且逐项等于 `draft.structure/source_present/device_fact_source/unresolved_branches/references/followups` 全 `true` |
| 5 | 三块板：validateLock 22 项同一组 verdict 且全 pass | pass | 三份 `id:verdict` deepEqual，且全部为 `pass`（无 fail / skipped / undetermined） |
| 6 | 三块板：S1/S2 阶段门拒绝逐字节一致 | pass | `code`/`message`/`next` 三块板全等；S1 实测 message=`S1 只写位号与 requirement，型号/LCSC/参数/引脚到 S3 才写；parts.0 下的 part_number 是器件事实。` S2 实测 message=`S2 只写位号与 requirement；型号/LCSC/参数/引脚到 S3 才写；parts.0.params 是器件事实。` |
| 7 | 板型字段不参与判定（注入 `board_type`） | pass | 每块板注入 `power`/`analog`/`mixed-signal`/`unknown-board-type`/`''` 五种值：validateDraft 指纹与 validateLock verdict 均与基线逐项相等 |
| 8 | 板名/板型标识不参与判定（换掉全部可读字符串） | pass | 替换 `goal.raw`、三条约束的 value、全部 architecture 的 choice/reason、全部 part.requirement、页标题后，两组指纹不变 |
| 9 | 内核源码里没有板型/板名分派标识 | pass | `validator.js`、`store.js` 中 `board_type` / `boardType` / `board_name` / `boardName` 均不出现；三块夹具的 title 也不出现 |
| 10 | 三块夹具在层数/尺寸/页数/块数/位号数/网络数上确实不同 | pass | 层数 {2,4,6}、尺寸 3 种、位号数 {5,10,13}、网络数 {3,6,8}、块数 {1,2,3} 各自去重后 size=3；并核对 spec 实际长度与声明的形态一致 |
| 11 | 汇总：断言全部通过 | pass | 打印 `[multi-board] assertions=291 {"perBoard":{"pwr-ldo":61,"tc-afe":61,"mix-rf":61},"crossBoard":108}` |

### 2.3 与判据的对应关系（不是「三块板都能锁」这么弱）

- 「同一批函数对三块板行为一致」：测试 4/5/6 是**跨板 diff**，不是各自独立通过——如果哪天实现里出现「板 A 走这条、板 B 走那条」，这里会直接列出差异项。
- 「没有板名判断」：测试 7/8 证明**结论只取决于结构**（board_type 随便写、可读字符串全换掉，22 项 verdict 与 6 项草案判据一字不变）；测试 9 再从源码侧确认没有分派标识。
- 「若某块板被硬编码拒掉」：没有发生。若发生，`lockDraft` 会抛 `LockBlocked(report)`，断言消息会带出 board id + 未过项，测试直接红。
- `stageGateFor` 是 `store.js` 的私有函数（`plugin/stage-s0s2/lib/domain/store.js:786`，未导出），所以阶段门按**行为**测：对三块板各发四条 `patchDraft` 越界写（`part_number` / `lcsc` / `params` / 块定义里的 `pins`），断言 `code`/`message`/`next` 逐字节相同。测的是同一个调用点（`patchDraft` 内部唯一调用 `stageGateFor` 的位置，`store.js:597`），不是另写一套判据。
- `lockDraft` 调用时传了 `acceptSoft: true`（契约允许带软项锁定），但测试另外用严格口径的 `validateLock(..., library={})` 复算并断言 `can_lock === true`——所以三块板**没有**依赖「接受软项」才锁上。

## §3 发现的实现缺陷或硬编码

**板名/板型硬编码：无。** 证据：

- `grep -rni "board_type\|boardType\|board_name\|boardName" plugin/stage-s0s2/lib` → 无命中（测试 9 把它钉成回归门）。
- `grep -rn "thermo\|温湿度\|电源板\|传感器板" plugin/stage-s0s2/lib` → 只有 `validator.js:1156` 的一句注释（「换一块传感板」），不是分支条件。
- `find plugin/stage-s0s2/lib -newermt "2026-12-13 13:39" -type f` → 空：本次会话没有改过 `lib/` 任何文件（`test/multi-board.test.js` mtime 13:49，`lib/domain/*.js` 全部 ≤ 12:45）。

顺带记录两处**与板型无关**的实现缺口（观察，不阻断本次测试；未修改，交由后续裁定）：

### 3.1 `nets` 不在 `patchDraft` 的顶层白名单里

- 证据：`plugin/stage-s0s2/lib/domain/patch.js:72` 的 `KNOWN_ROOTS` 含 `'sheets'`（`patch.js:79`）但没有 `'nets'`；而 `plugin/stage-s0s2/lib/domain/validator.js:309`、`plugin/stage-s0s2/lib/domain/validator.js:356` 都在读 `spec.nets`。
- 实测：`patchDraft(root, { path: 'nets', value: [...] })` → `ok=false, code=SHAPE_UNKNOWN_ROOT, message="未知的顶层字段：nets。允许的顶层字段见 schema.js 的 emptySpec。"`
- 影响：接线层（`nets[]`）只能通过整份 `writeDraft` 写入；走 `patchDraft` 的模型侧路径写不了网络。对本次测试无影响（三块板的 `nets` 都经 `writeDraft` 播种），但这是「数据契约里有、补丁入口没有」的缺口。
- 未决：这是有意（nets 尚未开放给模型逐条改）还是漏登记，需要设计侧确认。

### 3.2 版本号类型在三个 API 之间不一致

- 证据：`plugin/stage-s0s2/lib/domain/store.js:1120` `const version = await nextVersion(root)`（数字），`store.js:1161` 原样返回 `{ version, ... }`；而 `state.lock.version` 是字符串 `'v1'`（`store.js` 里 `v${version}` 拼出）；`verifyLocked(root, version)` 在 `plugin/stage-s0s2/lib/domain/store.js:1362` 直接 `specPath(root, version)`，而 `specPath` 自己再拼 `v${version}` → 传 `'v1'` 会读 `board/spec/vv1.json`。
- 实测错误：`Error: ENOENT: no such file or directory, open '/tmp/mg-multiboard-pwr-ldo-****/board/spec/vv1.json'`（本测试最初写成 `verifyLocked(root, 'v1')` 时触发）。
- 影响：调用方必须记住「lockDraft 给数字、state 给字符串、verifyLocked 要数字」。`change-request.test.js` 等既有测试全部用 `verifyLocked(root, 1)` 规避，说明这是已知但未统一的约定。
- 未决：是否统一（`verifyLocked` 兼容 `'v1'`/`1`）属 API 设计决定，本次不改。

### 3.3 一个不构成缺陷、但值得写明的语义

`writeDraft`（`plugin/stage-s0s2/lib/domain/store.js:283`）是**整份写入口**，不经过 `stageGateFor`/`checkPatchShape`；它是 `attach`（`store.js:353`）、`patchDraft` 内部（`store.js:661`）、`rollback`（`store.js:1456`）共用的底层写入。仓库内没有把它暴露成工具（`grep -rn "writeDraft" --include=*.js .` 除 `store.js` 外只有 `test/` 与 `test-archive/`），所以不构成模型绕过阶段门的通道。本次测试按父任务要求用它播种「草案层」，阶段门的证明则由前后两次 `patchDraft` 探针单独完成——两者没有混为一谈。

## §4 复现命令

```bash
cd /home/peng/peng_workspace/shared_project/EDA比赛/margin-guard-dsh

# 1) 语法
node --check plugin/stage-s0s2/test/multi-board.test.js

# 2) 只跑新增的多板型测试（11 tests / 291 条断言）
TMPDIR=/tmp node --test plugin/stage-s0s2/test/multi-board.test.js

# 3) 跑全套（220 tests）
TMPDIR=/tmp npm test

# 4) 复核「内核没有板型分派」
grep -rni "board_type\|boardType\|board_name\|boardName" plugin/stage-s0s2/lib || echo "no board-type dispatch"
find plugin/stage-s0s2/lib -newermt "2026-12-13 13:39" -type f   # 应为空

# 5) 复现 §3.1（nets 不在白名单）
node -e "import('./plugin/stage-s0s2/lib/domain/store.js').then(async ({attach,patchDraft})=>{const {mkdtemp}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');const r=await mkdtemp(join(tmpdir(),'mg-nets-'));await attach(r,{title:'t',goalRaw:'x'});console.log(await patchDraft(r,{path:'nets',value:[]}))})"
```

测试文件内的临时工作区全部落在 `TMPDIR`（默认 `/tmp`），`after()` 统一 `rm -rf`，不写仓库目录。
