import { cleanTaxId } from './tax-id.ts'

/**
 * Builds the NFS-e Nacional documents (DPS and the cancellation event) as XML in canonical form, which
 * the container signs as is: no whitespace between tags, no self-closing tags, text escaped.
 */

export type Environment = 'production' | 'restricted'

export interface Issuer {
  cnpj: string
  /** IBGE code of the city where the CNPJ is established (cLocEmi). */
  cityCode: string
  /** Only when the city has the company in its complementary register (CNC); otherwise the DPS is rejected. */
  municipalSubscription?: string
  /** 1 = not opted in, 2 = MEI, 3 = ME/EPP. */
  simplesNacionalOption: '1' | '2' | '3'
  /** ME/EPP only: 1 = federal and municipal taxes through the Simples. */
  simplesNacionalApuration?: '1' | '2' | '3'
  /** ME/EPP only: approximate Simples Nacional rate shown on the nota (Lei 12.741), e.g. "6.00". */
  simplesNacionalTotalTaxPercent?: string
}

/** Address of a taker abroad (endExt). */
export interface ForeignAddress {
  /** ISO 3166-1 alpha-2 code, never "BR" (rule E0246). */
  country: string
  postalCode: string
  city: string
  /** State, province or region. */
  region: string
  street: string
  number: string
  complement?: string
  /** Neighbourhood; the layout requires one, so it defaults to the city. */
  district?: string
}

/** A taker abroad: identified by its foreign tax id (NIF) or by why it has none. */
export interface ForeignTaker {
  nif?: string
  /** When there is no NIF: 1 = exempt from a NIF, 2 = NIF not required. */
  noNifReason?: '1' | '2'
  /** Required with a NIF (rule E0242); optional without one. */
  address?: ForeignAddress
}

/**
 * The address of a taker in Brazil. Required when IBS and CBS are due where the taker lives (rule E0239), which is the
 * case of most services (cIndOp 100301).
 */
export interface NationalAddress {
  /** CEP, 8 digits. */
  postalCode: string
  /** IBGE code of the city, 7 digits. */
  cityCode: string
  street: string
  number: string
  complement?: string
  /** Neighbourhood. */
  district: string
}

/** A taker in Brazil (`taxId`) or abroad (`abroad`); one of the two. */
export interface Taker {
  /** CPF (11 digits) or CNPJ (14 characters, letters allowed in the first 12). */
  taxId?: string
  /** Only for a taker in Brazil; a taker abroad has its address in `abroad`. */
  address?: NationalAddress
  abroad?: ForeignTaker
  name: string
  /** Digits only, 6 to 20. */
  phone?: string
  email?: string
}

/**
 * Export of services (tribISSQN = 3, no ISSQN) and the foreign trade group (comExt). The service is always
 * provided from the issuer's city, so the government asks for the country where its result happens.
 */
export interface ServiceExport {
  /** ISO 3166-1 alpha-2 code of the country where the result of the service happens (cPaisResult), never "BR". */
  resultCountry: string
  /** BACEN currency code, 3 digits: "220" US dollar, "978" euro, "540" pound sterling. */
  currency: string
  /** Value in that currency, in cents. */
  foreignValueCents: number
  /** 1 = cross-border (default), 2 = consumption in Brazil, 3 = commercial presence abroad, 4 = temporary movement of people. */
  mode?: '1' | '2' | '3' | '4'
  /** Link between issuer and taker: 0 = none (default), 1 to 6 as in the layout. */
  relationship?: '0' | '1' | '2' | '3' | '4' | '5' | '6'
  /** Foreign trade support the issuer used (mecAFComexP); "01" = none (default). */
  issuerSupport?: string
  /** Foreign trade support the taker used (mecAFComexT); "01" = none (default). */
  takerSupport?: string
  /** Share the nota with the Secretaria de Comércio Exterior (MDIC); default false. */
  shareWithMdic?: boolean
}

/**
 * IBS and CBS (tax reform), as the issuer declares them in the DPS: only the classification of the operation. The
 * government computes the rates and values and returns them in the NFS-e. Required for the Simples Nacional from
 * 1/1/2027. The codes come from the official tables; ask the accountant.
 */
