/**
 * The HTTP API, the same on every platform. A platform (Cloudflare in `index.ts`, your own server in `node/main.ts`)
 * gives it where the notas are stored and how to reach `container/server.mjs`, the process that talks to the government.
 */
import { Hono, type MiddlewareHandler } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import { configFrom, configProblems, configWarnings, type IssuerVars } from './config.ts'
import { publicLookupUrl } from './danfse.ts'
import { hosts, type Environment } from './dps.ts'
import { createNotas, isNotaError, type Gov, type GovResult, type Nota, type NotaStatus, type Repo } from './notas.ts'
import { parseIssueRequest } from './request.ts'

/** What the API reads from its environment: the issuer vars and the token that protects it. */
/** LINK_SECRET signs the public links; without it, API_TOKEN (then a token change would break links already sent). */
export type AppEnv = IssuerVars & { API_TOKEN: string; LINK_SECRET?: string }

/** A client of `container/server.mjs`: requests go to `http://gov/<route>`, the platform decides where that is. */
export interface GovFetcher {
  fetch: (input: string, init?: RequestInit) => Promise<Response>
}

export interface Platform<E extends AppEnv> {
  repo: (env: E) => Repo
  govFetcher: (env: E) => Promise<GovFetcher>
  /** Configuration by API (your own server only, `node/admin.ts`); without it /v1/config answers 501. */
  admin?: Admin
}

/** The issuer vars the system that uses the emitter may change; environment and token stay in the .env. */
export type EditableVar = Exclude<keyof IssuerVars, 'NFSE_ENVIRONMENT'>

export interface Admin {
  config: () => {
    environment: string
    vars: Record<EditableVar, string>
    certificate: { notAfter: string; subject: string; cnpj: string | null } | null
    problems: string[]
  }
  /** Saves and applies the vars, or returns what is wrong with them (nothing saved then). */
  saveConfig: (patch: Partial<Record<EditableVar, string>>) => string[]
  saveCertificate: (pfx: Buffer, password: string) => { notAfter: string; subject: string } | { error: string }
  /** Saves the new API token and starts requiring it at once: the old one stops working. */
  saveToken: (token: string) => void
}

const NOTA_STATUSES: readonly NotaStatus[] = ['pending', 'unknown', 'issued', 'rejected', 'canceled', 'replaced']
const MAX_LIST = 100

export const toHex = (bytes: ArrayBuffer): string => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')

