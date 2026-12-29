#!/usr/bin/env node
// Spec 模板校验（W6）：四份 data/templates/*.json 可解析、必需键齐全、板相关数组为空/null、无真实板数据；文档与 guidance 提示存在。
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const errors = []
const rows = []
function ok(cond, msg) { rows.push((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) errors.push(msg) }

const TEMPLATES = {
  'pi-dc': (j) => ok(j.pcb && j.pcb.power_integrity && j.pcb.power_integrity.enabled === false, 'pi-dc 有 pcb.power_integrity 骨架（enabled=false）'),
  'hs-interface': (j) => {
    ok(j.pcb && j.pcb.stackup && Array.isArray(j.pcb.stackup.layers) && j.pcb.stackup.layers.length === 6, 'hs-interface stackup 6 层骨架')
    ok(j.pcb && j.pcb.high_speed && Array.isArray(j.pcb.high_speed.pairs) && Array.isArray(j.pcb.high_speed.groups) && Array.isArray(j.pcb.high_speed.nets), 'hs-interface 有 pcb.high_speed {pairs,groups,nets}')
  },
  'precision-analog': (j) => ok(Array.isArray(j.analog_chains), 'precision-analog 有顶层 analog_chains 数组'),
  'power-electronics': (j) => {
    const ls = j.pcb && j.pcb.stackup && Array.isArray(j.pcb.stackup.layers) ? j.pcb.stackup.layers : []
    const outer = ls.filter((l) => l && (l.ordinal === 1 || l.ordinal === ls.length)).map((l) => l.copper_oz)
    const inner = ls.filter((l) => l && l.ordinal > 1 && l.ordinal < ls.length).map((l) => l.copper_oz)
    ok(ls.length === 6 && outer.every((x) => x === 2) && inner.every((x) => x === 1), 'power-electronics stackup 6 层 外层 2oz/内层 1oz')
    ok(j.pcb && j.pcb.power_integrity && j.pcb.power_integrity.enabled === false, 'power-electronics 有 pcb.power_integrity 骨架')
  },
}

for (const [name, extra] of Object.entries(TEMPLATES)) {
  const f = join(ROOT, 'data/templates', name + '.json')
  ok(existsSync(f), '模板存在 data/templates/' + name + '.json')
  if (!existsSync(f)) continue
  let j = null
  try { j = JSON.parse(readFileSync(f, 'utf8')) } catch (e) { ok(false, name + ' JSON 可解析：' + e.message); continue }
  ok(j && j.template === name, name + ' template=' + name)
  ok(j.schema_version === 1, name + ' schema_version=1')
  for (const k of ['constraints', 'acceptance', 'power_tree', 'blocks', 'interfaces', 'parts', 'nets', 'sheets', 'pcb']) ok(j[k] !== undefined, name + ' 含顶层键 ' + k)
  ok(Array.isArray(j.parts) && j.parts.length === 0, name + ' parts 为空（不含真实位号/器件）')
  ok(Array.isArray(j.nets) && j.nets.length === 0, name + ' nets 为空')
  ok(Array.isArray(j.interfaces) && j.interfaces.length === 0, name + ' interfaces 为空')
  ok(j.power_tree && typeof j.power_tree.rails === 'object' && Object.keys(j.power_tree.rails).length === 0, name + ' power_tree.rails 为空')
  const raw = JSON.stringify(j)
  ok(!/C\d{4,}/.test(raw), name + ' 不含 LCSC 料号（Cxxxx），不是真实板数据')
  ok(!/"desig"\s*:/.test(raw), name + ' 不含真实位号 desig 字段')
  extra(j)
}

ok(existsSync(join(ROOT, 'docs/设计/spec模板.md')), 'docs/设计/spec模板.md 存在')
const guide = readFileSync(join(ROOT, 'plugin/stage-s0s2/lib/domain/guidance.js'), 'utf8')
ok(guide.includes('data/templates/'), 'S1 guidance 提示 data/templates 模板目录')

console.log(rows.join('\n'))
console.log('\n' + (errors.length ? 'FAIL: ' + errors.length + ' 项' : 'OK: spec 模板校验全部通过') + ' (' + rows.length + ' 项)')
process.exit(errors.length ? 1 : 0)
