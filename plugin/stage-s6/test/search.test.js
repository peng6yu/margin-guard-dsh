// S6 解空间搜索（lib/search.js）单测：5 类用例
//   1) 最小成本解：候选都通过六道闸门时取 G4.bom 成本最低者
//   2) G2 规则 B 剪枝：20pF 去耦 → G2.B.<DESIG>.<PIN> fail，剪枝原因带 item id 与读数
//   3) G4 超预算剪枝：G4.bom fail，剪枝发生在 G4
//   4) 全剪空：缺 DC-Bias 曲线导致 G2 undetermined 全剪 + 无候选槽位
//   5) 确定性：重复调用 / 打乱库记录顺序结果一致，输入 spec 不被修改
// 说明：测试用器件数据来自仓库 data/parts；为避免缺 DC-Bias 曲线导致 G2 恒 undetermined，
// 除"全剪空"用例外，测试在内存中给电容库记录补一条合成曲线（仅测试数据，不写回 data/）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { searchSolutions, enumerateCandidates, parseRequirement } from '../lib/search.js'
import {
  baselineSpec, baselineS4, baselineS5, baselineRoutes, baselineFab, REPO_ROOT, cleanup, makeWorkspace,
} from './helpers/fixture.js'

const CURVE = [[0, 1], [3.3, 0.9], [5, 0.85], [10, 0.6]]

function realLibRecords() {
  const dir = join(REPO_ROOT, 'data', 'parts')
  return readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .sort()
    .map((n) => JSON.parse(readFileSync(join(dir, n), 'utf8')))
}
function libWithCurves() {
  return realLibRecords().map((rec) => {
    if (/电容|capacitor|mlcc/i.test(String(rec.category || ''))) {
      return {
        ...rec,
        parameters: {
          ...(rec.parameters || {}),
          dc_bias_curve: { value: CURVE, source: { doc: 'search.test synthetic DC-Bias curve (test only)', note: 'not a datasheet value' } },
        },
      }
    }
    return rec
  })
}
function libWithoutCurves() {
  return realLibRecords().map((rec) => {
    if (!/电容|capacitor|mlcc/i.test(String(rec.category || ''))) return rec
    const parameters = { ...(rec.parameters || {}) }
    delete parameters.dc_bias_curve
    return { ...rec, parameters }
  })
}
function realPrices() { return JSON.parse(readFileSync(join(REPO_ROOT, 'data', 'prices', 'cny-latest.json'), 'utf8')) }
function realPcbPrice() { return JSON.parse(readFileSync(join(REPO_ROOT, 'data', 'fab', 'pcb-price.json'), 'utf8')) }
function realFab() { return JSON.parse(readFileSync(join(REPO_ROOT, 'data', 'fab', 'capability.json'), 'utf8')) }

function baseSpec() {
  const spec = baselineSpec()
  const byDesig = (d) => spec.parts.find((p) => p.desig === d)
  byDesig('U1').requirement = '3.3V 1A LDO'
  byDesig('U2').requirement = '1.8V 500mA LDO，带 EN 脚'
  byDesig('U3').requirement = 'USB 转串口桥（保留）'
  for (const d of ['CIN', 'C2', 'C3']) byDesig(d).requirement = '10uF 去耦电容'
  // C1（3V3 去耦）改成 1uF：库内 C106858 与 C15849 都是 1uF，形成 2 个候选
  const c1 = byDesig('C1')
  c1.requirement = '1uF 去耦电容'
  c1.lcsc = 'C106858'
  c1.part_number = 'CC0603KRX7R8BB105'
  c1.footprint = 'C0603'
  c1.params = {
    capacitance: { value: 1e-6, unit: 'F' },
    voltage_rating: { value: 25, unit: 'V' },
  }
  return spec
}

