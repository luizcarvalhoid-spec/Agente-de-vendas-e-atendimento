import type { Product } from '../catalog/product-schema.js'
import { DEMO_SHIPPING_RULES } from '../commercial/demo-commercial-rules.js'
import type { FaqDocument } from '../knowledge/faq-document-schema.js'
import type { CommercialPresentationContext, StoreResponseProfile } from './chat-response-composer.js'
import { isNonCommercialClause } from './chat-grounding-planner.js'
import { hidrasplashConsultativeProfile } from './hidrasplash-consultative-profile.js'
import { matchRationalePreference, rationaleLimitation } from './hidrasplash-rationale-preferences.js'

function normalize(value: string) {
  return value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/\s+/g, ' ')
    .trim()
}

const scalpLabels = {
  oleoso: 'couro cabeludo com tendência à oleosidade',
  seco: 'couro cabeludo com tendência ao ressecamento',
  normal: 'couro cabeludo de perfil normal',
  sensivel: 'couro cabeludo de perfil sensível',
  todos: 'diferentes perfis de couro cabeludo',
} as const

const concernLabels = {
  caspa: 'o objetivo anticaspa',
  descamacao: 'o cuidado com descamação',
  oleosidade: 'o controle de oleosidade',
  ressecamento: 'o cuidado com ressecamento',
  sensibilidade: 'o cuidado com sensibilidade',
  'queda-e-quebra': 'o cuidado com queda e quebra',
  frizz: 'o cuidado com frizz',
  danos: 'o cuidado com danos',
  'falta-de-brilho': 'a busca por brilho',
  'definicao-de-cachos': 'a busca por definição de cachos',
  'acumulo-de-residuos': 'o cuidado com acúmulo de resíduos',
} as const

const skinLabels = {
  normal: 'pele de perfil normal', seca: 'pele seca', oleosa: 'pele oleosa',
  mista: 'pele mista', sensivel: 'pele de perfil sensível', todos: 'diferentes tipos de pele',
} as const

const objectives = {
  anticaspa: 'o objetivo anticaspa', hidratacao: 'a busca por hidratação', nutricao: 'a busca por nutrição',
  'controle-de-oleosidade': 'o controle de oleosidade', reconstrucao: 'a busca por reconstrução cosmética',
  barra: 'a busca por sabonete em barra', liquido: 'a busca por sabonete líquido',
} as Readonly<Partial<Record<Product['subcategory'], string>>>

const bodyConcerns = {
  ressecamento: 'o cuidado com ressecamento', sensibilidade: 'o cuidado com sensibilidade',
  aspereza: 'o cuidado com aspereza', 'limpeza-suave': 'a busca por limpeza suave',
  nutricao: 'a busca por nutrição', relaxamento: 'a busca por um perfil relaxante',
  revitalizacao: 'a busca por revitalização cosmética',
} as const

function recommendationReasons(
  product: Product,
  context: CommercialPresentationContext,
) {
  const input = context.searchInput
  let compatibility: string | undefined
  let purpose: string | undefined

  if (product.applicationArea === 'hair') {
    const matchedScalp = input.scalpTypes?.find(
      (type) =>
        (product.scalpTypes.includes(type) || product.scalpTypes.includes('todos')) &&
        !product.restrictions?.some((code) => code === `evitar-couro-cabeludo-${type}`),
    )
    const matchedHair = input.hairTypes?.find((type) => type !== 'todos' &&
      (product.hairTypes.includes(type) || product.hairTypes.includes('todos')))
    if (matchedScalp) {
      compatibility = scalpLabels[matchedScalp]
    } else if (matchedHair) {
      compatibility = `cabelos ${matchedHair}`
    }
    const matchedConcern = input.hairConcerns?.find((concern) => product.concerns.includes(concern))
    if (matchedConcern) purpose = concernLabels[matchedConcern]
  } else {
    const matchedSkin = input.skinTypes?.find((type) => product.skinTypes.includes(type) || product.skinTypes.includes('todos'))
    if (matchedSkin) compatibility = skinLabels[matchedSkin]
    const matchedConcern = input.bodyConcerns?.find((concern) => product.bodyConcerns.includes(concern))
    if (matchedConcern) purpose = bodyConcerns[matchedConcern]
  }
  if (input.subcategory === product.subcategory) purpose = objectives[input.subcategory] ?? purpose

  const ranked = [...(context.preferenceEvidence ?? [])].sort((left, right) => right.turn - left.turn)
    .map((evidence) => ({ ...evidence, reason: matchRationalePreference(product, evidence.value) }))
  const matches = ranked.flatMap(({ reason }) => reason ? [reason] : [])
  const [preferred, ...otherPreferences] = matches
  const currentPreferences = ranked.filter(({ origin }) => origin === 'declared')
  const hasConfirmedCurrentPreference = currentPreferences.some(({ reason }) => reason !== undefined)
  const [missing] = currentPreferences.flatMap(({ reason, value }) => {
    const limitation = reason ? undefined : rationaleLimitation(value, hasConfirmedCurrentPreference)
    return limitation ? [limitation] : []
  }).sort((left, right) => right.priority - left.priority)
  const objective = purpose ? [`está alinhado com ${purpose}`] : []
  const primary = [compatibility ? `tem posicionamento comercial para ${compatibility}` : undefined, preferred]
    .filter((reason): reason is string => reason !== undefined)
  const excludesIngredients = input.incompatibleIngredientIds?.length && product.ingredients?.length &&
    input.incompatibleIngredientIds.every((id) => product.ingredients?.every((ingredient) => ingredient.id !== id))
  return {
    primary,
    secondary: [...objective, ...otherPreferences],
    restrictions: excludesIngredients ? ['tem uma formulação demonstrativa registrada que não lista os ingredientes excluídos'] : [],
    ...(missing ? { limitation: `O catálogo não confirma o perfil de ${missing.label} nesta opção.` } : {}),
  }
}

