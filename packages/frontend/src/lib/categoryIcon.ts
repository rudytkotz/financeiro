import {
  Utensils, ShoppingCart, Car, Home, HeartPulse, Gamepad2, GraduationCap, Shirt, Repeat, PawPrint,
  Plane, Beer, Sparkles, Gift, Briefcase, Laptop, TrendingUp, ShoppingBag, Tag, Fuel, Baby, Smartphone,
  Zap, Dumbbell, Wallet, ArrowLeftRight, Receipt, Landmark, type LucideIcon,
} from 'lucide-react'

// Palavra-chave no nome da categoria → ícone (comparação sem acento e minúscula)
const RULES: [RegExp, LucideIcon][] = [
  [/mercado|supermerc/, ShoppingCart],
  [/aliment|restaur|comida|ifood|lanche/, Utensils],
  [/bar(es)?\b|bebida/, Beer],
  [/combust|gasolina|posto/, Fuel],
  [/transport|uber|carro|veicul|estacion/, Car],
  [/moradia|casa|aluguel|condom/, Home],
  [/luz|energia|agua|gas\b|internet|conta(s)? de/, Zap],
  [/saude|farmac|medic|hospital|plano de/, HeartPulse],
  [/academia|esporte|fitness/, Dumbbell],
  [/lazer|hobb|jogo|diversao|entreten/, Gamepad2],
  [/educa|escola|curso|faculdade/, GraduationCap],
  [/roupa|vestu|moda/, Shirt],
  [/assinatura|servico|streaming/, Repeat],
  [/pet|animal|veterin/, PawPrint],
  [/viage|hotel|passage/, Plane],
  [/cuidado|beleza|salao|cabel/, Sparkles],
  [/presente|doac/, Gift],
  [/salario|pagamento|holerite/, Briefcase],
  [/freela|autonom|servicos prestados/, Laptop],
  [/rendimento|invest|dividend|juros/, TrendingUp],
  [/compra|shopping|loja|eletron/, ShoppingBag],
  [/filho|crianca|bebe/, Baby],
  [/celular|telefon/, Smartphone],
  [/imposto|taxa|tarifa|iof/, Landmark],
  [/transfer/, ArrowLeftRight],
  [/fatura|boleto|conta/, Receipt],
  [/receita|renda|entrada/, Wallet],
]

function normalize(s: string) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

/** Ícone que representa a categoria, pelo nome. */
export function categoryIcon(name: string | null | undefined): LucideIcon {
  if (!name) return Tag
  const n = normalize(name)
  for (const [re, icon] of RULES) if (re.test(n)) return icon
  return Tag
}

const FALLBACK = ['#6366f1', '#ec4899', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ef4444', '#14b8a6', '#f97316', '#84cc16']

/** Cor da categoria (a cadastrada ou uma estável a partir do nome). */
export function categoryColor(name: string | null | undefined, color?: string | null): string {
  if (color) return color
  if (!name) return '#9ca3af'
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return FALLBACK[h % FALLBACK.length]
}
