/**
 * Your own server: the API, the notas in a SQLite file and `container/server.mjs` as a child process that only listens
 * on 127.0.0.1. Runs on Node 22.18+ (Windows or Linux), no Docker and no build step: `pnpm start`.
 * The configuration comes from the environment or from a `.env` file; see `.env.example`.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp, type AppEnv, type GovFetcher } from '../app.ts'
import { configProblems } from '../config.ts'
import { createAdmin } from './admin.ts'
import { toNodeHandler } from './http.ts'
import { createSqliteRepo, migrate, openDatabase } from './sqlite.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const fromRoot = (path: string): string => (isAbsolute(path) ? path : resolve(ROOT, path))
const read = (name: string, fallback = ''): string => process.env[name] || fallback

const fail = (message: string): never => {
  console.error(`nfse: ${message}`)
  process.exit(1)
}

const env: AppEnv = {
  NFSE_ENVIRONMENT: read('NFSE_ENVIRONMENT', 'restricted'),
  ISSUER_CNPJ: read('ISSUER_CNPJ'),
  ISSUER_CITY_CODE: read('ISSUER_CITY_CODE'),
  ISSUER_MUNICIPAL_SUBSCRIPTION: read('ISSUER_MUNICIPAL_SUBSCRIPTION'),
  ISSUER_SIMPLES_OPTION: read('ISSUER_SIMPLES_OPTION'),
  ISSUER_SIMPLES_APURATION: read('ISSUER_SIMPLES_APURATION', '1'),
  ISSUER_SIMPLES_TOTAL_TAX_PERCENT: read('ISSUER_SIMPLES_TOTAL_TAX_PERCENT'),
  DPS_SERIES: read('DPS_SERIES', '1'),
  IBSCBS_OPERATION_CODE: read('IBSCBS_OPERATION_CODE'),
  IBSCBS_CST: read('IBSCBS_CST'),
  IBSCBS_CLASS_CODE: read('IBSCBS_CLASS_CODE'),
  API_TOKEN: read('API_TOKEN'),
  // Fixed even when the token changes by PUT /v1/token, so links already sent keep working.
  LINK_SECRET: read('LINK_SECRET') || read('API_TOKEN'),
}

if (env.API_TOKEN.length < 32) fail('defina API_TOKEN com pelo menos 32 caracteres (veja .env.example).')

const port = Number(read('PORT', '8787'))
const host = read('HOST', '127.0.0.1')
const govPort = Number(read('GOV_PORT', '8788'))

const dbPath = fromRoot(read('NFSE_DB_PATH', 'data/emissor-nfse.db'))
const db = openDatabase(dbPath)
const applied = migrate(db, join(ROOT, 'migrations'))
if (applied.length) console.log(`nfse: migrações aplicadas: ${applied.join(', ')}`)
const repo = createSqliteRepo(db)

let govProcess: ChildProcess | undefined
// What was saved by PUT /v1/config and /v1/certificate (next to the database) wins over the .env.
const admin = createAdmin(dirname(dbPath), env, () => govProcess?.kill(), () => (read('NFSE_CERT_PATH') ? fromRoot(read('NFSE_CERT_PATH')) : undefined))
Object.assign(env, admin.saved.vars)
if (admin.saved.apiToken) env.API_TOKEN = admin.saved.apiToken
// Not fatal: the data can still come by PUT /v1/config, and /health shows what is missing.
const problems = configProblems(env)
if (problems.length) console.error(`nfse: configuração incompleta: ${problems.join('; ')}`)

/** The .pfx in base64, as `container/server.mjs` expects it; without it the API starts and /health says what is missing. */
const certificateEnv = (): Record<string, string> => {
  const path = admin.certificatePath()
  if (!path) return {}
  try {
    const password = admin.saved.certPassword ?? read('CERT_PASSWORD')
    return { CERT_PFX_B64_1: readFileSync(path).toString('base64'), CERT_PASSWORD: password }
  } catch (error) {
    console.error(`nfse: não foi possível ler o certificado ${path}: ${(error as Error).message}`)
    return {}
  }
}

let stopping = false

/** Starts the process that signs and talks to the government; it comes back up if it stops. */
const startGov = (): void => {
  govProcess = spawn(process.execPath, ['--openssl-legacy-provider', join(ROOT, 'container', 'server.mjs')], {
    env: { ...process.env, ...certificateEnv(), GOV_PORT: String(govPort), GOV_HOST: '127.0.0.1' },
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  govProcess.on('exit', (code, signal) => {
    if (stopping) return
    console.error(`nfse: o processo do governo parou (${signal ?? code}); reiniciando`)
    setTimeout(startGov, signal === 'SIGTERM' ? 0 : 2000) // SIGTERM: a new certificate, come back at once
  })
}

const govBase = `http://127.0.0.1:${govPort}`
const gov: GovFetcher = {
  fetch: (input, init) => fetch(input.replace(/^http:\/\/gov/, govBase), { ...init, signal: AbortSignal.timeout(90_000) }),
}

/** Waits for the child process to answer, so the first request does not find it still starting. */
const waitForGov = async (): Promise<void> => {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      await fetch(`${govBase}/health`)
      return
    } catch {
      await new Promise((done) => setTimeout(done, 200))
    }
  }
  console.error('nfse: o processo do governo não respondeu; a API sobe mesmo assim, veja GET /health')
}

startGov()
await waitForGov()

const app = createApp<AppEnv>({ repo: () => repo, govFetcher: async () => gov, admin })
const server = createServer(toNodeHandler((request) => app.fetch(request, env), read('NFSE_PUBLIC_URL') || undefined))
server.listen(port, host, () => console.log(`nfse: API em http://${host}:${port} (ambiente ${env.NFSE_ENVIRONMENT})`))

const stop = (): void => {
  if (stopping) return
  stopping = true
  console.log('nfse: encerrando')
  govProcess?.kill()
  server.close(() => {
    db.close()
    process.exit(0)
  })
  // Requests still open (a slow government) get 10 s to finish.
  setTimeout(() => process.exit(0), 10_000).unref()
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