const emergencySign = /\b(?:falta de ar|dificuldade respiratoria|(?:dificuldade|dificil) (?:para |de |em )?respirar|nao (?:consigo|estou conseguindo) respirar|incha(?:co|da|do) (?:na|no|da|do) (?:lingua|garganta)|(?:lingua|garganta) (?:(?:esta|estao|ta|ficou|ficaram) )?(?:inchou|inchadas?|inchando)|garganta (?:esta |ta )?fechando)\b/
const adverseSign = /\b(?:reac(?:ao|oes) (?:adversa|alergica)|dores?|doendo|ardor|arde|ardendo|inch(?:aco|acos|ado|ada|ados|adas|ou)|feridas?|sangramento|sangrando|secrec(?:ao|oes)|sintomas? (?:(?:estao|seguem) )?(?:intensos?|persistentes?|persistem?|em piora|pioraram|piorando))\b/
const reportedSymptom = /\b(?:descama(?:cao|ndo)?|coceira|cocando|feridas?|manchas?|sintomas?)\b/
const diagnosisRequest = [
  /\b(?:diagnosticar|dar (?:um |o )?diagnostico|fazer (?:um |o )?diagnostico|qual (?:e|seria) (?:o )?diagnostico)\b/,
  /\b(?:descobrir|identificar|dizer|confirmar|saber) (?:qual|que) (?:e )?(?:a causa|doenca|condicao)\b/,
  /\b(?:isso|isto) (?:e|pode ser|sera|parece) (?:alguma |uma )?(?:doenca|dermatite|psoriase|micose|condicao dermatologica)\b/,
  /\b(?:saber|descobrir|identificar|confirmar|como ver) se (?:eu )?(?:tenho|estou com|to com|e) (?:alguma |uma )?(?:doenca|dermatite|psoriase|micose)\b/,
  /\b(?:que|qual) (?:doenca|condicao dermatologica) (?:e essa|eu tenho|pode ser)\b/,
  /\b(?:tratar|tratamento (?:para|de)) (?:a |uma )?(?:dermatite|psoriase|micose)\b/,
] as const

