import { applyD1Migrations } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach } from 'vitest'

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
beforeEach(() => env.DB.batch([env.DB.prepare('DELETE FROM span'), env.DB.prepare('DELETE FROM offline_notice'), env.DB.prepare('DELETE FROM temperature')]))
