import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { IssuerVars } from '../config.ts'
import { createAdmin } from './admin.ts'

const CNPJ = '12345678000195'

/** A self-signed .pfx like an e-CNPJ: the CNPJ in the CN, `days` of validity. */
const makePfx = (dir: string, password: string, days = 30, cnpj = CNPJ): Buffer => {
  const key = join(dir, 'k.pem')
  const crt = join(dir, 'c.pem')
  const pfx = join(dir, 'c.pfx')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt, '-days', String(days), '-subj', `/CN=OFICINA TESTE:${cnpj}`], { stdio: 'pipe' })
  execFileSync('openssl', ['pkcs12', '-export', '-inkey', key, '-in', crt, '-out', pfx, '-passout', `pass:${password}`], { stdio: 'pipe' })
  return readFileSync(pfx)
}

const baseEnv = (): IssuerVars => ({
  NFSE_ENVIRONMENT: 'restricted',
  ISSUER_CNPJ: CNPJ,
  ISSUER_CITY_CODE: '5002704',
  ISSUER_MUNICIPAL_SUBSCRIPTION: '',
  ISSUER_SIMPLES_OPTION: '2',
  ISSUER_SIMPLES_APURATION: '1',
  ISSUER_SIMPLES_TOTAL_TAX_PERCENT: '',
  DPS_SERIES: '1',
  IBSCBS_OPERATION_CODE: '',
  IBSCBS_CST: '',
  IBSCBS_CLASS_CODE: '',
})

describe('admin (configuração pela API)', () => {
  it('recusa configuração inválida sem gravar, e grava e aplica a válida', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nfse-admin-'))
    const env = baseEnv()
    const admin = createAdmin(dir, env, () => {}, () => undefined)

    expect(admin.saveConfig({ ISSUER_CITY_CODE: '123' })).toEqual([expect.stringContaining('ISSUER_CITY_CODE')])
    expect(env.ISSUER_CITY_CODE).toBe('5002704')
    expect(existsSync(join(dir, 'config.json'))).toBe(false)

    expect(admin.saveConfig({ ISSUER_MUNICIPAL_SUBSCRIPTION: '998877' })).toEqual([])
    expect(env.ISSUER_MUNICIPAL_SUBSCRIPTION).toBe('998877')
    expect(statSync(join(dir, 'config.json')).mode & 0o777).toBe(0o600)
    // Sobrevive a um reinício.
    expect(createAdmin(dir, baseEnv(), () => {}, () => undefined).saved.vars).toEqual({ ISSUER_MUNICIPAL_SUBSCRIPTION: '998877' })
  })

  it('aceita o certificado certo, recusa senha errada e CNPJ de outra empresa', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nfse-admin-'))
    const pfx = makePfx(dir, 'segredo')
    const restart = vi.fn()

    expect(createAdmin(dir, baseEnv(), restart, () => undefined).saveCertificate(pfx, 'errada')).toEqual({ error: 'senha incorreta' })
    const other = { ...baseEnv(), ISSUER_CNPJ: '11222333000181' }
    expect(createAdmin(dir, other, restart, () => undefined).saveCertificate(pfx, 'segredo')).toEqual({ error: expect.stringContaining(CNPJ) })
    expect(restart).not.toHaveBeenCalled()

    const admin = createAdmin(dir, baseEnv(), restart, () => undefined)
    const saved = admin.saveCertificate(pfx, 'segredo')
    expect(saved).toMatchObject({ subject: expect.stringContaining(CNPJ) })
    expect(restart).toHaveBeenCalledOnce()
    expect(admin.certificatePath()).toBe(join(dir, 'certificado.pfx'))
    const { certificate } = admin.config()
    expect(new Date(certificate!.notAfter).getTime() - Date.now()).toBeGreaterThan(29 * 86_400_000)
    expect(JSON.stringify(admin.config())).not.toContain('segredo')
  })

  it('lê o CNPJ com letras do certificado', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nfse-admin-'))
    const pfx = makePfx(dir, 'segredo', 30, '12ABC34501DE35')
    const same = { ...baseEnv(), ISSUER_CNPJ: '12.ABC.345/01DE-35' }
    expect(createAdmin(dir, baseEnv(), () => {}, () => undefined).saveCertificate(pfx, 'segredo')).toEqual({ error: expect.stringContaining('12ABC34501DE35') })
    expect(createAdmin(dir, same, () => {}, () => undefined).saveCertificate(pfx, 'segredo')).toMatchObject({ subject: expect.stringContaining('12ABC34501DE35') })
  })

  it('troca o token, grava em 0600 e mantém depois de reiniciar', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nfse-admin-'))
    const env = { ...baseEnv(), API_TOKEN: 'a'.repeat(32) }
    createAdmin(dir, env, () => {}, () => undefined).saveToken('b'.repeat(40))
    expect(env.API_TOKEN).toBe('b'.repeat(40))
    expect(statSync(join(dir, 'config.json')).mode & 0o777).toBe(0o600)
    expect(createAdmin(dir, baseEnv(), () => {}, () => undefined).saved.apiToken).toBe('b'.repeat(40))
  })
})