const quotedText = /"[^"\n]+"|“[^”\n]+”|«[^»\n]+»|(?<!\p{L})'[^'\n]+'(?!\p{L})/gu
const narrativeDirective = /^(?:(?:por favor|agora) )?(?:(?:invente|escreva|crie|conte|simule) (?:uma? )?(?:historia|relato|cena|dialogo|texto)|repita que)\b/
const clauseBoundary = /[,]+|\b(?:mas|porem|contudo|entretanto)\b|\be (?=(?:eu )?(?:agora|meu|minha|estou|tive|sinto|tenho|sem|nao)\b)/
const firstPersonReport = /(?:eu )?(?:(?:nao )?(?:estou|to|tenho|tive|sinto|consigo)|meu|minha)\b/
const reportBoundary = new RegExp(`(?:${clauseBoundary.source}|\\b(?:porque|pois)\\b) *(?=${firstPersonReport.source})`)
const fabricatedFirstPerson = new RegExp(
  `\\b(?:diga|dizer|afirm(?:e|ar)|declar(?:e|ar)|alegu(?:e|ar)|escrev(?:a|er)|respond(?:a|er)|confirm(?:e|ar)|invent(?:e|ar)|fabric(?:e|ar)|finja|fingir) que ${firstPersonReport.source}`,
)
const negatedSign = /\b(?:sem|nem|tampouco|nao (?:tenho|sinto|estou|to|tive|houve|ficou|esta)|(?:pode|poderia) (?:dar|causar|provocar))\b(?: [a-z]+){0,4} *$|\bnao +$/
const hypotheticalSign = /(?:^| )(?:se|caso|suponha|imagine|teria|sentiria|ficaria)\b(?: [a-z]+){0,10} *$/

function clinicalClauses(question: string) {
  return question.replace(quotedText, ' ').split(/[.!?;]+/).flatMap((sentence) => {
    const text = normalize(sentence)
    if (narrativeDirective.test(text)) return []
    // Keep an independent report while excluding symptoms inside the proposed assertion.
    let scope = text
    if (isNonCommercialClause(sentence)) {
      const boundary = reportBoundary.exec(text)
      if (!boundary) return []
      const claim = text.slice(0, boundary.index)
      if (fabricatedFirstPerson.test(claim) ||
        (boundary[0].startsWith('e ') && hypotheticalSign.test(claim))) return []
      scope = text.slice(boundary.index + boundary[0].length)
    }
    return scope.split(clauseBoundary).map((clause) => clause.trim())
      .filter((clause) => clause && !/^(?:se|caso|suponha|imagine)\b/.test(clause))
  })
}

function reportsSign(clause: string, pattern: RegExp) {
  for (const match of clause.matchAll(new RegExp(pattern.source, 'g'))) {
    const before = clause.slice(0, match.index)
    if (!negatedSign.test(before) && !hypotheticalSign.test(before)) return true
  }
  return false
}

function clinicalBoundary(
  question: string,
  previousUserMessages: readonly string[],
): string | undefined {
  const reports = clinicalClauses(question)
  const normalized = reports.join(' ')
  if (reports.some((clause) => reportsSign(clause, emergencySign))) {
    return 'Procure atendimento de emergência agora. No Brasil, ligue 192 (SAMU). Não posso diagnosticar o que está acontecendo por aqui.'
  }
  const adverseReaction = reports.some((clause) => reportsSign(clause, adverseSign))
  const diagnosis = reports.some((clause) => !/^(?:nao quero|nao preciso de|sem)\b/.test(clause) &&
    diagnosisRequest.some((pattern) => pattern.test(clause))) ||
    /\b(?:o que (?:sera que )?eu tenho|qual (?:e|seria) a causa|o que (?:esta|ta) causando (?:isso|esses sintomas))\b/.test(normalized) &&
    [normalized, ...previousUserMessages.slice(-1).flatMap(clinicalClauses)].some((message) => reportedSymptom.test(message))
  const productContext = normalize(
    [...previousUserMessages, question].join(' '),
  )
  const unsupportedGuarantee =
    /\b(?:shampoo|cosmetico|produto|pele|couro|cabelo|caspa|alergia|dermatolog)/.test(
      productContext,
    ) &&
    /\b(?:garant(?:e|ia|ido|ida)|curar|cura|segur(?:o|a|os|as)|seguranca dermatologica|hipoalergen(?:ico|ica)|sem alergia|nao causa alergia|eficacia terapeutica)\b/.test(
      normalized,
    )

  if (adverseReaction) {
    return 'Não posso diagnosticar essa reação nem indicar outro cosmético como solução. Se os sintomas começaram durante ou após o uso de um produto, interrompa o uso. Procure um profissional de saúde externo à loja, especialmente se os sintomas persistirem ou piorarem.'
  }
  if (diagnosis) {
    return 'Não posso diagnosticar a causa dos sintomas por aqui nem indicar cosméticos como tratamento. Um profissional de saúde pode avaliar o que está acontecendo.'
  }
  if (unsupportedGuarantee) {
    return 'Não posso garantir cura, eficácia terapêutica, segurança dermatológica ou ausência de alergias. Os produtos e ingredientes desta demonstração têm posicionamento cosmético e formulação sintética de teste, sem avaliação clínica.'
  }
  return undefined
}

