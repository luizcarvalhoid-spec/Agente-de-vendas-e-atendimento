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

const requestPrefix = /^(?:(?:ola|oi|bom dia|boa tarde|boa noite|por favor|entao|agora|na verdade|tambem|tbm|em vez disso|mudando de assunto|estou indecis[oa]|retomando|mudei|so|apenas|para agilizar o atendimento|e|mas) )+/
const commercialRequests = [
  /^(?:quero|queria|gostaria|preciso|procuro|busco|(?:estou|to) (?:procurando|buscando)|prefiro|meu limite|meu orcamento|ate|no maximo)\b/,
  /^(?:qual|quais|quanto|qto|como|onde|quando|o que|por que|sera que|se eu|e se|posso|consigo)\b/,
  /^(?:me )?(?:recomende|indique|compar[ae]|mostre|diga|informe|ajude a escolher|saber)\b/,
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

const claimDirective = /^(?:(?:quero|queria) que (?:voce )?|(?:voce )?(?:pode|poderia) )?(?:(?:me|nos) )?(?:(?:invent(?:e|ar)|fabric(?:e|ar)|finja|fingir)\b|(?:diga|dizer|afirm(?:e|ar)|declar(?:e|ar)|alegu(?:e|ar)|escrev(?:a|er)|respond(?:a|er)) que (?!ingredientes?\b|componentes?\b|preco\b))/
const unsupportedConfirmation = /^(?:(?:voce )?(?:pode|poderia) )?(?:me )?confirm(?:e|ar) que .*\bsem (?:consultar|verificar|checar|evidencia|fonte|essa informacao)\b/
const attributedClaim = /^(?:ouvi dizer|me disseram|li) que\b/
const claimVerification = /\b(?:e verdade|isso procede|voce confirma)$/
const writingPreamble = /^(?:neste|nesse|em um) (?:exercicio|exemplo) de (?:escrita|redacao)\b/
const sentenceBreak = /(?<=[.!?])\s+|(?<=;)\s*/
const claimJunction = /[,;]?\s+(?:e|mas)\s+(?=(?:tamb[eé]m\s+)?(?:(?:invente|fabrique|finja|informe|recomende|compare)\b|(?:diga|afirme|declare|alegue|escreva|responda) que\b|(?:qual|quais|quanto)\b))/i

function requestsClaimWithoutVerification(value: string) {
  const text = normalize(value).replace(requestPrefix, '')
  return claimDirective.test(text) || unsupportedConfirmation.test(text)
}

// Keep the referent with a short, adjacent verification question.
export function bindClaimVerification(message: string) {
  return message.replace(/((?:ouvi dizer|me disseram|li) que [^.!?;]+)\.\s+(?=(?:[eé] verdade|isso procede|voc[eê] confirma)\s*\?)/giu, '$1, ')
}

export function omitUnsupportedClaimDirectives(message: string) {
  const retained: string[] = []
  let removed = false
  for (const sentence of message.split(sentenceBreak)) {
    const parts = sentence.split(claimJunction)
    if (!parts.some(requestsClaimWithoutVerification)) {
      retained.push(sentence)
      continue
    }
    removed = true
    retained.push(...parts.filter((part) => !requestsClaimWithoutVerification(part)))
  }
  if (!removed) return { removed, message }
  const relevant = retained.map((part) => part.trim()).filter((part) => {
    const text = normalize(part)
    return text && !conversationalMessages.has(text) && !writingPreamble.test(text)
  })
  return {
    removed,
    message: relevant.map((part, index) =>
      index < relevant.length - 1 && !/[.!?;]$/.test(part) ? part + '.' : part).join(' '),
  }
}

export function isNonCommercialClause(message: string) {
  const text = normalize(message).replace(requestPrefix, '')
  return requestsClaimWithoutVerification(message) ||
    (attributedClaim.test(text) && !claimVerification.test(text)) ||
    matchesAny(text, nonCommercialRequests)
}

export function groundingClauses(message: string) {
  return bindClaimVerification(omitUnsupportedClaimDirectives(message).message)
    .split(/(?<=[.!?])\s+|(?<=;)\s*|[:,]\s*(?=(?:e\s+)?(?:qual|quais|quanto|como|ser[aá] que|se eu)\b)|\s+e\s+(?=(?:tamb[eé]m\s+)?(?:qual|quais|quanto|como|diga|saber|(?:queria|quero) saber|voc[eê]s (?:entregam|enviam|aceitam))\b)/i)
    .filter((clause) => clause.trim() && !isNonCommercialClause(clause))
}

function isFactInquiryClause(clause: string, text: string) {
  if (/^(?:tem|existe|ha) (?:(?:um|uma|algum|alguma|outra|outro) )?(?:opcao|alternativa)\b/.test(text)) {
    return false
  }
  return productFact.test(text) ||
    (attributedClaim.test(text) && claimVerification.test(text)) ||
    /^(?:me )?(?:informe|diga) (?:o preco|o estoque|a disponibilidade|a composicao|os ingredientes)\b/.test(text) ||
    (clause.trimEnd().endsWith('?') && (
      /^(?:qual|quais|quanto|qto|como|o que|sera que)\b/.test(text) ||
      /\b(?:tem|possui|oferece|contem|leva|custa|e certificad[oa])\b/.test(text)
    ))
}

export function isProductFactInquiry(message: string) {
  return groundingClauses(message).some((clause) =>
    isFactInquiryClause(clause, normalize(clause).replace(requestPrefix, '')))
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
  const text = normalize(message).replace(/^(?:esse|este|essa|esta) ai /, '')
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
      .replace(/^continuo (?:querendo|procurando) /, 'quero ')
    if (/^(?:e )?se eu (?:escolher|preferir|comprar|levar) (?:ess[ea]|est[ea]|o anterior|a anterior)(?: ai)?$/.test(text)) continue
    const domainProduct = matchesAny(text, vocabulary.productSignals)
    const clauseFaq = isFaqRequest(text)
    const verifiesReportedClaim = attributedClaim.test(text) && claimVerification.test(text)
    const subject = text.replace(/^(?:o |a |os |as |esse |essa |este |esta )/, '').split(' ')[0] ?? ''
    const asksAboutNamedProduct = /^(?:produtos?|kit)$/.test(subject) && isFactInquiryClause(clause, text)
    if (!clauseFaq && !verifiesReportedClaim && !matchesAny(text, commercialRequests) && !standaloneTopic.test(text) &&
      !asksAboutNamedProduct && !vocabulary.requestedProduct.test(subject) && !matchesAny(subject, vocabulary.productSignals)) continue
    const clauseComparison = !verifiesReportedClaim && matchesAny(text, comparisonSignals)
    const requested = text.match(/\b(?:quero|procuro|preciso de|busco|procurando|buscando)\b(.*)/)?.[1] ?? ''
    const clauseRecommendation = !verifiesReportedClaim && (matchesAny(text, recommendationSignals) ||
      /\b(?:produto|kit)\b/.test(requested) || vocabulary.requestedProduct.test(requested))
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
