import { describe, it, expect } from 'vitest'
import { parseMessage, parseAmount, parseDateToken, findCategoryByHint } from './telegramParser.js'

const ctx = {
  today: '2026-12-18',
  accounts: [
    { id: 'nu', name: 'Nubank' },
    { id: 'itau', name: 'Itaú Personnalité' },
  ],
}

describe('parseAmount', () => {
  it('aceita vírgula, milhar e ponto decimal', () => {
    expect(parseAmount('150,50')).toBe(15050)
    expect(parseAmount('1.234,56')).toBe(123456)
    expect(parseAmount('150.50')).toBe(15050)
    expect(parseAmount('1.500')).toBe(150000)
    expect(parseAmount('R$80')).toBe(8000)
    expect(parseAmount('abc')).toBeNull()
    expect(parseAmount('0')).toBeNull()
  })
})

describe('parseDateToken', () => {
  it('entende ontem, anteontem e dd/mm', () => {
    expect(parseDateToken('ontem', ctx.today)).toBe('2026-12-17')
    expect(parseDateToken('anteontem', ctx.today)).toBe('2026-12-16')
    expect(parseDateToken('15/12', ctx.today)).toBe('2026-12-15')
    expect(parseDateToken('15/12/25', ctx.today)).toBe('2025-12-15')
    expect(parseDateToken('31/02', ctx.today)).toBeNull()
  })
  it('dd/mm no futuro vira o ano passado', () => {
    expect(parseDateToken('28/12', '2027-01-03')).toBe('2026-12-28')
  })
})

describe('parseMessage', () => {
  it('despesa simples no crédito (forma decidida depois)', () => {
    const p = parseMessage('150,50 ifood', ctx)!
    expect(p).toMatchObject({ kind: 'despesa', amount: 15050, description: 'ifood', paymentMethod: null, date: '2026-12-18', installments: 1 })
  })
  it('prefixo, dependente, categoria, data e parcelas', () => {
    const p = parseMessage('pix 1200 tv sala @maria #eletro ontem 10x', ctx)!
    expect(p).toMatchObject({
      paymentMethod: 'pix',
      amount: 120000,
      description: 'tv sala',
      dependentName: 'maria',
      categoryHint: 'eletro',
      date: '2026-12-17',
      installments: 10,
    })
  })
  it('receita com + e reembolso com -', () => {
    expect(parseMessage('+3500 salário', ctx)).toMatchObject({ kind: 'receita', amount: 350000, installments: 1 })
    expect(parseMessage('-50 estorno uber', ctx)).toMatchObject({ kind: 'despesa', amount: -5000 })
  })
  it('reconhece a conta pelo nome no fim, com ou sem "no"', () => {
    expect(parseMessage('45 almoço nubank', ctx)).toMatchObject({ accountId: 'nu', description: 'almoço' })
    expect(parseMessage('45 almoço no nubank', ctx)).toMatchObject({ accountId: 'nu', description: 'almoço' })
    expect(parseMessage('99 jantar itau personnalite', ctx)).toMatchObject({ accountId: 'itau', description: 'jantar' })
  })
  it('não usa a conta se ela for a descrição inteira', () => {
    expect(parseMessage('30 nubank', ctx)).toMatchObject({ accountId: null, description: 'nubank' })
  })
  it('recusa mensagens sem valor ou sem descrição', () => {
    expect(parseMessage('oi tudo bem', ctx)).toBeNull()
    expect(parseMessage('150', ctx)).toBeNull()
    expect(parseMessage('pix 150', ctx)).toBeNull()
  })
})

describe('findCategoryByHint', () => {
  const cats = [
    { id: '1', name: 'Alimentação' },
    { id: '2', name: 'Transporte' },
    { id: '3', name: 'Casa e reformas' },
  ]
  it('igual, começa com, contém (sem acento)', () => {
    expect(findCategoryByHint('alimentacao', cats)?.id).toBe('1')
    expect(findCategoryByHint('trans', cats)?.id).toBe('2')
    expect(findCategoryByHint('reformas', cats)?.id).toBe('3')
    expect(findCategoryByHint('lazer', cats)).toBeNull()
  })
})
