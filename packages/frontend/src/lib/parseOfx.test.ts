import { describe, it, expect } from 'vitest'
import { parseOfxString, parseCsvString } from './parseCsv'

const OFX = `OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261205120000[-3:BRT]<TRNAMT>-45.90<FITID>1<MEMO>PADARIA CENTRAL</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261206<TRNAMT>3500.00<FITID>2<NAME>SALARIO</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>xx<TRNAMT>-1<MEMO>RUIM</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`

describe('OFX', () => {
  it('lê os lançamentos e inverte o sinal (gasto positivo)', () => {
    const r = parseOfxString(OFX)
    expect(r.valid).toEqual([
      { date: '2026-12-05', description: 'PADARIA CENTRAL', amount: 4590 },
      { date: '2026-12-06', description: 'SALARIO', amount: -350000 },
    ])
    expect(r.invalidCount).toBe(1)
  })
})

describe('CSV com colunas desconhecidas', () => {
  const csv = 'Dt Lanc;Historico;Montante\n05/12/26;Mercado;-123,40\n06/12/2026;Pix recebido;50,00'
  it('pede o mapeamento e depois lê com o modelo', () => {
    const first = parseCsvString(csv)
    expect(first.needsMapping?.headers).toEqual(['Dt Lanc', 'Historico', 'Montante'])
    const r = parseCsvString(csv, { date: 'Dt Lanc', description: 'Historico', value: 'Montante', invertSign: true })
    expect(r.valid).toEqual([
      { date: '2026-12-05', description: 'Mercado', amount: 12340 },
      { date: '2026-12-06', description: 'Pix recebido', amount: -5000 },
    ])
  })
})
