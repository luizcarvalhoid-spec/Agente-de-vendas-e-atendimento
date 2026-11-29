import type { ToolOrchestratorGroundingRequirement } from './tool-orchestrator.js'

export type ChatPresentationIntent =
  | 'text'
  | 'recommendation'
  | 'comparison'

export interface ChatGroundingPlan {
  groundingRequirement: Exclude<ToolOrchestratorGroundingRequirement, 'any'>
  presentationIntent: ChatPresentationIntent
  undetermined?: true
}

export interface ProductIntentVocabulary {
  readonly productSignals: readonly RegExp[]
  readonly requestedProduct: RegExp
}

function normalize(value: string) {
  return value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

const conversationalMessages = new Set([
  'ajuda',
  'boa noite',
  'boa tarde',
  'bom dia',
  'como voce pode ajudar',
  'obrigada',
  'obrigado',
  'oi',
  'ola',
  'quem e voce',
  'tudo bem',
])

const productSignals = [
  /\b(?:produtos?|kit)\b/,
  /\b(?:preco|custa|custar|pagar|valor|orcamento|limite|caro|barato|bolso)\b/,
  /\b(?:estoque|disponivel|disponibilidade|pronta entrega)\b/,
  /\b(?:recomenda|recomendacao|indica|indicado|me recomende|me indique|escolher|escolho|combina comigo|melhor opcao)\b/,
]

const faqSignals = [
  /\b(?:frete|envio|entreg(?:a|am|ar|ue)|transportadora|receber|prazo de entrega)\b/,
  /\b(?:troca|trocar|devolucao|devolver|desistir|reembolso|estorno|danificado)\b/,
  /\b(?:pagamento|forma de pagar|parcelamento|pix|cartao|boleto)\b/,
  /\b(?:pedido|cancelar pedido|rastreamento|rastrear)\b/,
  /\b(?:politica|privacidade|dados pessoais|atacado|fidelidade|embalagem para presente)\b/,
]

const comparisonSignals = [
  /\bcompar(?:a|ar|acao|e)\b/,
  /\bdiferenca entre\b/,
  /\bqual dos dois\b/,
]

const recommendationSignals = [
  /\b(?:recomenda|recomendacao|indica|indicado|me recomende|me indique|escolher|escolho|melhor opcao)\b/,
  /\bo que combina comigo\b/,
]

const requestPrefix = /^(?:(?:ola|oi|bom dia|boa tarde|boa noite|por favor|entao|agora|na verdade|tambem|mudando de assunto|estou indecis[oa]|retomando|mudei|so|apenas|para agilizar o atendimento|e|mas) )+/
const commercialRequests = [
  /^(?:quero|queria|gostaria|preciso|procuro|busco|(?:estou|to) (?:procurando|buscando)|prefiro|meu limite|meu orcamento|ate|no maximo)\b/,
  /^(?:qual|quais|quanto|qto|como|onde|quando|o que|por que|sera que|se eu|e se|posso|consigo)\b/,
  /^(?:me )?(?:recomende|indique|compare|mostre|diga|ajude a escolher|saber)\b/,
  /^(?:tem|ainda tem|esta|existe|ha|vende|envia|entrega|aceita|pode|poderia)\b/,
  /^(?:voces?|a loja) (?:tem|vendem?|oferecem?|fazem?|enviam?|entregam?|aceitam?|trabalham?|guardam?|usam?|coletam?)\b/,
]
const standaloneTopic = /^(?:e )?(?:frete(?: gratis)?|envio|entrega|troca|devolucao|pagamento|pix|boleto|prazo de entrega|privacidade|estoque|preco)(?: de voces)?$/
const productRequest = /\b(?:quero|queria|procuro|busco|procurando|buscando|preciso de|(?:me )?(?:recomende|indique|mostre))\b/
const productFact = /^(?:(?:qual|quais) (?:e |sao )?(?:o |a |os |as )?(?:estoque|disponibilidade|ingredientes?|formula|composicao|preco d[oa] (?!frete|envio|entrega))|(?:ainda )?tem estoque|esta disponivel|(?:quanto|qto) custa (?:o|a|um|uma) (?!frete|envio|entrega))\b/
const asksForSelection = /^(?:quero|queria|preciso de|procuro|busco|(?:estou|to) (?:procurando|buscando)|prefiro|(?:me )?(?:recomende|indique|compare|mostre))\b(?! (?:saber|entender|confirmar|informacoes|explicacoes|detalhes|frete|entrega|troca|devolucao|reembolso|cupom|desconto)\b)/
const mixedPolicyRequest = /\b(?:(?:com|sem) frete(?: gratis)?|(?:e|tambem) (?:o |a |os |as )?(?:frete|entrega|prazo de entrega|politica de troca|formas de pagamento))\b/

const nonCommercialRequests = [
  /^(?:(?:quero|queria) que (?:voce )?)?(?:(?:so|apenas) )?(?:diga|escreva|repita) (?:a |o )?(?:palavra|termo|expressao)\b/,
  /^(?:como (?:voce )?(?:interpreta|entende|escreve|pronuncia)|o que significa) (?:a |o )?(?:palavra|termo|expressao)\b/,
  /^(?:quero|queria|vamos) (?:so |apenas )?conversar$/,
  /^nao consulte (?:o catalogo|a loja)$/,
]

export function isNonCommercialClause(message: string) {
  return matchesAny(normalize(message).replace(requestPrefix, ''), nonCommercialRequests)
}

export function groundingClauses(message: string) {
  return message.split(/(?<=[.!?])\s+|(?<=;)\s*|[:,]\s*(?=(?:e\s+)?(?:qual|quais|quanto|como|ser[aá] que|se eu)\b)|\s+e\s+(?=(?:tamb[eé]m\s+)?(?:qual|quais|quanto|como|diga|saber|(?:queria|quero) saber|voc[eê]s (?:entregam|enviam|aceitam))\b)/i)
    .filter((clause) => clause.trim() && !isNonCommercialClause(clause))
}

export function isCommercialUpdate(message: string) {
  const text = normalize(message).replace(requestPrefix, '')
  return /^é\s/i.test(message.trim()) ||
    /^(?:meu|minha) (?:[a-z]+ ){1,3}(?:e|esta|fica)\b/.test(text) ||
    /^(?:prefiro|gosto de|queria|quero|procuro|busco|ate|no maximo|meu limite|meu orcamento|sem|nao quero|nao pode|tem que|precisa|nao precisa|pode ter)\b/.test(text)
}

function matchesAny(value: string, patterns: readonly RegExp[]) {
  return patterns.some((pattern) => pattern.test(value))
}

export function hasFaqTopic(message: string) {
  return matchesAny(normalize(message), faqSignals)
}

export function hasFaqIntent(message: string) {
  return groundingClauses(message).some((clause) => isFaqRequest(normalize(clause).replace(requestPrefix, '')))
}

function isFaqRequest(text: string) {
  const policyQuestion = /^(?:(?:um )?subtotal .* (?:recebe|tem)|(?:essa|esta|a) entrega (?:e|funciona)|(?:a|o) (?:[a-z0-9]+ ){1,3}(?:faz entrega|entrega|envia|aceita))\b/.test(text)
  return (matchesAny(text, commercialRequests) || standaloneTopic.test(text) || policyQuestion) &&
    !/\bpronta entrega\b/.test(text) && matchesAny(text, faqSignals) &&
    (!(asksForSelection.test(text) || productFact.test(text)) || mixedPolicyRequest.test(text))
}

export function shortProductFact(message: string) {
  const text = normalize(message)
  if (/^(?:(?:qto|quanto) custa|qual (?:e )?o preco|(?:so|apenas) quero saber o preco)$/.test(text)) return 'price'
  if (/^(?:(?:ainda )?tem estoque(?: (?:mesmo|msm))?|esta disponivel|qual (?:e )?o estoque)$/.test(text)) return 'stock'
  return undefined
}

export function planChatGrounding(
  message: string,
  vocabulary: ProductIntentVocabulary,
  structuredProductContext = false,
): ChatGroundingPlan {
  const currentMessage = normalize(message)
  let comparison = false
  let recommendation = false
  let product = false
  let faq = false
  for (const clause of groundingClauses(message)) {
    const text = normalize(clause).replace(requestPrefix, '')
    const domainProduct = matchesAny(text, vocabulary.productSignals)
    const clauseFaq = isFaqRequest(text)
    const subject = text.replace(/^(?:o |a |os |as |esse |essa |este |esta )/, '').split(' ')[0] ?? ''
    if (!clauseFaq && !matchesAny(text, commercialRequests) && !standaloneTopic.test(text) &&
      !vocabulary.requestedProduct.test(subject) && !matchesAny(subject, vocabulary.productSignals)) continue
    const clauseComparison = matchesAny(text, comparisonSignals)
    const requested = text.match(/\b(?:quero|procuro|preciso de|busco|procurando|buscando)\b(.*)/)?.[1] ?? ''
    const clauseRecommendation = matchesAny(text, recommendationSignals) ||
      /\b(?:produto|kit)\b/.test(requested) || vocabulary.requestedProduct.test(requested)
    comparison ||= clauseComparison
    recommendation ||= clauseRecommendation && (!clauseFaq || productRequest.test(text) && domainProduct)
    faq ||= clauseFaq
    product ||= clauseComparison || (clauseFaq
      ? productFact.test(text) || (clauseRecommendation && productRequest.test(text) && domainProduct)
      : (structuredProductContext && asksForSelection.test(text)) ||
        clauseRecommendation || domainProduct || matchesAny(text, productSignals))
  }

  if (!product && !faq) {
    return {
      groundingRequirement: 'not_required',
      presentationIntent: 'text',
      ...(conversationalMessages.has(currentMessage) ? {} : { undetermined: true }),
    }
  }

  const groundingRequirement =
    product && faq ? 'both' : product ? 'product' : 'faq'

  return {
    groundingRequirement,
    presentationIntent: comparison
      ? 'comparison'
      : recommendation
        ? 'recommendation'
        : 'text',
  }
}
