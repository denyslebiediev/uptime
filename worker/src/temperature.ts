import type { Device, Temperature, TemperatureBody } from './model'

const SLOT = 1800, KEEP = 31 * 86_400 // the chart's 30 Kyiv days, whatever the hour and the clock change
const SAVE = 'INSERT INTO temperature (device, slot, at, c) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO UPDATE SET at = excluded.at, c = excluded.c'
type Row = { at: number; c: number }
const tenths = (c: number) => Math.round(c / 10) / 10

export const saveTemperature = (db: D1Database, device: string, c: number, now: number) =>
  db.prepare(SAVE).bind(device, now - now % SLOT, now, c).run()

export const latestTemperature = (db: D1Database, device: string): D1PreparedStatement =>
  db.prepare('SELECT at, c FROM temperature WHERE device = ?1 ORDER BY slot DESC LIMIT 1').bind(device)
export const toTemperature = (row: unknown): Temperature | null => row ? { c: tenths((row as Row).c), at: (row as Row).at } : null

export async function temperatureBody(db: D1Database, devs: Device[], now: number): Promise<TemperatureBody> {
  const res = await db.batch<Row>(devs.map(d => db.prepare('SELECT at, c FROM temperature WHERE device = ?1 AND slot >= ?2 ORDER BY slot').bind(d.id, now - KEEP)))
  return { now, devices: devs.map(({ id }, i) => ({ id, points: res[i].results.map((r): [number, number] => [r.at, tenths(r.c)]) })) }
}
