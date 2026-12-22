import { describe, expect, it } from 'vitest'
import { parseIssueRequest } from './request.ts'

const address = { country: 'us', postalCode: '94105', city: 'San Francisco', region: 'CA', street: 'Market St', number: '1' }
const base = { id: 'sale-1', serviceCode: '010101', nbsCode: '115022000', description: 'Software development', valueCents: 10000 }
const exportInfo = { resultCountry: 'us', currency: '220', foreignValueCents: 1800 }

describe('parseIssueRequest', () => {
  it('accepts IBS/CBS codes, all or some, and personal use', () => {
    expect(parseIssueRequest({ ...base, ibsCbs: { cst: '000', classCode: '000001', personalUse: true } })).toMatchObject({
      ibsCbs: { cst: '000', classCode: '000001', personalUse: true },
    })
    expect(parseIssueRequest({ ...base, ibsCbs: { operationCode: '100301' } })).toMatchObject({ ibsCbs: { operationCode: '100301' } })
  })

  it('refuses IBS/CBS codes out of the layout format', () => {
    expect(parseIssueRequest({ ...base, ibsCbs: { cst: '00' } })).toMatch(/^ibsCbs\.cst/)
    expect(parseIssueRequest({ ...base, ibsCbs: { classCode: 1 } })).toMatch(/^ibsCbs\.classCode/)
    expect(parseIssueRequest({ ...base, ibsCbs: { operationCode: '10030' } })).toMatch(/^ibsCbs\.operationCode/)
    expect(parseIssueRequest({ ...base, ibsCbs: { personalUse: 'sim' } })).toMatch(/^ibsCbs\.personalUse/)
    expect(parseIssueRequest({ ...base, ibsCbs: '000' })).toMatch(/^ibsCbs:/)
  })

  it('accepts a taker in Brazil, as before', () => {
    expect(parseIssueRequest({ ...base, taker: { taxId: '123.456.789-09', name: 'Maria' } })).toMatchObject({ taker: { taxId: '12345678909', name: 'Maria' } })
  })

  it('accepts the address of a taker in Brazil, keeping only the CEP digits', () => {
    const address = { postalCode: '79002-000', cityCode: '5002704', street: 'Rua 14 de Julho', number: 'S/N', district: 'Centro' }
    expect(parseIssueRequest({ ...base, taker: { taxId: '11444777000161', name: 'Empresa', address } })).toMatchObject({
      taker: { taxId: '11444777000161', name: 'Empresa', address: { ...address, postalCode: '79002000' } },
    })
  })

  it('refuses an incomplete address in Brazil, and one given with a taker abroad', () => {
    const address = { postalCode: '79002000', cityCode: '5002704', street: 'Rua 14 de Julho', number: '100', district: 'Centro' }
    const taker = (changes: object) => ({ ...base, taker: { taxId: '11444777000161', name: 'Empresa', address: { ...address, ...changes } } })
    expect(parseIssueRequest(taker({ postalCode: '7900200' }))).toMatch(/^taker\.address\.postalCode/)
    expect(parseIssueRequest(taker({ cityCode: '500270' }))).toMatch(/^taker\.address\.cityCode/)
    expect(parseIssueRequest(taker({ street: ' ' }))).toMatch(/^taker\.address\.street/)
    expect(parseIssueRequest(taker({ district: undefined }))).toMatch(/^taker\.address\.district/)
    expect(parseIssueRequest({ ...base, taker: { name: 'Acme', address, abroad: { noNifReason: '2' } }, export: exportInfo })).toMatch(/^taker\.address:/)
  })

  it('accepts an export to a taker abroad, upper-casing the countries', () => {
    const request = parseIssueRequest({ ...base, taker: { name: 'Acme', abroad: { nif: '12-3456789', address } }, export: exportInfo })
    expect(request).toEqual({
      ...base,
      competence: undefined,
      taker: { name: 'Acme', abroad: { nif: '12-3456789', address: { ...address, country: 'US' } } },
      export: { resultCountry: 'US', currency: '220', foreignValueCents: 1800 },
    })
  })

  it('accepts a taker abroad without NIF nor address, with a phone', () => {
    const request = parseIssueRequest({ ...base, taker: { name: 'Acme', phone: '(63) 98418-5192', abroad: { noNifReason: '2' } }, export: exportInfo })
    expect(request).toMatchObject({ taker: { name: 'Acme', phone: '63984185192', abroad: { noNifReason: '2' } } })
  })

  it('accepts an export to a taker in Brazil whose result is abroad', () => {
    expect(parseIssueRequest({ ...base, taker: { taxId: '12345678909', name: 'Maria' }, export: exportInfo })).toMatchObject({ export: { resultCountry: 'US' } })
  })

  it('accepts the nota to replace, by id or access key, defaulting the reason code to 99', () => {
    const reason = 'Correção da moeda do serviço'
    expect(parseIssueRequest({ ...base, replaces: { id: 'sale-0', reason: ` ${reason} ` } })).toMatchObject({ replaces: { id: 'sale-0', reasonCode: '99', reason } })
    expect(parseIssueRequest({ ...base, replaces: { accessKey: '1'.repeat(50), reasonCode: '05' } })).toMatchObject({ replaces: { accessKey: '1'.repeat(50), reasonCode: '05' } })
  })

  it.each([
    [{ replaces: {} }, 'replaces: id or accessKey, one of the two'],
    [{ replaces: { id: 'a', accessKey: '1'.repeat(50) } }, 'replaces: id or accessKey, one of the two'],
    [{ replaces: { accessKey: '123' } }, 'replaces.accessKey: the 50-character access key'],
    [{ replaces: { id: 'a', reasonCode: '06' } }, 'replaces.reasonCode: "01" to "05" or "99"'],
    [{ replaces: { id: 'a' } }, 'replaces.reason: required with reasonCode "99"'],
    [{ replaces: { id: 'a', reasonCode: '01', reason: 'curta' } }, 'replaces.reason: 15 to 255 characters'],
    [{ taker: { name: 'Acme', abroad: { nif: '1', address } } }, 'export: required for a taker abroad'],
    [{ nbsCode: undefined, export: exportInfo }, 'nbsCode: required for an export of services'],
    [{ taker: { name: 'Acme', abroad: { address } }, export: exportInfo }, 'taker.abroad: nif or noNifReason, one of the two'],
    [{ taker: { name: 'Acme', abroad: { nif: '1' } }, export: exportInfo }, 'taker.abroad.address: required with a nif'],
    [{ taker: { name: 'Acme', phone: '12', abroad: { noNifReason: '2' } }, export: exportInfo }, 'taker.phone: 6 to 20 digits'],
    [{ taker: { name: 'Acme', abroad: { nif: '1', noNifReason: '1', address } }, export: exportInfo }, 'taker.abroad: nif or noNifReason, one of the two'],
    [{ taker: { name: 'Acme', abroad: { noNifReason: '0', address } }, export: exportInfo }, 'taker.abroad.noNifReason: "1" (exempt) or "2" (not required)'],
    [{ taker: { name: 'Acme', taxId: '12345678909', abroad: { nif: '1', address } }, export: exportInfo }, 'taker: taxId or abroad, not both'],
    [{ taker: { name: 'Acme', abroad: { nif: '1', address: { ...address, country: 'BR' } } }, export: exportInfo }, 'taker.abroad.address.country: ISO 3166 alpha-2 code, not BR'],
    [{ taker: { name: 'Acme', abroad: { nif: '1', address: { ...address, region: '' } } }, export: exportInfo }, 'taker.abroad.address.region: up to 60 characters'],
    [{ export: { ...exportInfo, resultCountry: 'BR' } }, 'export.resultCountry: ISO 3166 alpha-2 code, not BR'],
    [{ export: { ...exportInfo, currency: 'USD' } }, 'export.currency: the 3-digit BACEN currency code, e.g. "220" for US dollar'],
    [{ export: { ...exportInfo, foreignValueCents: 18.5 } }, 'export.foreignValueCents: a positive integer'],
    [{ export: { ...exportInfo, mode: '0' } }, 'export.mode: "1" to "4"'],
    [{ export: { ...exportInfo, issuerSupport: '00' } }, 'export.issuerSupport: "01" to "08"'],
    [{ export: { ...exportInfo, takerSupport: '27' } }, 'export.takerSupport: "01" to "26"'],
  ])('rejects %j', (overrides, message) => {
    expect(parseIssueRequest({ ...base, ...overrides })).toBe(message)
  })
})