export interface IbsCbs {
  /** Código indicador da operação (cIndOp), 6 digits. */
  operationCode: string
  /** Código de Situação Tributária (CST), 3 digits. */
  cst: string
  /** Código de Classificação Tributária (cClassTrib), 6 digits. */
  classCode: string
  /** Operation for personal use or consumption (indFinal, art. 57); left out when undefined. */
  personalUse?: boolean
}

export interface DpsInput {
  environment: Environment
  issuer: Issuer
  series: string
  number: number
  issuedAt: Date
  /** Date the service was provided, YYYY-MM-DD; never after `issuedAt`. */
  competence: string
  taker?: Taker
  /** National service code (cTribNac), 6 digits, e.g. "080201". */
  serviceCode: string
  /** NBS code, 9 digits, e.g. "122051900". */
  nbsCode?: string
  description: string
  valueCents: number
  export?: ServiceExport
  /** The nota this DPS replaces; the government cancels it once the new one is issued. */
  replaces?: Replacement
  /** The IBSCBS group; left out when undefined. */
  ibsCbs?: IbsCbs
}

export interface Replacement {
  /** Access key of the nota being replaced, 50 digits. */
  accessKey: string
  /** 01 to 05 as in the layout, or 99 = other (then `reason` is required). */
  reasonCode: '01' | '02' | '03' | '04' | '05' | '99'
  /** 15 to 255 characters. */
  reason?: string
}

export const NFSE_NS = 'http://www.sped.fazenda.gov.br/nfse'
/**
 * Version of the layout each environment runs: production is on 1.01; produção restrita moved to 1.02 (NT 009,
 * schemas of 8/12/2026). When production moves too, change it here and the 1.02 branches below apply to both.
 */
const LAYOUT_VERSION: Record<Environment, string> = { production: '1.01', restricted: '1.02' }
/** Only layout 1.02 takes letters in the CNPJ and in the access key; 1.01 rejects them in the schema. */
export const acceptsLetters = (environment: Environment): boolean => LAYOUT_VERSION[environment] !== '1.01'
const APP_VERSION = 'emissor-nfse-1'
const TAX_ID_CNPJ = '2'

export const hosts = {
  production: { sefin: 'sefin.nfse.gov.br', adn: 'adn.nfse.gov.br' },
  restricted: { sefin: 'sefin.producaorestrita.nfse.gov.br', adn: 'adn.producaorestrita.nfse.gov.br' },
} as const satisfies Record<Environment, { sefin: string; adn: string }>

const escapeXml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const el = (name: string, content: string | readonly string[]): string =>
  `<${name}>${typeof content === 'string' ? escapeXml(content) : content.join('')}</${name}>`

/** The optional element only when `content` is present. */
const opt = (name: string, content: string | undefined): string => (content ? el(name, content) : '')

const digits = (text: string): string => text.replace(/\D/g, '')

/** Brasília time (UTC-3, no daylight saving since 2019) in the layout's format. */
export const brasiliaDateTime = (date: Date): string =>
  `${new Date(date.getTime() - 3 * 3_600_000).toISOString().slice(0, 19)}-03:00`

export const brasiliaDate = (date: Date): string => brasiliaDateTime(date).slice(0, 10)

/** "DPS" + city (7) + inscription type (1) + CNPJ (14) + series (5) + number (15). */
export const dpsId = (issuer: Issuer, series: string, number: number): string =>
  `DPS${issuer.cityCode}${TAX_ID_CNPJ}${cleanTaxId(issuer.cnpj)}${series.padStart(5, '0')}${String(number).padStart(15, '0')}`

const centsToDecimal = (cents: number): string => (cents / 100).toFixed(2)

const text = (value: string, max: number): string => value.trim().slice(0, max)

const foreignAddressXml = (address: ForeignAddress): string =>
  el('end', [
    el('endExt', [
      el('cPais', address.country.toUpperCase()),
      el('cEndPost', text(address.postalCode, 11)),
      el('xCidade', text(address.city, 60)),
      el('xEstProvReg', text(address.region, 60)),
    ]),
    el('xLgr', text(address.street, 255)),
    el('nro', text(address.number, 60)),
    opt('xCpl', address.complement && text(address.complement, 156)),
    el('xBairro', text(address.district || address.city, 60)),
  ])