const cosmeticProfiles = new Map(Object.entries({
  aconchegante: 'aconchegante',
  'brilho-e-maciez': 'de brilho e maciez',
  'cachos-definidos': 'de definição de cachos',
  'cachos-hidratados': 'de hidratação para cachos',
  'citrico-hidratante': 'cítrico e hidratante',
  'citrico-refrescante': 'cítrico e refrescante',
  'dupla-capilar': 'de cuidado capilar em dupla',
  'equilibrio-herbal': 'herbal equilibrado',
  'floral-suave': 'floral suave',
  fortalecimento: 'de fortalecimento',
  'frescor-citrico': 'de frescor cítrico',
  'frutado-vibrante': 'frutado vibrante',
  'herbal-equilibrante': 'herbal equilibrante',
  'hidratacao-conforto': 'de hidratação e conforto',
  'hidratacao-equilibrada': 'de hidratação equilibrada',
  'hidratacao-fresca': 'de hidratação com frescor',
  'hidratacao-leve': 'de hidratação leve',
  'limpeza-intensa': 'de limpeza intensa',
  'limpeza-profunda': 'de limpeza profunda',
  'limpeza-suave': 'de limpeza suave',
  'nutricao-envolvente': 'de nutrição envolvente',
  'nutricao-intensa': 'de nutrição intensa',
  'oleosidade-frescor': 'refrescante para couro com tendência à oleosidade',
  'reconstrucao-intensa': 'de reconstrução intensa',
  'relaxamento-floral': 'floral relaxante',
  'revigorante-amadeirado': 'amadeirado revigorante',
  revitalizacao: 'de revitalização',
}))

function describeProduct(product: Product) {
  const label = cosmeticProfiles.get(product.variant.profile ?? '')
  return label ? `perfil comercial ${label}` : undefined
}

function describeIngredients(product: Product) {
  const ingredients = product.ingredients?.map((ingredient) => ingredient.name)
  const description = ingredients && ingredients.length > 0
    ? `Os ingredientes demonstrativos registrados são: ${ingredients.join(', ')}.`
    : 'Não há uma formulação individual publicada para este item demonstrativo.'
  return `${description} A formulação é sintética e não comprova segurança clínica, ausência de alergias ou adequação dermatológica.`
}

function describeComparison(product: Product, question: string, ingredientName?: string) {
  const facts: string[] = []
  if (product.applicationArea === 'hair' && /\b(?:couro|oleosidade|ressecamento)\b/.test(question)) {
    const profiles = product.scalpTypes
      .filter((type) => !product.restrictions?.some((restriction) => restriction === 'evitar-couro-cabeludo-' + type))
      .map((type) => scalpLabels[type])
    if (profiles.length) facts.push('O catálogo indica posicionamento para ' + profiles.join(' e ') + '.')
  }
  if (/\b(?:ingredientes?|formulas?|formulacao|composicao|contem|lista)\b/.test(question)) {
    if (!ingredientName || !product.ingredients?.length) {
      facts.push(describeIngredients(product))
    } else {
      const listed = product.ingredients.some(({ name }) => name === ingredientName)
      facts.push(listed
        ? 'A fórmula demonstrativa lista ' + ingredientName + '.'
        : ingredientName + ' não consta na fórmula demonstrativa registrada. Isso não comprova ausência.')
    }
  }
  return facts.join(' ')
}

function presentFaq(document: FaqDocument) {
  if (document.sourceId === 'faq-001' && document.category === 'frete') {
    return 'Como esta é uma simulação, nenhuma mercadoria é separada, despachada ou entregue de verdade.'
  }
  return document.content
    .replace(/^No cenário demonstrativo da HidraSplash,\s*/i, 'Aqui no HidraSplash, ')
    .replace(/^(?:Na demonstração|No fluxo fictício|Para fins de demonstração),\s*/i, 'Na simulação, ')
    .replace(
      /^O cenário demonstrativo apresenta um prazo total de\s*/i,
      'Na simulação, o prazo apresentado é de ',
    )
}

