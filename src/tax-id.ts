/** CPF, CNPJ and the access key that carries it. Since 2026-07-31 a CNPJ may have letters in its first 12 positions. */
const CNPJ_FORM = /^[0-9A-Z]{12}\d{2}$/

/** Access key of the NFS-e. Layout 1.01 is all digits; 1.02 has the CNPJ and a 4-character code that may have letters. */
const KEY = String.raw`\d{9}[0-9A-Z]{14}\d{22}[0-9A-Z]{4}\d`
export const NFSE_KEY = new RegExp(`^${KEY}$`)
export const NFSE_KEY_IN_XML = new RegExp(`<infNFSe Id="NFS(${KEY})"`)

export const cleanTaxId = (text: string): string => text.toUpperCase().replace(/[^0-9A-Z]/g, '')

export const hasLetters = (text: string): boolean => /[A-Z]/.test(text)

/** Each character is worth its ASCII code minus 48 ("A" = 17); modulo 11, weights 2 to 9 from the right. */
const checkDigit = (base: string): number => {
  const sum = [...base].reduce((total, char, i) => total + (char.charCodeAt(0) - 48) * (2 + ((base.length - 1 - i) % 8)), 0)
  return sum % 11 < 2 ? 0 : 11 - (sum % 11)
}

/** A cleaned CNPJ. The check digits are verified only when it has letters, where a typo is easier to make. */
export const isCnpj = (id: string): boolean =>
  CNPJ_FORM.test(id) && (!hasLetters(id) || (checkDigit(id.slice(0, 12)) === Number(id[12]) && checkDigit(id.slice(0, 13)) === Number(id[13])))

export const isTaxId = (id: string): boolean => /^\d{11}$/.test(id) || isCnpj(id)