const nationalAddressXml = (address: NationalAddress): string =>
  el('end', [
    el('endNac', [el('cMun', address.cityCode), el('CEP', digits(address.postalCode))]),
    el('xLgr', text(address.street, 255)),
    el('nro', text(address.number, 60)),
    opt('xCpl', address.complement && text(address.complement, 156)),
    el('xBairro', text(address.district, 60)),
  ])

const takerXml = (taker: Taker): string => {
  const { abroad } = taker
  const taxId = cleanTaxId(taker.taxId ?? '')
  return el('toma', [
    abroad
      ? abroad.nif
        ? el('NIF', text(abroad.nif, 40))
        : el('cNaoNIF', abroad.noNifReason ?? '2')
      : el(taxId.length === 14 ? 'CNPJ' : 'CPF', taxId),
    el('xNome', text(taker.name, 300)),
    abroad?.address ? foreignAddressXml(abroad.address) : taker.address ? nationalAddressXml(taker.address) : '',
    opt('fone', taker.phone && digits(taker.phone)),
    opt('email', taker.email && text(taker.email, 80)),
  ])
}

// Movement of goods (movTempBens) is always 1 = none, which forbids nDI and nRE (rule E0354).
// Layout 1.02 dropped vServMoeda; its optional nFatura/vFatura are only for when an act requires them, so none is sent.
const foreignTradeXml = (environment: Environment, exp: ServiceExport): string =>
  el('comExt', [
    el('mdPrestacao', exp.mode ?? '1'),
    el('vincPrest', exp.relationship ?? '0'),
    el('tpMoeda', exp.currency),
    environment === 'production' ? el('vServMoeda', centsToDecimal(exp.foreignValueCents)) : '',
    el('mecAFComexP', exp.issuerSupport ?? '01'),
    el('mecAFComexT', exp.takerSupport ?? '01'),
    el('movTempBens', '1'),
    el('mdic', exp.shareWithMdic ? '1' : '0'),
  ])

// An export has no ISSQN: no retention (E0580), no rate (E0602); the result country is required (E0590).
const municipalTaxXml = (exp: ServiceExport | undefined): string =>
  el(
    'tribMun',
    exp
      ? [el('tribISSQN', '3'), el('cPaisResult', exp.resultCountry.toUpperCase()), el('tpRetISSQN', '1')]
      : [el('tribISSQN', '1'), el('tpRetISSQN', '1')],
  )

const totalTaxXml = (issuer: Issuer): string => {
  // ME/EPP must state the approximate Simples rate; MEI and non-opted-in cannot (rules E0710–E0713).
  if (issuer.simplesNacionalOption === '3') return el('totTrib', [el('pTotTribSN', issuer.simplesNacionalTotalTaxPercent ?? '0')])
  return el('totTrib', [el('indTotTrib', '0')])
}

/**
 * The IBSCBS group. The two layouts differ: production (1.01) has finNFSe and indDest here and CST/cClassTrib inside
 * gIBSCBS; produção restrita (1.02) moved finNFSe and indDest to infDPS and CST/cClassTrib straight into trib. The
 * recipient is always the taker (indDest = 0): the API has no separate recipient.
 */
const ibsCbsXml = (environment: Environment, ibsCbs: IbsCbs): string => {
  const classification = [el('CST', ibsCbs.cst), el('cClassTrib', ibsCbs.classCode)]
  return el('IBSCBS', [
    environment === 'production' ? el('finNFSe', '0') : '',
    ibsCbs.personalUse === undefined ? '' : el('indFinal', ibsCbs.personalUse ? '1' : '0'),
    el('cIndOp', ibsCbs.operationCode),
    environment === 'production' ? el('indDest', '0') : '',
    el('valores', [el('trib', environment === 'production' ? [el('gIBSCBS', classification)] : classification)]),
  ])
}

