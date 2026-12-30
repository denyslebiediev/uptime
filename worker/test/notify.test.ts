import { createExecutionContext, createScheduledController, waitOnExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import worker from '../src/index'
import { GAP, type Span } from '../src/model'
import { notify } from '../src/notify'

// 14:00 in Kyiv
const T = Date.UTC(2026, 10, 3, 12) / 1000
const put = (s: Partial<Span> = {}, device = 'rayduzhna') => {
  const { boot_id, boot_at, first_seen, last_seen, alive_until, shutdown } = { boot_id: 'a', boot_at: T - 3600, first_seen: T - 3570, last_seen: T, alive_until: null, shutdown: 'none', ...s }
  return env.DB.prepare('INSERT INTO span (device, boot_id, boot_at, first_seen, last_seen, alive_until, shutdown) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
    .bind(device, boot_id, boot_at, first_seen, last_seen, alive_until, shutdown).run()
}
// the beat that brings the device back at T + 7860 (16:11), powered since T + 7800 (16:10)
const back = (s: Partial<Span> = {}) => put({ boot_id: 'b', boot_at: T + 7800, first_seen: T + 7860, last_seen: T + 7860, ...s })

const telegram = vi.fn<typeof fetch>()
const texts = () => telegram.mock.calls.map(([, init]) => JSON.parse(init!.body as string).text)
beforeEach(() => {
  telegram.mockReset().mockImplementation(async () => Response.json({ ok: true }))
  vi.stubGlobal('fetch', telegram)
})
afterEach(() => vi.unstubAllGlobals())

const CUT = "🔴 Райдужна 71: немає зв'язку з 14:00. Ймовірно, немає світла."

it('says nothing while the device is on, or has never been seen', async () => {
  await notify(env, T)
  await put()
  await notify(env, T + 75)
  expect(telegram).not.toHaveBeenCalled()
})
it('announces a lost signal once, to the configured chat', async () => {
  await put()
  await notify(env, T + 76)
  await notify(env, T + 181)
  expect(texts()).toEqual([CUT])
  const [url, init] = telegram.mock.calls[0]
  expect(url).toBe('https://api.telegram.org/bottest-bot/sendMessage')
  expect(JSON.parse(init!.body as string).chat_id).toBe('42')
})
it('announces the end of a power cut once, with its length', async () => {
  await put()
  await notify(env, T + 76)
  await back()
  await notify(env, T + 7870)
  await notify(env, T + 7930)
  expect(texts()).toEqual([CUT, '🟢 Райдужна 71: світло є з 16:10. Не було 2 год 10 хв (14:00–16:10).'])
})
it('never calls a real cut 0 minutes long', async () => {
  await put()
  await notify(env, T + 76)
  await back({ boot_at: T + 33, first_seen: T + 95, last_seen: T + 95 })
  await notify(env, T + 96)
  expect(texts()[1]).toBe('🟢 Райдужна 71: світло є з 14:00. Не було менше хвилини (14:00–14:00).')
})
it('says the power stayed on when only the internet was down', async () => {
  await put()
  await notify(env, T + 76)
  await back({ boot_id: 'a', boot_at: T - 3600, first_seen: T + 2160, last_seen: T + 2160 })
  await notify(env, T + 2170)
  expect(texts()[1]).toBe("🟢 Райдужна 71: знову на зв'язку з 14:36. Світло не зникало, інтернету не було 36 хв (14:00–14:36).")
})
it('counts only the powerless part when the internet died first', async () => {
  await put()
  await notify(env, T + 76)
  await env.DB.prepare('UPDATE span SET alive_until = ?1').bind(T + 600).run()
  await back()
  await notify(env, T + 7870)
  expect(texts()[1]).toBe('🟢 Райдужна 71: світло є з 16:10. Не було 2 год 00 хв (14:10–16:10).')
})
it('never calls a deliberate switch-off a power cut', async () => {
  await put({ shutdown: 'poweroff' })
  await notify(env, T + 76)
  await back()
  await notify(env, T + 7870)
  expect(texts()).toEqual(['⚪️ Райдужна 71: пристрій вимкнено вручну о 14:00.', "🟢 Райдужна 71: пристрій знову на зв'язку з 16:11."])
})
it('stays silent through a planned reboot', async () => {
  await put({ shutdown: 'reboot' })
  await notify(env, T + 76)
  await back({ boot_at: T + 140, first_seen: T + 200, last_seen: T + 200 })
  await notify(env, T + 210)
  expect(telegram).not.toHaveBeenCalled()
})
it('announces the next cut after a finished one', async () => {
  await put()
  await notify(env, T + 76)
  await back()
  await notify(env, T + 7870)
  await notify(env, T + 7860 + 76)
  expect(texts()[2]).toBe("🔴 Райдужна 71: немає зв'язку з 16:11. Ймовірно, немає світла.")
})
it('retries both messages until Telegram accepts them', async () => {
  const down = async () => new Response('{"ok":false,"description":"Too Many Requests"}', { status: 429 })
  await put()
  telegram.mockImplementationOnce(down)
  await expect(notify(env, T + 76)).rejects.toThrow('Telegram 429')
  await notify(env, T + 181)
  await back()
  telegram.mockImplementationOnce(down)
  await expect(notify(env, T + 7870)).rejects.toThrow('Telegram 429')
  await notify(env, T + 7930)
  expect(texts().map(t => t.slice(0, 2))).toEqual(['🔴', '🔴', '🟢', '🟢'])
})
it('sends each message once when two runs overlap', async () => {
  await put()
  await Promise.all([notify(env, T + 76), notify(env, T + 76)])
  await back()
  await Promise.all([notify(env, T + 7870), notify(env, T + 7870)])
  expect(texts().map(t => t.slice(0, 2))).toEqual(['🔴', '🟢'])
})
it('sends nothing while the notice cannot be saved', async () => {
  await put()
  await env.DB.prepare("CREATE TRIGGER refuse BEFORE INSERT ON offline_notice BEGIN SELECT RAISE(ABORT, 'refused'); END").run()
  try { await expect(notify(env, T + 76)).rejects.toThrow('refused') } finally { await env.DB.prepare('DROP TRIGGER refuse').run() }
  expect(telegram).not.toHaveBeenCalled()
})
it('ignores the other apartment', async () => {
  await put({}, 'centralna')
  await notify(env, T + 76)
  expect(telegram).not.toHaveBeenCalled()
})
it('runs from the cron trigger', async () => {
  await put()
  await worker.scheduled(createScheduledController(), env, createExecutionContext())
  expect(texts()).toEqual([CUT])
})
it('waits inside the cron minute until the gap has passed', async () => {
  const seen = Math.floor(Date.now() / 1000) - GAP + 1
  await put({ boot_at: seen, first_seen: seen, last_seen: seen })
  await worker.scheduled(createScheduledController(), env, createExecutionContext())
  expect(telegram).toHaveBeenCalledOnce()
  expect(Date.now() / 1000 - seen).toBeGreaterThan(GAP)
})
it('ends the cron run at once when the gap cannot pass in its minute', async () => {
  const seen = Math.floor(Date.now() / 1000)
  await put({ boot_at: seen, first_seen: seen, last_seen: seen })
  await worker.scheduled(createScheduledController(), env, createExecutionContext())
  expect(Date.now() / 1000 - seen).toBeLessThan(5)
})
it('announces the return on the first heartbeat, without waiting for cron', async () => {
  await put()
  await notify(env, T + 76)
  const ctx = createExecutionContext()
  const body = JSON.stringify({ boot: '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b', up: 60 })
  const request = new Request<unknown, IncomingRequestCfProperties>('https://api.test/hb', { method: 'POST', headers: { Authorization: 'Bearer test-rayduzhna' }, body })
  expect((await worker.fetch(request, env, ctx)).status).toBe(204)
  await waitOnExecutionContext(ctx)
  expect(texts().map(t => t.slice(0, 2))).toEqual(['🔴', '🟢'])
})
