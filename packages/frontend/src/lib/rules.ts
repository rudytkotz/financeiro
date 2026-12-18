/**
 * Sugere o texto de uma regra a partir de uma descrição: tira números,
 * asteriscos e códigos e fica com as primeiras palavras significativas.
 * "UBER *TRIP 123" → "UBER" · "PAG*IFOOD SP" → "IFOOD" · "Farmácia São João" → "Farmácia São João"
 */
export function suggestRuleText(description: string): string {
  const words = description
    .replace(/[*#/\\|_-]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}&.]/gu, ''))
    .filter((w) => w.length >= 2 && !/\d/.test(w))
    // prefixos de maquininha/gateway que não identificam o estabelecimento
    .filter((w) => !['pag', 'pg', 'mp', 'ec', 'sumup', 'pagseguro', 'ifd', 'dl', 'br', 'sp', 'rj'].includes(w.toLowerCase()))
  if (words.length === 0) return description.trim().slice(0, 30)
  const first = words[0]
  // Uma palavra forte basta; senão, junta até 3
  return (first.length >= 4 ? first : words.slice(0, 3).join(' ')).slice(0, 60)
}