export const buildDps = (input: DpsInput): { id: string; xml: string } => {
  const { issuer } = input
  const id = dpsId(issuer, input.series, input.number)
  const isMeEpp = issuer.simplesNacionalOption === '3'
  const description = input.description.trim().slice(0, 2000)
  const body = [
    el('tpAmb', input.environment === 'production' ? '1' : '2'),
    el('dhEmi', brasiliaDateTime(input.issuedAt)),
    el('verAplic', APP_VERSION),
    el('serie', input.series.padStart(5, '0')),
    el('nDPS', String(input.number)),
    el('dCompet', input.competence),
    el('tpEmit', '1'),
    // Layout 1.02 (produção restrita) requires finNFSe here.
    input.environment === 'restricted' ? el('finNFSe', '0') : '',
    el('cLocEmi', issuer.cityCode),
    input.replaces
      ? el('subst', [
          el('chSubstda', input.replaces.accessKey),
          el('cMotivo', input.replaces.reasonCode),
          input.replaces.reason ? el('xMotivo', input.replaces.reason.trim().padEnd(15, '.').slice(0, 255)) : '',
        ])
      : '',
    el('prest', [
      el('CNPJ', cleanTaxId(issuer.cnpj)),
      opt('IM', issuer.municipalSubscription),
      el('regTrib', [
        el('opSimpNac', issuer.simplesNacionalOption),
        isMeEpp ? el('regApTribSN', issuer.simplesNacionalApuration ?? '1') : '',
        el('regEspTrib', '0'),
      ]),
    ]),
    input.taker ? takerXml(input.taker) : '',
    // Layout 1.02 requires indDest on every DPS, right after the taker: the recipient is the taker (0).
    input.environment === 'restricted' ? el('indDest', '0') : '',
    el('serv', [
      el('locPrest', [el('cLocPrestacao', issuer.cityCode)]),
      // Production (1.01) has cNBS after the description; layout 1.02 moved it before.
      el(
        'cServ',
        input.environment === 'production'
          ? [el('cTribNac', input.serviceCode), el('xDescServ', description), opt('cNBS', input.nbsCode)]
          : [el('cTribNac', input.serviceCode), opt('cNBS', input.nbsCode), el('xDescServ', description)],
      ),
      input.export ? foreignTradeXml(input.environment, input.export) : '',
    ]),
    el('valores', [
      el('vServPrest', [el('vServ', centsToDecimal(input.valueCents))]),
      el('trib', [municipalTaxXml(input.export), totalTaxXml(issuer)]),
    ]),
    input.ibsCbs ? ibsCbsXml(input.environment, input.ibsCbs) : '',
  ].join('')
  return {
    id,
    xml: `<?xml version="1.0" encoding="UTF-8"?><DPS xmlns="${NFSE_NS}" versao="${LAYOUT_VERSION[input.environment]}"><infDPS Id="${id}">${body}</infDPS></DPS>`,
  }
}

export interface CancellationInput {
  environment: Environment
  issuer: Issuer
  accessKey: string
  at: Date
  /** 1 = error in the issue, 2 = service not provided, 9 = other. */
  reasonCode: '1' | '2' | '9'
  /** 15 to 255 characters. */
  reason: string
}

const CANCELLATION_EVENT = '101101'

export const buildCancellation = (input: CancellationInput): string => {
  const id = `PRE${input.accessKey}${CANCELLATION_EVENT}`
  const body = [
    el('tpAmb', input.environment === 'production' ? '1' : '2'),
    el('verAplic', APP_VERSION),
    el('dhEvento', brasiliaDateTime(input.at)),
    el('CNPJAutor', cleanTaxId(input.issuer.cnpj)),
    el('chNFSe', input.accessKey),
    el(`e${CANCELLATION_EVENT}`, [
      el('xDesc', 'Cancelamento de NFS-e'),
      el('cMotivo', input.reasonCode),
      el('xMotivo', input.reason.trim().padEnd(15, '.').slice(0, 255)),
    ]),
  ].join('')
  return `<?xml version="1.0" encoding="UTF-8"?><pedRegEvento xmlns="${NFSE_NS}" versao="${LAYOUT_VERSION[input.environment]}"><infPedReg Id="${id}">${body}</infPedReg></pedRegEvento>`
}

export const unescapeXml = (text: string): string =>
  text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

/** First match of `<tag>value</tag>` in an XML document. */
export const xmlValue = (xml: string, tag: string): string | undefined => xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1]
