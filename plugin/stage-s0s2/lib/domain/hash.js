/**
 * Canonical JSON hashing for locked specs (docs/版本管理.md §4).
 *
 * The algorithm is fixed on purpose: if two runs hash the same content
 * differently, a lock stops meaning anything. We mirror Python's
 * `json.dumps(sort_keys=True, separators=(',', ':'), allow_nan=False)`.
 */
import { createHash } from 'node:crypto'

/** Keys that never enter the hash: volatile or UI-only. */
const VOLATILE_KEYS = new Set([
  'locked_at',
  'locked_by',
  'session_id',
  'ui_state',
  'ui',
  'ui_status',
  'selected',
])

const ORIGIN_MARKERS = new Set(['greenfield', 'imported', 'continued'])

function stripVolatile(node) {
  if (Array.isArray(node)) return node.map(stripVolatile)
  if (node === null || typeof node !== 'object') return node
  const out = {}
  for (const [key, value] of Object.entries(node)) {
    if (VOLATILE_KEYS.has(key)) continue
    out[key] = stripVolatile(value)
  }
  return out
}

/** An origin object contributes only its marker; paths live in the manifest. */
function normaliseOrigin(payload) {
  const origin = payload.origin
  if (origin !== null && typeof origin === 'object') {
    const marker = origin.kind ?? origin.type ?? origin.mode
    payload.origin = ORIGIN_MARKERS.has(marker) ? marker : 'imported'
  }
}

export function canonicalPayload(spec) {
  const payload = stripVolatile(spec)
  if (payload !== null && typeof payload === 'object' && !Array.isArray(payload)) {
    normaliseOrigin(payload)
  }
  return payload
}

/** JSON with recursively sorted keys and no whitespace. */
export function canonicalJson(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  switch (typeof value) {
    case 'number':
      if (!Number.isFinite(value)) throw new Error('canonical json: non-finite number')
      return JSON.stringify(value)
    case 'string':
    case 'boolean':
      return JSON.stringify(value)
    case 'object': {
      const keys = Object.keys(value).sort()
      return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
    }
    default:
      throw new Error(`canonical json: unsupported value of type ${typeof value}`)
  }
}

/** 16 hex characters — the content fingerprint recorded in a lock manifest. */
export function specHash(spec) {
  return createHash('sha256').update(canonicalJson(canonicalPayload(spec)), 'utf8').digest('hex').slice(0, 16)
}

/**
 * Content identity without the version label.
 *
 * `spec` carries `vN` in a locked snapshot, so two locks of identical content
 * would hash differently. This key answers "did anything except the version
 * number change?", which is what a re-lock after a confirmed change needs to know.
 */
export function contentKey(spec) {
  const payload = canonicalPayload(spec)
  delete payload.spec
  return canonicalJson(payload)
}

/** Full 64-hex SHA-256, used by the append-only audit chain. */
export function sha256Hex(value) {
  const text = typeof value === 'string' ? value : canonicalJson(value)
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Full content hash without the version label, for before/after patch checks. */
export function specContentHash(spec) {
  return sha256Hex(contentKey(spec))
}
