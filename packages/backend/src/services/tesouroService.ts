/**
 * Preços do Tesouro Direto (marcação a mercado), de graça, pelos dados abertos
 * do Tesouro Transparente. O arquivo traz o histórico diário de todos os
 * títulos; guardamos só o preço mais recente de cada título (tipo + vencimento).
 *
 * O download é grande (alguns MB), então fica em cache por 12 horas. Se falhar,
 * quem chama usa a estimativa pela taxa contratada.
 */

const DEFAULT_URL =
  'https://www.tesourotransparente.gov.br/ckan/dataset/df56aa42-484a-4a59-8184-7676580c81e3/resource/796d2059-14e9-44e3-80c9-2d9e30b405c1/download/PrecoTaxaTesouroDireto.csv'
const CACHE_MS = 12 * 60 * 60 * 1000
const FAIL_RETRY_MS = 30 * 60 * 1000

export interface BondPrice {
  bondType: string      // ex.: 'Tesouro IPCA+'
  maturityDate: string  // YYYY-MM-DD
  baseDate: string      // YYYY-MM-DD (dia do preço)
  buyRate: number | null   // % a.a. de compra
  sellRate: number | null  // % a.a. de venda
  buyPrice: number | null  // R$ por título (compra)
  sellPrice: number | null // R$ por título (venda)
  basePrice: number        // R$ por título (PU base: o que o Tesouro usa como saldo)
}

export function bondKey(bondType: string, maturityDate: string): string {
  return `${bondType.trim().toLowerCase()}|${maturityDate}`
}

function brDate(v: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v.trim())
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}

function brNumber(v: string | undefined): number | null {
  if (v === undefined) return null
  const t = v.trim()
  if (!t) return null
  const n = Number(t.replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

/**
 * Lê o CSV (separado por ";", números com vírgula, datas dd/mm/aaaa) e devolve
 * o preço mais recente de cada título.
 */
export function parseTesouroCsv(text: string): Map<string, BondPrice> {
  const lines = text.split(/\r?\n/)
  const header = (lines.shift() ?? '').replace(/^\uFEFF/, '').split(';').map((h) => h.trim().toLowerCase())
  const col = (name: string) => header.indexOf(name)
  const iType = col('tipo titulo')
  const iMat = col('data vencimento')
  const iBase = col('data base')
  const iBuyRate = col('taxa compra manha')
  const iSellRate = col('taxa venda manha')
  const iBuy = col('pu compra manha')
  const iSell = col('pu venda manha')
  const iPu = col('pu base manha')
  if (iType < 0 || iMat < 0 || iBase < 0 || iPu < 0) throw new Error('Formato do arquivo do Tesouro mudou.')

  const out = new Map<string, BondPrice>()
  for (const line of lines) {
    if (!line) continue
    const c = line.split(';')
    const maturityDate = brDate(c[iMat] ?? '')
    const baseDate = brDate(c[iBase] ?? '')
    const basePrice = brNumber(c[iPu])
    if (!maturityDate || !baseDate || basePrice === null || basePrice <= 0) continue
    const bondType = (c[iType] ?? '').trim()
    const key = bondKey(bondType, maturityDate)
    const prev = out.get(key)
    if (prev && prev.baseDate >= baseDate) continue
    out.set(key, {
      bondType,
      maturityDate,
      baseDate,
      buyRate: brNumber(c[iBuyRate]),
      sellRate: brNumber(c[iSellRate]),
      buyPrice: brNumber(c[iBuy]),
      sellPrice: brNumber(c[iSell]),
      basePrice,
    })
  }
  return out
}

let cache: { at: number; prices: Map<string, BondPrice> } | null = null
let lastFailure = 0
let inflight: Promise<Map<string, BondPrice> | null> | null = null

/** Preços atuais (cache de 12h). Devolve null se não deu para baixar. */
export async function getBondPrices(): Promise<Map<string, BondPrice> | null> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.prices
  if (Date.now() - lastFailure < FAIL_RETRY_MS) return cache?.prices ?? null
  if (inflight) return inflight
  inflight = (async () => {
    try {
      const res = await fetch(process.env.TESOURO_CSV_URL || DEFAULT_URL, { signal: AbortSignal.timeout(60_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      // O arquivo vem em latin1 na maioria das vezes; os nomes dos títulos não têm acento
      const prices = parseTesouroCsv(buf.toString('latin1'))
      cache = { at: Date.now(), prices }
      return prices
    } catch (err) {
      lastFailure = Date.now()
      console.error('Tesouro: falha ao baixar preços', err instanceof Error ? err.message : err)
      return cache?.prices ?? null
    } finally {
      inflight = null
    }
  })()
  return inflight
}

/** Títulos que ainda não venceram, com o preço do último dia disponível. */
export async function listCurrentBonds(): Promise<BondPrice[]> {
  const prices = await getBondPrices()
  if (!prices) return []
  const all = [...prices.values()]
  const latest = all.reduce((m, p) => (p.baseDate > m ? p.baseDate : m), '')
  return all
    .filter((p) => p.baseDate === latest && p.maturityDate > latest)
    .sort((a, b) => a.bondType.localeCompare(b.bondType) || a.maturityDate.localeCompare(b.maturityDate))
}

/** Só para testes. */
export function __setBondPricesForTest(prices: Map<string, BondPrice> | null): void {
  cache = prices ? { at: Date.now(), prices } : null
  lastFailure = 0
}
