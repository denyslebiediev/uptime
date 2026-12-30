import { devices } from './config'
import { derive, live } from './derive'
import { kyivTime } from './kyiv'
import { GAP, type Span } from './model'
import { spansQuery } from './read'

const DEVICE = 'rayduzhna'

// same style as the site's fmtDuration: "2 год 05 хв"
const dur = (sec: number) => {
  if (sec < 60) return 'менше хвилини'
  const m = Math.floor(sec / 60), h = Math.floor(m / 60)
  return h ? `${h} год ${String(m % 60).padStart(2, '0')} хв` : `${m} хв`
}
const lasted = (start: number, end: number) => `${dur(end - start)} (${kyivTime(start)}–${kyivTime(end)})`

// what the outage that began at `since` turned out to be; only known once the device is back
function backText(name: string, spans: Span[], since: number, now: number): string {
  const seen = spans.at(-1)!.first_seen
  const past = derive(spans, now).filter(iv => iv.start >= since)
  const cuts = past.filter(iv => iv.kind === 'power_off')
  if (cuts.length) {
    const end = cuts.at(-1)!.end!
    return `🟢 ${name}: світло є з ${kyivTime(end)}. Не було ${lasted(cuts[0].start, end)}.`
  }
  if (past.some(iv => iv.kind === 'device_off')) return `🟢 ${name}: пристрій знову на зв'язку з ${kyivTime(seen)}.`
  return `🟢 ${name}: знову на зв'язку з ${kyivTime(seen)}. Світло не зникало, інтернету не було ${lasted(since, seen)}.`
}

async function send(env: Env, text: string): Promise<void> {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw new Error(`Telegram ${res.status}: ${await res.text()}`)
}

// Runs from cron and after every heartbeat. The row changes before the send, so overlapping runs send once; a failed send puts it back for the next run.
// Returns the second at which the device would count as silent, or null when it is not on.
export async function notify(env: Env, now: number): Promise<number | null> {
  const add = (at: number) => env.DB.prepare('INSERT OR IGNORE INTO offline_notice (device, since) VALUES (?1, ?2)').bind(DEVICE, at).run()
  const remove = () => env.DB.prepare('DELETE FROM offline_notice WHERE device = ?1').bind(DEVICE).run()
  const notice = await env.DB.prepare('SELECT since FROM offline_notice WHERE device = ?1').bind(DEVICE).first<{ since: number }>()
  const { results: spans } = await spansQuery(env.DB, DEVICE, notice?.since ?? now).all<Span>()
  const { state, since, seen } = live(spans, now)
  const name = devices(env).find(d => d.id === DEVICE)!.name.uk
  if (state === 'on' && notice) {
    if ((await remove()).meta.changes) await send(env, backText(name, spans, notice.since, now)).catch(async e => { await add(notice.since); throw e })
  } else if ((state === 'no_signal' || state === 'device_off') && !notice) {
    const at = kyivTime(since!)
    const text = state === 'device_off' ? `⚪️ ${name}: пристрій вимкнено вручну о ${at}.` : `🔴 ${name}: немає зв'язку з ${at}. Ймовірно, немає світла.`
    if ((await add(since!)).meta.changes) await send(env, text).catch(async e => { await remove(); throw e })
  }
  return state === 'on' ? seen! + GAP + 1 : null
}