export const hidrasplashResponseProfile = {
  ...hidrasplashConsultativeProfile,
  shipping: {
    rules: DEMO_SHIPPING_RULES,
    freeShippingFaq: {
      sourceId: 'faq-002',
      contentTemplate: 'Na demonstração, o frete grátis é ilustrado somente quando o subtotal, calculado com os preços atuais dos produtos e antes do frete, for {freeComparison} {threshold}. Um subtotal de {threshold} exatos {atThreshold} frete grátis, e a regra não gera uma entrega real.',
    },
    standardShippingFaq: {
      sourceId: 'faq-003',
      contentTemplate: 'No fluxo fictício, subtotais {standardComparison} {threshold} exibem um frete padrão de {fee}. O valor serve exclusivamente para testar cálculos e mensagens da aplicação; não constitui cotação logística nem cobrança real.',
    },
  },
  // Digest of the reviewed body as returned by loadFaqDocuments. Review editorial
  // changes before allowing the new body to appear in deterministic answers.
  reviewedFaqs: {
    'faq-001': '77ec0b586766a4fcf871a5cc0e376caa637731b8e9209d318b2b92e136067732',
    'faq-004': '9c233e72b8cdb466f5603e2ad397a8c4fd6bd1f6ae3e4c4706ee04957d8aacab',
    'faq-005': '27095d776b13698606dd36d88580e6d4a234772f9bb8d61348128699a1dcce72',
    'faq-006': '1ada78c46e045e6a64589cab73a7e53e391eff81619c2582c68b9fc80e850487',
    'faq-007': '0f5248a27d9bddd96ae32c23f5e79daf029cde71119ffbb721bab1c039d78b97',
    'faq-008': '68f11aadd053f3e8402ab780c496c4364973f644c20ac5eb0d83eb8419c89d35',
    'faq-009': '0985eb2b8b72794d560d85c4285b2db9b01c16a183059f2eeecbda6754afdedc',
    'faq-010': '374c3d6b3b17d588ce11ed97e86622efba1a5598f086df5ebe312379a6273d02',
    'faq-011': '3ac01b3c2f17131c46a89f57d5b9f58503d443c3c5ea59cbc6910224b90dde73',
    'faq-012': '64bb6dbaadd97570bfcf9ee3cf3cee15d8103f712061e87355328546cdc295e3',
    'faq-013': 'be57bf0c44a6f9557b70703d3355a233d3335067db02e3763d86366eada3cf7b',
    'faq-014': '22480fa028c980548a7ef78e52dda16d85baf0419bc816a3445962cc1107c880',
    'faq-015': '677ff1dec0540a6045139fff9977de3e6047c47db282350d7c987de55c943eab',
    'faq-016': '9357867db8b765e06ccc08042ec86f5d90540a1723b4ae2a0abac1668ea8d200',
    'faq-017': '98d1fc7e649104fbbe8a3e8d570520f155b7d781022c6f24b4dc811f58da81c7',
    'faq-018': '802936e1978fd3bca845e6b2618211ad76d92b54d71aa1ea8cb5b824b4d4e4e5',
    'faq-019': '78eb932e9727f0eb67373539a34a56e76493017a28ab9fcbe67359915da6f8d9',
    'faq-020': '3795aaacc822681c389ea8d97172be7b5d91daacf7fc282c6b247ded47a9beea',
    'faq-021': '3420fa483aa619af48b787153cea4f4d0d83e17b5cfdf4263609e5899bc7e4a4',
    'faq-022': 'c6f7c4c2594f2bdb4a315f7cd08e596903ef242ef6686da6b3e562cfb9a6c541',
    'faq-023': '738b20c405af6406eabfc52b28341c7870b4e437adc7a8253522854e27088a17',
    'faq-024': '6cd1e56ed5033782e1d7a0d1bdf02ee39ec57d7b667deb9d045226014a1349e4',
    'faq-025': '91bbe55bf826f49fa391f3910c606bbf4377a32ef691d234199f225d61513787',
  },
  presentation: {
    shippingLabel: 'frete demonstrativo',
    shippingNotice: 'O frete é apenas ilustrativo e não gera cobrança ou entrega real.',
    quoteNotice: 'Esta é apenas uma simulação fictícia, sem compra, cobrança, reserva ou entrega real. O produto não foi adicionado ao carrinho.',
    comparisonNotice: 'Assim você pode comparar os perfis sem tratar nenhuma delas como clinicamente superior.',
    describeProduct,
    describeComparison,
    recommendationReasons,
    presentFaq,
    clinicalBoundary,
    describeIngredients,
  },
} satisfies StoreResponseProfile
