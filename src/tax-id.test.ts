import { describe, expect, it } from 'vitest'
import { cleanTaxId, hasLetters, isTaxId, NFSE_KEY } from './tax-id.ts'

describe('tax id', () => {
  it('cleans the punctuation and keeps the letters', () => {
    expect(cleanTaxId('123.456.789-09')).toBe('12345678909')
    expect(cleanTaxId('12.abc.345/01de-35')).toBe('12ABC34501DE35')
  })

  it('accepts CPF, numeric CNPJ and CNPJ with letters and the right check digits', () => {
    for (const good of ['12345678909', '11222333000181', '12ABC34501DE35']) expect(isTaxId(good)).toBe(true)
    for (const bad of ['', '1234', '12ABC34501DE36', '12ABC34501DE3A', 'CPF12345678909', '1234567890A']) expect(isTaxId(bad)).toBe(false)
  })

  it('knows the access key of both layouts', () => {
    expect(NFSE_KEY.test('3'.repeat(50))).toBe(true)
    expect(NFSE_KEY.test(`35503082212ABC34501DE35`.slice(0, 9) + '12ABC34501DE35' + '1'.repeat(22) + 'A1B2' + '7')).toBe(true)
    expect(NFSE_KEY.test('A' + '3'.repeat(49))).toBe(false)
    expect(hasLetters('12ABC34501DE35')).toBe(true)
    expect(hasLetters('11222333000181')).toBe(false)
  })
})
