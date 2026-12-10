import assert from 'node:assert/strict'
import test from 'node:test'

import { datasheetSnapshotId, priceFor, priceSnapshot } from '../lib/domain/catalog.js'

const record = {
  currency: 'CNY',
  fetched_at: '2026-12-05',
  parts: {
    C1: {
      model: 'X',
      package: '0805',
      stock: '100',
      ladder: [
        { from: 20, to: 180, cny: 0.13 },
        { from: 200, to: 580, cny: 0.1 },
        { from: 20000, to: null, cny: 0.06 },
      ],
    },
  },
}

test('priceFor returns the matching ladder tier and snapshot', () => {
  assert.deepEqual(priceFor(record, 'C1', 1), {
    ok: true,
    lcsc: 'C1',
    model: 'X',
    package: '0805',
    price_cny: 0.13,
    tier: { from: 20, to: 180 },
    stock: 100,
    currency: 'CNY',
    fetched_at: '2026-12-05',
    snapshot: 'prices/cny@2026-12-05',
  })
  assert.equal(priceFor(record, 'C1', 200).price_cny, 0.1)
  assert.equal(priceFor(record, 'C1', 20000).price_cny, 0.06)
})

test('priceFor refuses an unknown part and never invents a price', () => {
  const result = priceFor(record, 'C404')
  assert.equal(result.ok, false)
  assert.match(result.error, /unknown part/)
  assert.deepEqual(result.known, ['C1'])
  assert.equal(result.price_cny, undefined)
})

test('priceFor refuses a part with no ladder', () => {
  const result = priceFor({ parts: { C2: { model: 'Y', ladder: [] } } }, 'C2')
  assert.equal(result.ok, false)
  assert.match(result.error, /no price ladder/)
})

test('priceSnapshot uses currency and fetch date', () => {
  assert.equal(priceSnapshot(record), 'prices/cny@2026-12-05')
  assert.equal(priceSnapshot({ currency: 'USD', fetched_at: '2026-01-02' }), 'prices/usd@2026-01-02')
})

test('datasheetSnapshotId strips path and extension', () => {
  assert.equal(
    datasheetSnapshotId('/tmp/TPS54360B.pdf', '2026-12-09'),
    'datasheets/TPS54360B@2026-12-09',
  )
})