function makeInput(spec, opts = {}) {
  return {
    spec,
    specVersion: 'v1',
    specPath: 'board/spec/v1.json',
    files: {
      spec: 'board/spec/v1.json',
      s4: 'board/project/s4-report.json',
      s5: 'board/route/s5-report.json',
      routes: 'board/route/routes.json',
      prices: 'data/prices/cny-latest.json',
      fab: 'data/fab/capability.json',
      pcbPrice: 'data/fab/pcb-price.json',
      partsDir: 'data/parts',
    },
    libRecords: opts.lib || libWithCurves(),
    prices: { ok: true, value: realPrices() },
    fab: { ok: true, value: realFab() },
    pcbPrice: { ok: true, value: realPcbPrice() },
    s4: { ok: true, value: baselineS4() },
    s5: { ok: true, value: baselineS5() },
    routes: { ok: true, value: baselineRoutes() },
    options: opts.options || {},
  }
}

test('search 1: 最小成本解 — 候选全部过六道闸门时取 G4.bom 成本最低者', () => {
  assert.equal(parseRequirement('1uF 3V3 去耦（1V8 LDO 输入旁路）').kind, 'capacitor')
  assert.equal(parseRequirement('3.3V 1A LDO，全温精度满足 G3').kind, 'ldo')
  assert.equal(parseRequirement('5V 电源输入排针 1×4').kind, 'header')

  const spec = baseSpec()
  const res = searchSolutions(makeInput(spec))
  assert.equal(res.status, 'solved')
  // 组合数随器件库增长（K3 入库每多一颗同规格件就变）：2026-12-22 多 C2868686（TLV75518PDRVR，
  // 1.8V/500mA 带 EN）→ U2 槽 2 候选；2026-12-26 多 C22380050（10uF）→ CIN/C2/C3 各 2 候选。
  // 所以组合数按槽位候选数推导，不钉死总数；被剪/幸存仍与「U2=C2868686 缺额定值在 G2 undetermined」一致。
  const slotProduct = res.slots.reduce((n, s) => n * s.candidates.length, 1)
  assert.equal(slotProduct, 32, 'U1 1 × U2 2 × U3 1 × CIN 2 × C1 2 × C2 2 × C3 2')
  assert.equal(res.combinations.total, slotProduct)
  assert.equal(res.combinations.evaluated, slotProduct)
  assert.equal(res.solution_count, slotProduct / 2, 'U2=C2868686 的组合全在 G2 undetermined 被剪')
  assert.equal(res.pruning.total, slotProduct / 2)
  assert.equal(res.pruning.by_gate.G2, slotProduct / 2)
  assert.equal(res.solution.assignment.C1, 'C15849')
  assert.equal(res.survivors[0].assignment.C1, 'C15849')
  assert.equal(res.survivors[1].assignment.C1, 'C106858')
  // C15849 (1uF/50V, 0.0529 @qty1) 比 C106858 (1uF/25V, 0.1103) 便宜
  assert.ok(res.survivors[0].cost_cny < res.survivors[1].cost_cny)
  assert.equal(res.solution.cost_cny, res.survivors[0].cost_cny)
  // 合计 = BOM（C6186 1.2297 + C2877863 1.2379 + C2977777 3.64 + F1 C3167176 2.67 + C15850×3 0.4047 + C15849 0.0529 = 9.2352）
  //      + 板面积成本（fixture 板 1000×800 mil = 5.16128 cm² × 0.04 CNY/cm² = 0.20645）= 6.77165
  assert.ok(Math.abs(res.solution.cost_cny - 9.4417) < 1e-4, 'cost=' + res.solution.cost_cny)
  assert.deepEqual(res.solution.changed_slots, [{ desig: 'C1', from: 'C106858', to: 'C15849' }])
  assert.equal(res.solution.gate_verdicts.G2, 'pass')
  assert.equal(res.solution.gate_verdicts.G4, 'pass')
  // 候选枚举：C1 槽两个 1uF 候选；U1 3.3V 1A 排除 500mA/200mA 的 LDO
  const c1Slot = res.slots.find((s) => s.desig === 'C1')
  assert.deepEqual(c1Slot.candidates.map((c) => c.lcsc), ['C106858', 'C15849'])
  const u1Slot = res.slots.find((s) => s.desig === 'U1')
  assert.deepEqual(u1Slot.candidates.map((c) => c.lcsc), ['C6186'])
  const u1Rejected = Object.fromEntries(u1Slot.rejected.map((r) => [r.lcsc, r.reason]))
  assert.match(u1Rejected.C404027, /输出电流 0\.5A < 要求 1A/)
  assert.match(u1Rejected.C2866134, /0\.2A < 要求 1A/)
  // 结果 JSON 可序列化
  assert.doesNotThrow(() => JSON.stringify(res))
})

