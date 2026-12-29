// Temperature: the history from the apartment's sensor over 24 hours, 7 or 30 days, with power cuts shaded.
import { t } from '../i18n.js'
import { kyivParts, lastDays, periodBounds } from '../time.js'
import { fmtDate, fmtTemp, fmtTime, fmtWeekday, stamp } from '../format.js'
import { segments } from '../stats.js'
import { h } from './header.js'

/** @typedef {[at: number, c: number]} Point */

const BREAK = 1920 // readings are half an hour apart, give or take a heartbeat; anything longer is a gap

/** Stretches of readings without a gap. @param {Point[]} points @returns {Point[][]} */
export function tempRuns(points) {
  const runs = []
  points.forEach((p, i) => { if (i && p[0] - points[i - 1][0] <= BREAK) runs.at(-1).push(p); else runs.push([p]) })
  return runs
}

/** Even whole degrees around every reading. @param {Point[]} points at least one */
export function tempScale(points) {
  const cs = points.map(p => p[1]), lo = Math.floor(Math.min(...cs) / 2) * 2
  return { lo, hi: Math.max(lo + 2, Math.ceil(Math.max(...cs) / 2) * 2) }
}

/** The time axis [a, b) and its evenly spaced labels. @param {'24h' | '7d' | '30d'} range */
export function tempWindow(range, now, lang) {
  if (range === '24h') {
    const b = Math.ceil(now / 3600) * 3600, a = b - 86400
    return { a, b, ticks: Array.from({ length: 8 }, (_, i) => fmtTime(a + i * 10800)) }
  }
  const days = lastDays(now, range === '30d' ? 30 : 7), b = periodBounds('day', now).end
  return { a: days[0], b, ticks: range === '30d' ? days.filter((_, i) => i % 5 === 0).map(d => fmtDate(d, lang))
    : days.map((d, i) => i === 6 ? t(lang, 'today') : `${fmtWeekday(d, lang)} ${kyivParts(d).d}`) }
}

/** The reading closest to ts, or null inside a gap. @param {Point[]} points at least one @returns {Point | null} */
export function nearest(points, ts) {
  const p = points.reduce((x, y) => Math.abs(y[0] - ts) < Math.abs(x[0] - ts) ? y : x)
  return Math.abs(p[0] - ts) <= BREAK ? p : null
}

const NS = 'http://www.w3.org/2000/svg'
function line(cls, d) {
  const svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path')
  for (const [k, v] of Object.entries({ class: cls, viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' })) svg.setAttribute(k, v)
  path.setAttribute('d', d)
  svg.append(path)
  return svg
}

/** @param {Point[]} points inside [a, b), at least one @param {import('../stats.js').Seg[]} segs */
function plot(points, segs, a, b, v, name) {
  const { lo, hi } = tempScale(points), x = ts => (ts - a) / (b - a) * 100, y = c => (hi - c) / (hi - lo) * 100
  const at = ([ts, c]) => `${x(ts).toFixed(2)} ${y(c).toFixed(2)}`, runs = tempRuns(points), last = points.at(-1), cs = points.map(p => p[1])
  const grid = []
  for (let c = lo, step = hi - lo > 10 ? 4 : 2; c <= hi; c += step) grid.push(h('div', { className: 'gl', style: { bottom: `${100 - y(c)}%` } }, h('span', null, `${c}°`)))
  const hit = h('div', { className: 'thit', role: 'img', 'aria-label': `${name} · ${fmtTemp(Math.min(...cs), v.lang)} – ${fmtTemp(Math.max(...cs), v.lang)}` })
  const read = e => {
    const r = hit.getBoundingClientRect(), p = nearest(points, a + (e.clientX - r.left) / r.width * (b - a))
    if (p) hit.dataset.tip = `${stamp(p[0], v.now, v.lang)} · ${fmtTemp(p[1], v.lang)}`; else delete hit.dataset.tip
  }
  // runs before the shared tooltip, which listens on the page root
  hit.addEventListener('pointermove', read)
  hit.addEventListener('pointerdown', read)
  return h('div', { className: 'plot tplot' }, ...grid,
    ...segs.filter(s => s.kind === 'power_off' || s.kind === 'no_signal').map(s => h('i', { className: 'tcut', style: { left: `${x(s.start)}%`, width: `${x(s.end) - x(s.start)}%` } })),
    line('tgap', runs.slice(1).map((r, i) => `M${at(runs[i].at(-1))}L${at(r[0])}`).join('')),
    // a lone reading still gets a dot: a zero-length line with round caps
    line('tline', runs.map(r => 'M' + [r[0], ...r].map(at).join('L')).join('')),
    h('i', { className: 'tdot', style: { left: `${x(last[0])}%`, top: `${y(last[1])}%` } }), hit)
}

/** @param {HTMLElement} section `#temp` @param {import('../app.js').View} v */
export function renderTemperature(section, v) {
  // shortcut: draws one apartment, the only one with a sensor; draw a panel per device once a second sensor exists
  const d = v.temp?.devices.find(x => x.points.length)
  section.hidden = !d || !v.ev
  if (section.hidden) return
  for (const b of section.querySelectorAll('[data-r]')) {
    b.classList.toggle('on', b.dataset.r === v.range); b.setAttribute('aria-checked', String(b.dataset.r === v.range))
  }
  const { a, b, ticks } = tempWindow(v.range, v.now, v.lang), points = d.points.filter(p => p[0] >= a), name = v.ev.devices.find(x => x.id === d.id).name[v.lang]
  section.querySelector('.sub').textContent = name
  section.querySelector('.panel').replaceChildren(...(points.length
    ? [plot(points, segments(v.ev, d.id, a, b), a, b, v, name), h('div', { className: 'tx' }, ...ticks.map(x => h('span', null, x)))]
    : [t(v.lang, 'no_data')]))
}
