import { basename } from 'node:path'

/**
 * Price snapshots are a separate source class from device facts.
 *
 * A model may reason about a budget, but a unit price must come from a fetched
 * snapshot with a date. The snapshot id is what the lock manifest pins.
 */
export function priceSnapshot(record) {
  const currency = String(record?.currency ?? 'CNY').toLowerCase()
  const date = record?.fetched_at ?? 'unknown'
  return `prices/${currency}@${date}`
}

export function priceFor(record, lcsc, qty = 1) {
  const part = record?.parts?.[lcsc]
  if (!part) {
    return { ok: false, error: `unknown part ${lcsc}`, known: Object.keys(record?.parts ?? {}) }
  }
  const ladder = Array.isArray(part.ladder) ? part.ladder : []
  const tier = ladder.find(item =>
    qty >= item.from && (item.to === null || item.to === undefined || qty <= item.to)) ?? ladder[0]
  if (!tier) return { ok: false, error: `no price ladder for ${lcsc}` }
  const stock = Number(part.stock)
  return {
    ok: true,
    lcsc,
    model: part.model ?? null,
    package: part.package ?? null,
    price_cny: tier.cny,
    tier: { from: tier.from, to: tier.to },
    stock: Number.isFinite(stock) ? stock : null,
    currency: record.currency ?? 'CNY',
    fetched_at: record.fetched_at ?? null,
    snapshot: priceSnapshot(record),
  }
}

/** The id a datasheet parameter pins: one per PDF file and fetch date. */
export function datasheetSnapshotId(file, date) {
  return `datasheets/${basename(String(file)).replace(/\.pdf$/i, '')}@${date}`
}