test('search 2: G2 规则 B 剪枝 — 去耦有效容值不足时 G2.B.<DESIG>.<PIN> fail，原因带 item id 与读数', () => {
  const spec = baseSpec()
  const byDesig = (d) => spec.parts.find((p) => p.desig === d)
  for (const d of ['C1', 'C2']) {
    const p = byDesig(d)
    p.requirement = '20pF 去耦电容'
    p.lcsc = 'C105621'
    p.part_number = 'CC0603JRNPO9BN200'
    p.footprint = 'C0603'
    p.params = { capacitance: { value: 20e-12, unit: 'F' }, voltage_rating: { value: 50, unit: 'V' } }
  }
  const res = searchSolutions(makeInput(spec))
  assert.equal(res.status, 'empty')
  // 组合数按槽位候选数推导（库增长会变）：U2 2 候选 × C3 2 候选（C1/C2 固定 20pF 单候选）→ 8，全在 G2 被剪
  const slotProduct = res.slots.reduce((n, s) => n * s.candidates.length, 1)
  assert.equal(slotProduct, 8, 'U1 1 × U2 2 × U3 1 × CIN 1 × C1 1 × C2 1 × C3 2')
  assert.equal(res.combinations.total, slotProduct)
  assert.equal(res.solution, null)
  assert.equal(res.solution_count, 0)
  assert.equal(res.pruning.total, slotProduct)
  assert.equal(res.pruning.by_gate.G1, 0)
  assert.equal(res.pruning.by_gate.G2, slotProduct)
  assert.equal(res.pruning.by_gate.G3, 0)
  const d = res.pruning.details[0]
  assert.equal(d.gate, 'G2')
  const bad = d.items.find((it) => it.id === 'G2.B.U1.VOUT')
  assert.ok(bad, 'missing G2.B.U1.VOUT in ' + JSON.stringify(d.items.map((x) => x.id)))
  assert.equal(bad.verdict, 'fail')
  assert.equal(bad.measured.required_f, 1e-7)
  // 2 颗 20pF × ratio(3.33V≈0.899) ≈ 3.6e-11 F；G2 用 round(...,10) 记录，量级小于 1e-10 时读数为 0
  assert.equal(bad.measured.known_effective_f, 0)
  assert.equal(bad.measured.count, 2)
  assert.equal(bad.measured.net, '3V3')
  assert.ok(bad.measured.caps.every((c) => c.effective_f === 0 && c.nominal_f === 2e-11 && c.ratio < 1))
  assert.ok(d.items.some((it) => it.id === 'G2.B.U2.IN' && it.verdict === 'fail'))
})

test('search 3: G4 超预算剪枝 — G4.bom fail，剪枝发生在 G4 且带成本读数', () => {
  const spec = baseSpec()
  spec.acceptance.G4.bom_total_max = 0.5
  const res = searchSolutions(makeInput(spec))
  assert.equal(res.status, 'empty')
  assert.equal(res.solution, null)
  // 组合数按槽位候选数推导（库增长会变）：U2=C2868686 的一半在 G2 被剪，另一半在 G4 超预算被剪
  const slotProduct = res.slots.reduce((n, s) => n * s.candidates.length, 1)
  assert.equal(res.combinations.total, slotProduct)
  assert.equal(res.pruning.total, slotProduct)
  assert.equal(res.pruning.by_gate.G1, 0)
  assert.equal(res.pruning.by_gate.G2, slotProduct / 2)
  assert.equal(res.pruning.by_gate.G3, 0)
  assert.equal(res.pruning.by_gate.G4, slotProduct / 2)
  for (const d of res.pruning.details.filter((x) => x.gate === 'G4')) {
    assert.equal(d.gate, 'G4')
    const bom = d.items.find((it) => it.id === 'G4.bom')
    assert.ok(bom, 'missing G4.bom')
    assert.equal(bom.verdict, 'fail')
    assert.equal(bom.measured.bom_total_max, 0.5)
    assert.ok(bom.measured.total_cny > 0.5)
    assert.equal(d.cost_cny, bom.measured.total_cny)
  }
})