const createGov = (fetcher: Promise<GovFetcher>): Gov => {
  const call = async (path: string, body: Record<string, unknown>): Promise<GovResult> => {
    try {
      const response = await (await fetcher).fetch(`http://gov${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = (await response.json()) as Record<string, unknown>
      if (!response.ok) return { reached: false, error: String(json.error ?? response.status) }
      const { status, ...rest } = json
      return { reached: true, status: Number(status), json: rest }
    } catch (error) {
      return { reached: false, error: String(error) }
    }
  }
  return {
    sendDps: (host, xml) => call('/dps', { host, xml }),
    sendEvent: (host, chave, xml) => call('/event', { host, chave, xml }),
    get: (host, path) => call('/get', { host, path }),
  }
}

/** Signature of the public links of a nota: whoever has the link (the buyer's email) can download it, nobody can guess one. */
const linkSignature = async (env: AppEnv, id: string): Promise<string> => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(`links:${env.LINK_SECRET || env.API_TOKEN}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return toHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(id))).slice(0, 32)
}

/** Public links of an issued nota: the PDF, the XML and the government's lookup. */
const linksOf = async (env: AppEnv, origin: string, nota: Nota): Promise<Record<string, string> | undefined> => {
  if (!nota.accessKey) return undefined
  const base = `${origin}/notas/${encodeURIComponent(nota.id)}`
  const sig = await linkSignature(env, nota.id)
  return { pdf: `${base}/nfse.pdf?sig=${sig}`, xml: `${base}/nfse.xml?sig=${sig}`, lookup: publicLookupUrl(nota.accessKey) }
}

/** The nota as the API shows it, with its public links; the NFS-e XML only on request. */
const view = async (env: AppEnv, origin: string, nota: Nota, withXml = false): Promise<Record<string, unknown>> => {
  const { nfseXml, ...rest } = nota
  const links = await linksOf(env, origin, nota)
  return { ...rest, ...(links ? { links } : {}), ...(withXml ? { nfseXml } : {}) }
}

const STATUS_CODE: Record<NotaStatus, 200 | 202 | 422> = { issued: 200, canceled: 200, replaced: 200, rejected: 422, pending: 202, unknown: 202 }

/** Constant-time comparison; Node's Web Crypto lacks `timingSafeEqual`, so this one does it by hand. */
const timingSafeEqual = (a: string, b: string): boolean => {
  const encoder = new TextEncoder()
  const left = encoder.encode(a)
  const right = encoder.encode(b)
  if (left.byteLength !== right.byteLength) return false
  let diff = 0
  for (let index = 0; index < left.byteLength; index++) diff |= (left[index] ?? 0) ^ (right[index] ?? 0)
  return diff === 0
}

export const createApp = <E extends AppEnv>(platform: Platform<E>): Hono<{ Bindings: E }> => {
  const app = new Hono<{ Bindings: E }>()
  const notasFor = (env: E) => createNotas({ repo: platform.repo(env), gov: createGov(platform.govFetcher(env)), config: configFrom(env) })

  const requireToken: MiddlewareHandler<{ Bindings: E }> = async (c, next) => {
    const token = c.req.header('authorization')?.replace(/^Bearer /, '') ?? ''
    if (!c.env.API_TOKEN || !timingSafeEqual(token, c.env.API_TOKEN)) return c.json({ error: 'unauthorized' }, 401)
    await next()
  }

  // nosniff, CORP, HSTS e afins em toda resposta, inclusive 401 e os links públicos.
  app.use(secureHeaders())
  app.use('/v1/*', requireToken)
  // /health too: it starts the container and, with ?deep=1, calls the government with the certificate.
  app.use('/health', requireToken)

  // Corpo só em JSON, conferido antes das rotas: 415 para outro Content-Type, 400 para JSON malformado.
  app.use('/v1/*', async (c, next) => {
    if (c.req.method !== 'POST' && c.req.method !== 'PUT') return next()
    if (c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
      return c.json({ error: 'Content-Type deve ser application/json' }, 415)
    }
    try {
      JSON.parse(await c.req.text())
    } catch {
      return c.json({ error: 'body: invalid JSON' }, 400)
    }
    await next()
  })

  // Rota ou método inexistente: JSON, como o resto da API (Hono responde 404 também ao método errado).
  app.notFound((c) => c.json({ error: 'not found' }, 404))

  /** Checks the vars, starts the container if needed and reports the certificate's expiry; `?deep=1` also asks the government. */
  app.get('/health', async (c) => {
    const environment = c.env.NFSE_ENVIRONMENT
    const config = configProblems(c.env)
    const warnings = configWarnings(c.env)
    try {
      const response = await (await platform.govFetcher(c.env)).fetch('http://gov/health')
      const container = (await response.json()) as Record<string, string | boolean>
      const isHealthy = response.ok && !config.length
      if (!isHealthy || c.req.query('deep') !== '1') {
        return c.json({ ok: isHealthy, environment, ...(config.length ? { config } : {}), ...(warnings.length ? { warnings } : {}), container }, isHealthy ? 200 : 503)
      }
      // A read-only call to the government over mTLS: proves the certificate is accepted and the city is on the system.
      const { adn } = hosts[environment as Environment]
      const agreement = await createGov(platform.govFetcher(c.env)).get(adn, `/parametrizacao/${c.env.ISSUER_CITY_CODE}/convenio`)
      const isActive = agreement.reached && agreement.status === 200
      return c.json({ ok: isActive, environment, ...(warnings.length ? { warnings } : {}), container, cityAgreement: agreement }, isActive ? 200 : 503)
    } catch (error) {
      return c.json({ ok: false, environment, ...(config.length ? { config } : {}), container: String(error) }, 503)
    }
  })

  app.onError((error, c) => {
    if (isNotaError(error)) return c.json({ error: error.message }, error.status as 404)
    console.error('nfse: unexpected error', error)
    return c.json({ error: 'internal error' }, 500)
  })

  const notOnThisPlatform = () => new Response(JSON.stringify({ error: 'configuration by API only on your own server; use the .env' }), { status: 501, headers: { 'content-type': 'application/json' } })

  /** The issuer data and the certificate in use (never the password). */
  app.get('/v1/config', (c) => (platform.admin ? c.json(platform.admin.config()) : notOnThisPlatform()))

  /** { vars: { ISSUER_CNPJ: "…", … } } — only the keys sent change; 400 with `problems` if the result is invalid. */
  app.put('/v1/config', async (c) => {
    if (!platform.admin) return notOnThisPlatform()
    const { vars } = ((await c.req.json().catch(() => null)) ?? {}) as { vars?: Record<string, unknown> }
    if (!vars || typeof vars !== 'object') return c.json({ error: 'vars: an object' }, 400)
    const editable = Object.keys(platform.admin.config().vars)
    const patch: Record<string, string> = {}
    for (const [name, value] of Object.entries(vars)) {
      if (!editable.includes(name)) return c.json({ error: `vars.${name}: not editable here` }, 400)
      if (typeof value !== 'string') return c.json({ error: `vars.${name}: a string` }, 400)
      patch[name] = value.trim()
    }
    const problems = platform.admin.saveConfig(patch)
    return problems.length ? c.json({ error: 'invalid configuration', problems }, 400) : c.json(platform.admin.config())
  })

  /** { pfxB64, password } — checks that it opens, is valid and is from the issuer's CNPJ, then starts using it. */
  app.put('/v1/certificate', async (c) => {
    if (!platform.admin) return notOnThisPlatform()
    const { pfxB64, password } = ((await c.req.json().catch(() => null)) ?? {}) as { pfxB64?: unknown; password?: unknown }
    if (typeof pfxB64 !== 'string' || !pfxB64 || typeof password !== 'string') return c.json({ error: 'pfxB64 and password: strings' }, 400)
    const result = platform.admin.saveCertificate(Buffer.from(pfxB64, 'base64'), password)
    return 'error' in result ? c.json(result, 400) : c.json(result)
  })

  /** { token } — swaps the API token (the current one authorizes it); from the next request on, only the new one works. */
  app.put('/v1/token', async (c) => {
    if (!platform.admin) return notOnThisPlatform()
    const { token } = ((await c.req.json().catch(() => null)) ?? {}) as { token?: unknown }
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32,256}$/.test(token)) return c.json({ error: 'token: 32 to 256 characters, letters, digits, _ or -' }, 400)
    platform.admin.saveToken(token)
    return c.json({ ok: true })
  })

  /** Issues the nota, or returns the one already issued for `id`. */
  app.post('/v1/notas', async (c) => {
    const request = parseIssueRequest(await c.req.json().catch(() => null))
    if (typeof request === 'string') return c.json({ error: request }, 400)
    const nota = await notasFor(c.env).issue(request)
    console.log('nfse: issue', { id: nota.id, status: nota.status, dps: nota.dpsNumber, errors: nota.errors })
    return c.json(await view(c.env, new URL(c.req.url).origin, nota), STATUS_CODE[nota.status])
  })

  app.get('/v1/notas', async (c) => {
    const status = c.req.query('status') as NotaStatus | undefined
    if (status && !NOTA_STATUSES.includes(status)) return c.json({ error: `status: one of ${NOTA_STATUSES.join(', ')}` }, 400)
    const limit = Math.min(Number(c.req.query('limit') ?? 50) || 50, MAX_LIST)
    const notas = await notasFor(c.env).list({ status, limit, before: c.req.query('before') })
    const origin = new URL(c.req.url).origin
    return c.json({ notas: await Promise.all(notas.map((nota) => view(c.env, origin, nota))) })
  })

  app.get('/v1/notas/:id', async (c) => {
    const nota = await notasFor(c.env).get(c.req.param('id'))
    return nota ? c.json(await view(c.env, new URL(c.req.url).origin, nota, c.req.query('xml') === '1')) : c.json({ error: 'nota not found' }, 404)
  })

  app.get('/v1/notas/:id/pdf', async (c) => {
    const pdf = await notasFor(c.env).pdf(c.req.param('id'))
    if (!pdf) return c.json({ error: 'nota not issued' }, 404)
    return new Response(pdf, { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="nfse-${c.req.param('id')}.pdf"` } })
  })

  /** Cancels the nota (event 101101). Body: { reasonCode?: "1" | "2" | "9", reason?: string }. */
  app.post('/v1/notas/:id/cancel', async (c) => {
    const body = ((await c.req.json().catch(() => ({}))) ?? {}) as { reasonCode?: '1' | '2' | '9'; reason?: string }
    if (body.reasonCode && !['1', '2', '9'].includes(body.reasonCode)) return c.json({ error: 'reasonCode: 1, 2 or 9' }, 400)
    const nota = await notasFor(c.env).cancel(c.req.param('id'), { code: body.reasonCode, text: body.reason })
    console.log('nfse: cancel', { id: nota.id, status: nota.status, errors: nota.cancelErrors })
    return c.json(await view(c.env, new URL(c.req.url).origin, nota), nota.status === 'canceled' ? 200 : 422)
  })

  /** Public, signed links (sent in the buyer's email): the PDF and the authorized XML. */
  app.get('/notas/:id/:file{nfse\\.(pdf|xml)}', async (c) => {
    const id = c.req.param('id')
    const expected = await linkSignature(c.env, id)
    if (!timingSafeEqual(c.req.query('sig') ?? '', expected)) return c.text('Link inválido.', 403)
    const notas = notasFor(c.env)
    const nota = await notas.get(id)
    if (!nota?.nfseXml) return c.text('Nota não encontrada.', 404)
    const number = nota.nfseNumber ?? nota.dpsNumber
    if (c.req.param('file') === 'nfse.xml') {
      return new Response(nota.nfseXml, { headers: { 'content-type': 'application/xml; charset=utf-8', 'content-disposition': `attachment; filename="nfse-${number}.xml"` } })
    }
    const pdf = await notas.pdf(id)
    if (!pdf) return c.text('Nota não encontrada.', 404)
    return new Response(pdf, { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="nfse-${number}.pdf"` } })
  })

  return app
}
