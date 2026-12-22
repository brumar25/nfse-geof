import { acceptsLetters, hosts, type Environment, type IbsCbs, type Issuer } from './dps.ts'
import { notaError, type Config } from './notas.ts'
import { cleanTaxId, hasLetters, isCnpj } from './tax-id.ts'

/** The `vars` of wrangler.jsonc that describe the issuer. */
export type IssuerVars = Pick<
  Env,
  | 'NFSE_ENVIRONMENT'
  | 'ISSUER_CNPJ'
  | 'ISSUER_CITY_CODE'
  | 'ISSUER_MUNICIPAL_SUBSCRIPTION'
  | 'ISSUER_SIMPLES_OPTION'
  | 'ISSUER_SIMPLES_APURATION'
  | 'ISSUER_SIMPLES_TOTAL_TAX_PERCENT'
  | 'DPS_SERIES'
  | 'IBSCBS_OPERATION_CODE'
  | 'IBSCBS_CST'
  | 'IBSCBS_CLASS_CODE'
>

/** pTotTribSN in the layout (TSDec2V2): up to 2 digits and, optionally, 2 decimals. */
const SIMPLES_RATE = /^(0|0\.\d{2}|[1-9]\d?(\.\d{2})?)$/

/** What is missing or wrong in the vars, so a new install fails with a clear message instead of a rejected nota. */
export const configProblems = (vars: IssuerVars): string[] => {
  const cnpj = cleanTaxId(vars.ISSUER_CNPJ ?? '')
  const isMeEpp = vars.ISSUER_SIMPLES_OPTION === '3'
  // The IBS/CBS codes go together: all three, or none (then the DPS has no IBSCBS group unless the request sends one).
  const hasIbsCbs = Boolean(vars.IBSCBS_OPERATION_CODE || vars.IBSCBS_CST || vars.IBSCBS_CLASS_CODE)
  const checks: Array<[boolean, string]> = [
    [Object.keys(hosts).includes(vars.NFSE_ENVIRONMENT), 'NFSE_ENVIRONMENT: "production" or "restricted"'],
    [isCnpj(cnpj), 'ISSUER_CNPJ: the 14 characters of the CNPJ'],
    [!isCnpj(cnpj) || !hasLetters(cnpj) || vars.NFSE_ENVIRONMENT !== 'production' || acceptsLetters('production'), 'ISSUER_CNPJ: a CNPJ with letters needs layout 1.02, not used in production yet'],
    [/^\d{7}$/.test(vars.ISSUER_CITY_CODE ?? ''), 'ISSUER_CITY_CODE: the 7-digit IBGE code of the city'],
    [['1', '2', '3'].includes(vars.ISSUER_SIMPLES_OPTION), 'ISSUER_SIMPLES_OPTION: 1 (not opted in), 2 (MEI) or 3 (ME/EPP)'],
    [!isMeEpp || ['1', '2', '3'].includes(vars.ISSUER_SIMPLES_APURATION), 'ISSUER_SIMPLES_APURATION: 1, 2 or 3'],
    [!isMeEpp || SIMPLES_RATE.test(vars.ISSUER_SIMPLES_TOTAL_TAX_PERCENT ?? ''), 'ISSUER_SIMPLES_TOTAL_TAX_PERCENT: the approximate Simples rate, e.g. "6.00"'],
    [/^\d{1,5}$/.test(vars.DPS_SERIES ?? ''), 'DPS_SERIES: up to 5 digits'],
    [!hasIbsCbs || /^\d{6}$/.test(vars.IBSCBS_OPERATION_CODE ?? ''), 'IBSCBS_OPERATION_CODE: the 6-digit cIndOp (set the three IBSCBS_* vars, or none)'],
    [!hasIbsCbs || /^\d{3}$/.test(vars.IBSCBS_CST ?? ''), 'IBSCBS_CST: the 3-digit CST (set the three IBSCBS_* vars, or none)'],
    [!hasIbsCbs || /^\d{6}$/.test(vars.IBSCBS_CLASS_CODE ?? ''), 'IBSCBS_CLASS_CODE: the 6-digit cClassTrib (set the three IBSCBS_* vars, or none)'],
  ]
  return checks.filter(([isValid]) => !isValid).map(([, problem]) => problem)
}

export const configFrom = (vars: IssuerVars): Config => {
  const problems = configProblems(vars)
  if (problems.length) throw notaError(503, `fix the vars in wrangler.jsonc: ${problems.join('; ')}`)
  const issuer: Issuer = {
    cnpj: vars.ISSUER_CNPJ,
    cityCode: vars.ISSUER_CITY_CODE,
    municipalSubscription: vars.ISSUER_MUNICIPAL_SUBSCRIPTION || undefined,
    simplesNacionalOption: vars.ISSUER_SIMPLES_OPTION as Issuer['simplesNacionalOption'],
    simplesNacionalApuration: (vars.ISSUER_SIMPLES_APURATION || undefined) as Issuer['simplesNacionalApuration'],
    simplesNacionalTotalTaxPercent: vars.ISSUER_SIMPLES_TOTAL_TAX_PERCENT || undefined,
  }
  const ibsCbs: IbsCbs | undefined = vars.IBSCBS_OPERATION_CODE
    ? { operationCode: vars.IBSCBS_OPERATION_CODE, cst: vars.IBSCBS_CST, classCode: vars.IBSCBS_CLASS_CODE }
    : undefined
  return { environment: vars.NFSE_ENVIRONMENT as Environment, issuer, series: vars.DPS_SERIES, ...(ibsCbs ? { ibsCbs } : {}) }
}

/** What is not wrong but will be: without the IBS/CBS codes, notas from 1/1/2027 lack the IBSCBS group. */
export const configWarnings = (vars: IssuerVars): string[] =>
  vars.IBSCBS_OPERATION_CODE || vars.IBSCBS_CST || vars.IBSCBS_CLASS_CODE
    ? []
    : ['IBSCBS_OPERATION_CODE, IBSCBS_CST and IBSCBS_CLASS_CODE: not set; the IBSCBS group is required for the Simples Nacional from 2027-01-01']
