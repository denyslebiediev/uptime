import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { expect, it, vi } from 'vitest'
import { devices } from '../src/config'
import worker from '../src/index'
import { statusBody } from '../src/read'
import { saveTemperature, temperatureBody } from '../src/temperature'

const T = Date.UTC(2026, 11, 29, 19) / 1000 // on a half-hour boundary
const DEVS = devices(env)
const points = async (now: number) => (await temperatureBody(env.DB, DEVS, now)).devices.find(d => d.id === 'rayduzhna')!.points
const beat = async (body: object) => {
  const ctx = createExecutionContext()
  const request = new Request<unknown, IncomingRequestCfProperties>('https://api.test/hb', { method: 'POST', headers: { Authorization: 'Bearer test-rayduzhna' }, body: JSON.stringify(body) })
  const { status } = await worker.fetch(request, env, ctx)
  await waitOnExecutionContext(ctx)
  return status
}
const BOOT = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b'

it('keeps the last reading of each half hour, in tenths of a degree', async () => {
  await saveTemperature(env.DB, 'rayduzhna', 1787, T + 10)
  await saveTemperature(env.DB, 'rayduzhna', 1812, T + 1790)
  await saveTemperature(env.DB, 'rayduzhna', -204, T + 1800)
  expect(await points(T + 1800)).toEqual([[T + 1790, 18.1], [T + 1800, -2]])
})
it('returns 31 days for every device, an empty list without a sensor', async () => {
  const day = 86_400
  await saveTemperature(env.DB, 'rayduzhna', 1500, T - 32 * day)
  await saveTemperature(env.DB, 'rayduzhna', 1600, T - 30 * day)
  expect(await temperatureBody(env.DB, DEVS, T)).toEqual({ now: T, devices: [{ id: 'centralna', points: [] }, { id: 'rayduzhna', points: [[T - 30 * day, 16]] }] })
})
it('status carries the newest reading, or null without a sensor', async () => {
  await saveTemperature(env.DB, 'rayduzhna', 1700, T - 1800)
  await saveTemperature(env.DB, 'rayduzhna', 1787, T)
  expect((await statusBody(env.DB, DEVS, T + 5)).devices.map(d => d.temp)).toEqual([null, { c: 17.9, at: T }])
})
it('a heartbeat with a reading shows up in GET /temperature', async () => {
  expect(await beat({ boot: BOOT, up: 60, t: 1787 })).toBe(204)
  const res = await worker.fetch(new Request<unknown, IncomingRequestCfProperties>('https://api.test/temperature'), env, createExecutionContext())
  expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*')
  expect(res.headers.get('Cache-Control')).toBe('public, max-age=60')
  expect((await res.json<{ devices: { points: number[][] }[] }>()).devices[1].points).toEqual([[expect.any(Number), 17.9]])
})
it('a rejected heartbeat stores no reading', async () => {
  const now = Math.floor(Date.now() / 1000)
  await beat({ boot: BOOT, up: 60 })
  expect(await beat({ boot: BOOT.replace('6', '7'), up: 9000, t: 1787 })).toBe(409)
  expect(await points(now + 5)).toEqual([])
})
it('a failed temperature write never fails the heartbeat', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  await env.DB.prepare("CREATE TRIGGER refuse BEFORE INSERT ON temperature BEGIN SELECT RAISE(ABORT, 'refused'); END").run()
  try { expect(await beat({ boot: BOOT, up: 60, t: 1787 })).toBe(204) } finally { await env.DB.prepare('DROP TRIGGER refuse').run() }
  expect(logged).toHaveBeenCalledOnce()
  logged.mockRestore()
})
