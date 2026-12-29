import { test } from 'node:test'
import assert from 'node:assert/strict'

import { kyivTime as K } from '../js/time.js'
import { fmtTemp } from '../js/format.js'
import { nearest, tempRuns, tempScale, tempWindow } from '../js/render/temperature.js'
import { renderCards } from '../js/render/cards.js'
const S = 1800, T = K(2026, 12, 29, 12)
test('one decimal always, with the locale\'s separator', () => {
  assert.equal(fmtTemp(17.9, 'en'), '17.9°'); assert.equal(fmtTemp(18, 'uk'), '18,0°'); assert.equal(fmtTemp(-2, 'en'), '-2.0°')
})
test('the line breaks where readings stop, not at half-hour jitter', () => {
  const p = [[T, 18], [T + S + 45, 18.2], [T + 2 * S, 18.4], [T + 6 * S, 17], [T + 7 * S, 17.5]]
  assert.deepEqual(tempRuns(p).map(r => r.length), [3, 2]); assert.deepEqual(tempRuns([]), [])
})
test('the scale is even degrees around the readings and never empty', () => {
  assert.deepEqual(tempScale([[T, 15.6], [T, 20.7]]), { lo: 14, hi: 22 }); assert.deepEqual(tempScale([[T, 18]]), { lo: 18, hi: 20 })
  assert.deepEqual(tempScale([[T, -3.1], [T, 1.2]]), { lo: -4, hi: 2 })
})
test('24 hours end on a whole hour; days start at Kyiv midnight, also across the 25-hour day', () => {
  const now = K(2026, 12, 29, 21, 21), day = tempWindow('24h', now, 'en')
  assert.equal(day.b, K(2026, 12, 29, 22)); assert.equal(day.a, K(2026, 12, 28, 22)); assert.deepEqual(day.ticks.slice(0, 2), ['22:00', '01:00'])
  const week = tempWindow('7d', now, 'en')
  assert.equal(week.a, K(2026, 12, 23)); assert.equal(week.b, K(2026, 12, 30)); assert.deepEqual(week.ticks, ['Wed 23', 'Thu 24', 'Fri 25', 'Sat 26', 'Sun 27', 'Mon 28', 'Today'])
  const month = tempWindow('30d', K(2026, 11, 3, 10), 'en')
  assert.equal(month.a, K(2026, 10, 5)); assert.equal(month.ticks.length, 6); assert.equal(month.ticks[0], '5 Oct')
})
test('the tooltip reads the nearest reading and stays silent inside a gap', () => {
  const p = [[T, 18], [T + S, 18.5], [T + 10 * S, 17]]
  assert.deepEqual(nearest(p, T + 1000), [T + S, 18.5]); assert.equal(nearest(p, T + 5 * S), null)
})
test('a card shows the temperature as current, or with its time once it is old', () => {
  globalThis.document = { createElement: () => ({ style: { setProperty() {} }, dataset: {}, kids: [], setAttribute() {}, append(...k) { this.kids.push(...k) } }), getElementById: () => ({ content: { querySelector: () => ({ cloneNode: () => ({}) }) } }) }
  const card = temp => {
    let c; const d = { id: 'rayduzhna', name: { en: 'Rayduzhna 71' }, state: 'on', since: T - 3600, flags: [], today: [], temp }
    renderCards({ replaceChildren: x => { c = x } }, { lang: 'en', now: T, ev: null, status: { day: { start: K(2026, 12, 29), end: K(2026, 12, 30) }, devices: [d] } })
    const el = c.kids.find(k => k.className === 'tnow'); return el && [el.kids[0], el.kids[1].kids[0]]
  }
  assert.deepEqual(card({ c: 17.9, at: T - 20 }), ['17.9°C', 'inside, now']); assert.deepEqual(card({ c: 17.9, at: T - 7200 }), ['17.9°C', '10:00'])
  assert.equal(card(null), undefined); assert.equal(card(undefined), undefined)
})
