import { devices } from './config'
import { derive, live } from './derive'
import { kyivTime } from './kyiv'
import type { Span } from './model'
import { spansQuery } from './read'

const DEVICE = 'rayduzhna'

// same style as the site's fmtDuration: "2 год 05 хв"
const dur = (sec: number) => {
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

// Runs every minute. The row changes only after Telegram accepts the message, so a failed send is retried on the next run.
export async function notify(env: Env, now: number): Promise<void> {
  const notice = await env.DB.prepare('SELECT since FROM offline_notice WHERE device = ?1').bind(DEVICE).first<{ since: number }>()
  const { results: spans } = await spansQuery(env.DB, DEVICE, notice?.since ?? now).all<Span>()
  const { state, since } = live(spans, now)
  const name = devices(env).find(d => d.id === DEVICE)!.name.uk
  if (state === 'on' && notice) {
    await send(env, backText(name, spans, notice.since, now))
    await env.DB.prepare('DELETE FROM offline_notice WHERE device = ?1').bind(DEVICE).run()
  } else if ((state === 'no_signal' || state === 'device_off') && !notice) {
    const at = kyivTime(since!)
    await send(env, state === 'device_off' ? `⚪️ ${name}: пристрій вимкнено вручну о ${at}.` : `🔴 ${name}: немає зв'язку з ${at}. Ймовірно, немає світла.`)
    await env.DB.prepare('INSERT INTO offline_notice (device, since) VALUES (?1, ?2)').bind(DEVICE, since).run()
  }
}
