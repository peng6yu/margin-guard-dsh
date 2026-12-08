/**
 * The S2 spec and S0 design-session shapes.
 *
 * Field names are copied verbatim from the locked-in domain spec
 * (docs/方案确定阶段.md §4 and docs/S2-锁定内容标准.md §3) — they are the
 * contract the validator, the UI and the hashes all agree on. Do not rename.
 */

export const SCHEMA_VERSION = '1.0'

/** Every value carries where it came from; this enum is the whole point. */
export const SOURCES = [
  'user_stated',
  'user_confirmed',
  'model_derived',
  'library',
  'datasheet',
  'cli_library',
  'unresolved',
]

/** Device facts may only come from these. `model_derived` here is a hard error. */
export const DEVICE_FACT_SOURCES = new Set(['datasheet', 'cli_library'])

/** Fields excluded from the lock hash: volatile, or UI-only. */
export const HASH_EXCLUDED = new Set(['locked_at', 'locked_by', 'session_id'])

export function emptyGoal(raw = '') {
  return { raw, structured: { main_function: null, scene: null, unknowns: [] } }
}

export function emptySpec(goalRaw = '') {
  return {
    schema_version: SCHEMA_VERSION,
    spec: 'draft',
    origin: 'greenfield',
    goal: emptyGoal(goalRaw),
    architecture: [],
    power_tree: { rails: {}, constraints: [] },
    interfaces: [],
    blocks: { definitions: {}, instances: [] },
    parts: [],
    constraints: { board: null, cost: null, environment: null },
    acceptance: { G1: null, G2: null, G3: null, G4: null, G5: null, G6: null },
    unresolved: [],
    exclusions: [],
    risks: [],
    reverse_checked_at: null,
    revisions: [],
    quality: { completeness: null, traceability: null, assumptions_exposed: null },
  }
}

export function emptyDesignSession(id, origin = 'greenfield') {
  return {
    id,
    origin,
    goal: null,
    architecture: [],
    questions: [],
    decisions: [],
    revisions: [],
    experience_candidates: [],
  }
}

/** Read a dotted path (`power_tree.rails.3v3.order`). Missing segments yield undefined. */
export function getPath(object, path) {
  let node = object
  for (const key of path.split('.')) {
    if (node === null || typeof node !== 'object') return undefined
    node = node[key]
  }
  return node
}

/**
 * Write a dotted path, creating plain objects along the way.
 * Arrays are addressed by numeric segment. Returns the mutated root.
 */
export function setPath(object, path, value) {
  const keys = path.split('.')
  let node = object
  for (let i = 0; i < keys.length - 1; i += 1) {
    const key = keys[i]
    if (node[key] === undefined || node[key] === null || typeof node[key] !== 'object') {
      node[key] = /^\d+$/.test(keys[i + 1]) ? [] : {}
    }
    node = node[key]
  }
  node[keys[keys.length - 1]] = value
  return object
}

/** Every `part.params` entry, flattened, with the path a message can point at. */
export function* iterPartParams(spec) {
  for (const part of spec.parts ?? []) {
    for (const [name, param] of Object.entries(part.params ?? {})) {
      yield { part, name, param, path: `parts.${part.desig}.params.${name}` }
    }
  }
}

/** The four provenance fields that make a device fact traceable. */
export function detailIsComplete(detail) {
  if (detail === null || detail === undefined) return false
  return ['doc', 'page', 'table', 'excerpt'].every(
    key => detail[key] !== null && detail[key] !== undefined && String(detail[key]).trim() !== '',
  )
}

export function isSource(value) {
  return SOURCES.includes(value)
}