test('search 4: 全剪空 — 缺 DC-Bias 曲线使 G2 undetermined 全剪；无候选槽位直接空', () => {
  // (a) 库内电容无 dc_bias_curve（夹具剥掉曲线）：G2.B 未知 → undetermined → 全部剪掉
  const spec = baseSpec()
  const res = searchSolutions(makeInput(spec, { lib: libWithoutCurves() }))
  assert.equal(res.status, 'empty')
  assert.equal(res.solution, null)
  assert.equal(res.solution_count, 0)
  // 组合数按槽位候选数推导（库增长会变）：全部组合都在 G2 被剪（电容无 DC-Bias 曲线 → undetermined）
  const slotProduct = res.slots.reduce((n, s) => n * s.candidates.length, 1)
  assert.equal(res.combinations.total, slotProduct)
  assert.equal(res.pruning.total, slotProduct)
  assert.equal(res.pruning.by_gate.G1, 0)
  assert.equal(res.pruning.by_gate.G2, slotProduct)
  const d = res.pruning.details[0]
  assert.equal(d.gate, 'G2')
  const unk = d.items.find((it) => it.id === 'G2.B.U1.VIN')
  assert.ok(unk, 'missing G2.B.U1.VIN')
  assert.equal(unk.verdict, 'undetermined')
  assert.ok(unk.measured.caps.some((c) => c.effective_f === null && /dc_bias_curve/.test(c.reason)))

  // (b) 没有任何候选的槽位 → 组合数为 0，直接 empty
  const spec2 = baseSpec()
  const c1 = spec2.parts.find((p) => p.desig === 'C1')
  c1.lcsc = null
  c1.requirement = '999uF 去耦电容'
  const res2 = searchSolutions(makeInput(spec2))
  assert.equal(res2.status, 'empty')
  assert.equal(res2.combinations.total, 0)
  assert.equal(res2.solution, null)
  assert.match(res2.status_reason, /C1/)
  const slot = res2.slots.find((s) => s.desig === 'C1')
  assert.equal(slot.candidates.length, 0)
})

test('search 5: 确定性 — 重复调用、库记录倒序结果一致，输入 spec 不被修改', () => {
  const spec = baseSpec()
  const snapshot = JSON.stringify(spec)
  const input = makeInput(spec)
  const a = searchSolutions(input)
  const b = searchSolutions(makeInput(spec))
  assert.deepEqual(a, b)
  assert.equal(JSON.stringify(a), JSON.stringify(b))
  // 输入 spec 与库记录没有被改动
  assert.equal(JSON.stringify(spec), snapshot)
  // 库记录顺序打乱 → 结果一致（候选按 lcsc 排序）
  const reversed = [...libWithCurves()].reverse()
  const c = searchSolutions(makeInput(spec, { lib: reversed }))
  assert.deepEqual(c, a)
  // 候选顺序稳定（lcsc 升序）；幸存解按成本升序（C15849 比 C106858 便宜，故排第一）
  assert.equal(a.slots.find((s) => s.desig === 'C1').candidates[0].lcsc, 'C106858')
  assert.equal(a.survivors[0].assignment_key, 'U1=C6186;U2=C2877863;U3=C2977777;F1=C3167176;CIN=C15850;C1=C15849;C2=C15850;C3=C15850')
  assert.equal(a.survivors[1].assignment_key, 'U1=C6186;U2=C2877863;U3=C2977777;F1=C3167176;CIN=C15850;C1=C106858;C2=C15850;C3=C15850')
  // 枚举函数本身也确定
  const e1 = enumerateCandidates(spec, libWithCurves())
  const e2 = enumerateCandidates(spec, [...libWithCurves()].reverse())
  assert.deepEqual(e1, e2)
})
