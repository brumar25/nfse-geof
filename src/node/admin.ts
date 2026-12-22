/**
 * Configuration by API on your own server: the issuer data and the A1 certificate, sent by the system that uses the
 * emitter (PUT /v1/config, PUT /v1/certificate) instead of edited in the .env. Both live next to the SQLite file:
 * `config.json` (issuer vars and the certificate password) and `certificado.pfx`, readable only by this user.
 * What is saved there wins over the .env.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Admin, EditableVar } from '../app.ts'
import { configProblems, type IssuerVars } from '../config.ts'
import { cleanTaxId } from '../tax-id.ts'

export const EDITABLE: readonly EditableVar[] = [
  'ISSUER_CNPJ',
  'ISSUER_CITY_CODE',
  'ISSUER_MUNICIPAL_SUBSCRIPTION',
  'ISSUER_SIMPLES_OPTION',
  'ISSUER_SIMPLES_APURATION',
  'ISSUER_SIMPLES_TOTAL_TAX_PERCENT',
  'DPS_SERIES',
  'IBSCBS_OPERATION_CODE',
  'IBSCBS_CST',
  'IBSCBS_CLASS_CODE',
]

interface Saved {
  vars?: Partial<Record<EditableVar, string>>
  certPassword?: string
  /** Set by PUT /v1/token; wins over API_TOKEN of the .env. */
  apiToken?: string
}

/** Writes through a temporary file, so a crash never leaves half a file; 0600: the password is in it. */
const writePrivate = (path: string, data: string | Buffer): void => {
  writeFileSync(`${path}.tmp`, data, { mode: 0o600 })
  renameSync(`${path}.tmp`, path)
}

/** An e-CNPJ has "NAME:CNPJ" in the CN; the CNPJ may have letters. */
const certificateCnpj = (subject: string): string | undefined =>
  subject.match(/:([0-9A-Z]{12}\d{2})(?![0-9A-Z])/)?.[1] ?? subject.match(/\d{14}/)?.[0]

/** Expiry, subject and CNPJ of a .pfx, read with openssl like container/server.mjs does (-legacy opens RC2/3DES files). */
export const inspectCertificate = (pfx: Buffer, password: string): { notAfter: Date; subject: string; cnpj?: string } | string => {
  const openssl = (args: string[], input: Buffer | string) =>
    execFileSync('openssl', args, { input, stdio: 'pipe', env: { ...process.env, CERT_PASSWORD: password } }).toString()
  let pem: string
  try {
    pem = openssl(['pkcs12', '-legacy', '-passin', 'env:CERT_PASSWORD', '-nokeys', '-clcerts'], pfx)
    openssl(['pkcs12', '-legacy', '-passin', 'env:CERT_PASSWORD', '-nocerts', '-nodes'], pfx) // the key opens too
  } catch (error) {
    const detail = String((error as { stderr?: Buffer }).stderr ?? error)
    return /mac verify|invalid password/i.test(detail) ? 'senha incorreta' : 'o arquivo não é um certificado .pfx válido'
  }
  if (!pem.includes('BEGIN CERTIFICATE')) return 'o arquivo não tem um certificado'
  const notAfter = new Date(openssl(['x509', '-noout', '-enddate'], pem).trim().replace('notAfter=', ''))
  const subject = openssl(['x509', '-noout', '-subject', '-nameopt', 'utf8'], pem).trim().replace(/^subject=\s*/, '')
  return { notAfter, subject, cnpj: certificateCnpj(subject) }
}

/**
 * `env` is the object the API reads on every request: saving changes it in place. `restartGov` makes the signing
 * process load the new certificate.
 */
export const createAdmin = (dir: string, env: IssuerVars & { API_TOKEN?: string }, restartGov: () => void, initialCertPath: () => string | undefined): Admin & {
  saved: Saved
  certificatePath: () => string | undefined
} => {
  const configPath = join(dir, 'config.json')
  const certPath = join(dir, 'certificado.pfx')
  const saved: Saved = existsSync(configPath) ? (JSON.parse(readFileSync(configPath, 'utf8')) as Saved) : {}
  const certificatePath = () => (existsSync(certPath) ? certPath : initialCertPath())

  return {
    saved,
    certificatePath,
    config: () => {
      const path = certificatePath()
      const info = path && (saved.certPassword ?? process.env.CERT_PASSWORD) ? inspectCertificate(readFileSync(path), saved.certPassword ?? process.env.CERT_PASSWORD ?? '') : undefined
      return {
        environment: env.NFSE_ENVIRONMENT,
        vars: Object.fromEntries(EDITABLE.map((name) => [name, env[name] ?? ''])) as Record<EditableVar, string>,
        certificate: info && typeof info !== 'string' ? { notAfter: info.notAfter.toISOString(), subject: info.subject, cnpj: info.cnpj ?? null } : null,
        problems: configProblems(env),
      }
    },
    saveConfig: (patch) => {
      const next = { ...env, ...patch }
      const problems = configProblems(next)
      if (problems.length) return problems
      saved.vars = { ...saved.vars, ...patch }
      writePrivate(configPath, JSON.stringify(saved, null, 2))
      Object.assign(env, patch)
      return []
    },
    saveCertificate: (pfx, password) => {
      const info = inspectCertificate(pfx, password)
      if (typeof info === 'string') return { error: info }
      if (info.notAfter < new Date()) return { error: `certificado vencido em ${info.notAfter.toLocaleDateString('pt-BR')}` }
      const cnpj = cleanTaxId(env.ISSUER_CNPJ)
      if (info.cnpj && cnpj && info.cnpj !== cnpj) return { error: `o certificado é do CNPJ ${info.cnpj}, mas o emissor está configurado para ${cnpj}` }
      writePrivate(certPath, pfx)
      saved.certPassword = password
      writePrivate(configPath, JSON.stringify(saved, null, 2))
      restartGov()
      return { notAfter: info.notAfter.toISOString(), subject: info.subject }
    },
    saveToken: (token) => {
      saved.apiToken = token
      writePrivate(configPath, JSON.stringify(saved, null, 2))
      env.API_TOKEN = token
    },
  }
}
