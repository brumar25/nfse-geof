/** Cloudflare: the API runs as a Worker, the notas live in D1 and `container/server.mjs` runs in a container. */
import { Container } from '@cloudflare/containers'
import { createApp, toHex, type GovFetcher } from './app.ts'
import { createD1Repo } from './repo.ts'

/** The .pfx in base64, split across CERT_PFX_B64_1.._N because a secret holds at most 5 kB; in order. */
const certificateParts = (env: Env): Array<[string, string]> =>
  Object.entries(env)
    .filter((entry): entry is [string, string] => /^CERT_PFX_B64_\d+$/.test(entry[0]) && typeof entry[1] === 'string')
    .sort(([a], [b]) => Number(a.split('_').pop()) - Number(b.split('_').pop()))

/**
 * Runs `container/server.mjs`, the only piece that talks to the government (mTLS with renegotiation).
 * A class because the Containers runtime requires one; it holds no logic of its own.
 */
export class GovClient extends Container<Env> {
  defaultPort = 8080
  sleepAfter = '10m'

  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env)
    this.envVars = { ...Object.fromEntries(certificateParts(env)), ...(env.CERT_PASSWORD ? { CERT_PASSWORD: env.CERT_PASSWORD } : {}) }
  }
}

/**
 * A running container keeps the certificate it started with, so each certificate gets its own instance: once a new
 * one is uploaded, calls go to a fresh container and the old one sleeps after `sleepAfter`.
 */
const govStub = async (env: Env): Promise<GovFetcher> => {
  const material = certificateParts(env).map(([, value]) => value).join('') + (env.CERT_PASSWORD ?? '')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material))
  // The container's Durable Object stub, typed as a plain fetcher (its full RPC type is too deep for tsc).
  return env.GOV.getByName(`gov-${toHex(digest).slice(0, 16)}`) as unknown as GovFetcher
}

export default createApp<Env>({ repo: (env) => createD1Repo(env.DB), govFetcher: govStub })
