import { createHash } from 'node:crypto'

import type { StoreResponseProfile } from '../../src/agent/chat-response-composer.js'
import type { ClarificationIssue } from '../../src/agent/clarification-strategy.js'
import {
  historicalUserMessages, needFrom, normalize, resolveContextNeed,
  type CustomerNeedsDomain, type CustomerNeedsRequest, type Need,
} from '../../src/agent/customer-needs.js'
import type { FaqDocument } from '../../src/knowledge/faq-document-schema.js'

function persisted<T>(request: CustomerNeedsRequest, read: (message: string) => Need<T>) {
  const previous = historicalUserMessages(request).reduce(
    (state, message) => resolveContextNeed(state, read(normalize(message))),
    { origin: 'absent' } as Need<T>,
  )
  const current = read(normalize(request.message))
  if (current.origin !== 'absent') return current
  return 'value' in previous ? { origin: 'inferred', value: previous.value } as const : previous
}

function supported<T extends string>(input: string | undefined, values: readonly T[]): Need<T> {
  const value = values.find((entry) => entry === input)
  return input !== undefined && value === undefined ? { origin: 'ambiguous' } : needFrom(value)
}

function electronicsGoal(text: string) {
  const message = normalize(text)
  const selected = message.match(/^(?:agora )?quero (?:um )?carregador(?: para (notebook|telefone)(?: ou (notebook|telefone))?)?\b/)
  const answer = message.match(/^para (notebook|telefone)[.!]?$/)
  return {
    category: needFrom(selected ? 'carregador' : undefined),
    objective: selected?.[2] ? { origin: 'ambiguous' } as const : needFrom(selected?.[1] ?? answer?.[1]),
    explicitChange: /^agora quero\b/.test(message),
  }
}

function electronicsNeeds(request: CustomerNeedsRequest) {
  return {
    category: persisted(request, (text) => electronicsGoal(text).category),
    objective: persisted(request, (text) => electronicsGoal(text).objective),
    preferences: { compact: persisted(request, (text) => needFrom(/\bprefiro compacto\b/.test(text) || undefined)) },
    restrictions: {
      connector: persisted(request, (text) => supported(text.match(/\b(?:precisa ter|tem que ter) conector ([\w-]+)/)?.[1],
        ['usb-c', 'barril'] as const)),
      minWatts: persisted(request, (text) => {
        const watts = text.match(/\b(?:precisa fornecer|no minimo) (\d{1,3}) w\b/)?.[1]
        return needFrom(watts === undefined ? undefined : Number(watts))
      }),
    },
  }
}

export const electronicsDomain = {
  vocabulary: { productSignals: [/\b(?:carregador|conector|notebook|potencia)\b/], requestedProduct: /\bcarregador\b/ },
  interpret: electronicsNeeds,
  goal: electronicsGoal,
  isPreferenceFollowUp: (text: string) => electronicsGoal(text).objective.origin !== 'absent' ||
    /\b(?:conector|compacto|potencia|fornecer)\b/.test(normalize(text)),
} satisfies CustomerNeedsDomain<{ maxPrice?: number }, ReturnType<typeof electronicsNeeds>>

export const electronicsIssues = {
  purpose: {
    reason: 'purpose', priority: 'ambiguity', attribute: 'purpose',
    question: ['Vai usar o carregador em notebook ou telefone?', 'Para qual aparelho é o carregador?'],
    limitation: 'O aparelho continua indefinido.',
  },
  constraint: {
    reason: 'connector', priority: 'restriction', attribute: 'connector',
    question: ['Qual conector é obrigatório?', 'Qual conector o carregador precisa ter?'],
    limitation: 'O conector indicado ainda não foi confirmado.',
  },
} as const satisfies Record<string, ClarificationIssue>

function apparelGoal(text: string) {
  const message = normalize(text)
  const selected = message.match(/^(?:agora )?quero (?:uma )?camiseta(?: para (trilha|treino)(?: ou (trilha|treino))?)?\b/)
  const answer = message.match(/^para (trilha|treino)[.!]?$/)
  return {
    category: needFrom(selected ? 'camiseta' : undefined),
    objective: selected?.[2] ? { origin: 'ambiguous' } as const : needFrom(selected?.[1] ?? answer?.[1]),
    explicitChange: /^agora quero\b/.test(message),
  }
}

function apparelNeeds(request: CustomerNeedsRequest) {
  return {
    category: persisted(request, (text) => apparelGoal(text).category),
    objective: persisted(request, (text) => apparelGoal(text).objective),
    preferences: {
      fit: persisted(request, (text) => supported(text.match(/\bprefiro corte (\w+)/)?.[1], ['amplo', 'regular'] as const)),
    },
    restrictions: {
      size: persisted(request, (text) => supported(text.match(/\b(?:tamanho obrigatorio|tem que ser tamanho) (\w+)/)?.[1],
        ['p', 'm', 'g'] as const)),
      excludedMaterial: persisted(request, (text) =>
        supported(text.match(/\bsem material (\w+)/)?.[1], ['la', 'poliester'] as const)),
    },
  }
}

export const apparelDomain = {
  vocabulary: { productSignals: [/\b(?:camiseta|tamanho|material|corte)\b/], requestedProduct: /\bcamiseta\b/ },
  interpret: apparelNeeds,
  goal: apparelGoal,
  isPreferenceFollowUp: (text: string) => apparelGoal(text).objective.origin !== 'absent' ||
    /\b(?:tamanho|material|corte)\b/.test(normalize(text)),
} satisfies CustomerNeedsDomain<{ maxPrice?: number }, ReturnType<typeof apparelNeeds>>

export const apparelIssues = {
  purpose: {
    reason: 'purpose', priority: 'ambiguity', attribute: 'purpose',
    question: ['A camiseta é para trilha ou treino?', 'Qual vai ser o uso da camiseta?'],
    limitation: 'O uso da camiseta continua indefinido.',
  },
  constraint: {
    reason: 'material', priority: 'restriction', attribute: 'material',
    question: ['Qual material precisa ficar de fora?', 'Que material devo excluir?'],
    limitation: 'O material indicado ainda não foi confirmado.',
  },
} as const satisfies Record<string, ClarificationIssue>

function returnsProfile(storeName: string, sourceId: string, content: string) {
  const document: FaqDocument = {
    sourceId, title: 'Como é a troca demonstrativa?', category: 'trocas',
    classification: 'fictional-demo', content,
  }
  const profile: StoreResponseProfile = {
    storeName,
    domainInstructions: ['A política de troca desta fixture vale apenas para a demonstração.'],
    reviewedFaqs: { [sourceId]: createHash('sha256').update(content).digest('hex') },
  }
  return { document, profile }
}

export const electronicsReturns = returnsProfile('Circuito Oficina', 'faq-801',
  'A troca demonstrativa de um conector exige conferência do encaixe registrado. A simulação não registra devoluções reais.')
export const apparelReturns = returnsProfile('Trama de Teste', 'faq-901',
  'Na simulação, a troca de tamanho depende da disponibilidade da numeração escolhida. A regra não confirma uma troca real.')
