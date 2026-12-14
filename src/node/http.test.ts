import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp, type AppEnv, type GovFetcher } from '../app.ts'
import { toNodeHandler } from './http.ts'
import { createSqliteRepo, migrate, openDatabase } from './sqlite.ts'

const TOKEN = 'a'.repeat(64)

const env: AppEnv = {
  NFSE_ENVIRONMENT: 'restricted',
  ISSUER_CNPJ: '11222333000181',
  ISSUER_CITY_CODE: '3550308',
  ISSUER_MUNICIPAL_SUBSCRIPTION: '',
  ISSUER_SIMPLES_OPTION: '3',
  ISSUER_SIMPLES_APURATION: '1',
  ISSUER_SIMPLES_TOTAL_TAX_PERCENT: '6.00',
  DPS_SERIES: '1',
  IBSCBS_OPERATION_CODE: '100301',
  IBSCBS_CST: '000',
  IBSCBS_CLASS_CODE: '000001',
  API_TOKEN: TOKEN,
}

/** Answers like container/server.mjs: HTTP 200 with the government's status and body inside. */
const sent: string[] = []
const fakeGov: GovFetcher = {
  fetch: async (input, init) => {
    const route = new URL(input).pathname
    const body = JSON.parse(String(init?.body ?? '{}')) as { xml?: string }
    if (route === '/health') return Response.json({ status: 200, ok: true, certNotAfter: 'Dec 31 2027 GMT' })
    if (route === '/dps') {
      sent.push(body.xml ?? '')
      return Response.json({ status: 201, chaveAcesso: '3'.repeat(50), nfseXml: '<NFSe><nNFSe>7</nNFSe></NFSe>' })
    }
    return Response.json({ status: 404 })
  },
}

let server: Server
let base = ''

beforeAll(async () => {
  const db = openDatabase(':memory:')
  migrate(db, join(import.meta.dirname, '..', '..', 'migrations'))
  const app = createApp<AppEnv>({ repo: () => createSqliteRepo(db), govFetcher: async () => fakeGov })
  server = createServer(toNodeHandler((request) => app.fetch(request, env), 'https://nfse.example.com.br'))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => new Promise<void>((done) => server.close(() => done())))

const call = (path: string, init: RequestInit = {}) =>
  fetch(`${base}${path}`, { ...init, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...init.headers } })

describe('own server', () => {
  it('refuses calls without the token', async () => {
    expect((await fetch(`${base}/v1/notas`)).status).toBe(401)
    expect((await fetch(`${base}/health`, { headers: { authorization: 'Bearer errado' } })).status).toBe(401)
  })

  it('reports the health of the process that talks to the government', async () => {
    const response = await call('/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, environment: 'restricted', container: { certNotAfter: 'Dec 31 2027 GMT' } })
  })

  it('issues a nota with the IBSCBS group and links on the public address', async () => {
    const response = await call('/v1/notas', { method: 'POST', body: JSON.stringify({ id: 'pedido-1', serviceCode: '080201', nbsCode: '122051900', description: 'Curso', valueCents: 9700 }) })
    expect(response.status).toBe(200)
    const nota = (await response.json()) as { status: string; nfseNumber: string; links: { pdf: string } }
    expect(nota).toMatchObject({ status: 'issued', nfseNumber: '7' })
    expect(nota.links.pdf).toMatch(/^https:\/\/nfse\.example\.com\.br\/notas\/pedido-1\/nfse\.pdf\?sig=[0-9a-f]{32}$/)
    expect(sent.at(-1)).toContain('<IBSCBS><cIndOp>100301</cIndOp>')
  })

  it('reads the nota back from SQLite and serves its signed XML link', async () => {
    const nota = (await (await call('/v1/notas/pedido-1')).json()) as { links: { xml: string } }
    const xml = await fetch(nota.links.xml.replace('https://nfse.example.com.br', base))
    expect(xml.status).toBe(200)
    expect(await xml.text()).toContain('<nNFSe>7</nNFSe>')
    expect((await fetch(`${base}/notas/pedido-1/nfse.xml?sig=${'0'.repeat(32)}`)).status).toBe(403)
  })

  it('answers 400 to a body that is not JSON and 413 to one too big', async () => {
    const malformed = await call('/v1/notas', { method: 'POST', body: '{"id":' })
    expect(malformed.status).toBe(400)
    expect(await malformed.json()).toEqual({ error: 'body: invalid JSON' })
    expect((await call('/v1/notas/pedido-1/cancel', { method: 'POST', body: 'nada' })).status).toBe(400)
    expect((await call('/v1/notas', { method: 'POST', body: 'x'.repeat(1_100_000) })).status).toBe(413)
  })

  it('answers 415 to a body that is not application/json', async () => {
    const body = JSON.stringify({ vars: {} })
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/jsonp']) {
      const response = await call('/v1/notas', { method: 'POST', body, headers: { 'content-type': type } })
      expect(response.status).toBe(415)
      expect(await response.json()).toEqual({ error: 'Content-Type deve ser application/json' })
    }
    expect((await call('/v1/config', { method: 'PUT', body, headers: { 'content-type': '' } })).status).toBe(415)
    // charset is fine; this one only fails later, on the body (no admin here: 501).
    expect((await call('/v1/config', { method: 'PUT', body, headers: { 'content-type': 'Application/JSON; charset=utf-8' } })).status).toBe(501)
  })

  it('answers unknown routes and methods in JSON', async () => {
    for (const [path, method] of [['/v1/nada', 'GET'], ['/v1/notas', 'DELETE'], ['/nada', 'GET']] as const) {
      const response = await call(path, { method })
      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: 'not found' })
    }
  })
})
