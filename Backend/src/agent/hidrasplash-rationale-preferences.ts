import type { Product } from '../catalog/product-schema.js'
import { normalize, type ContextListUpdate } from './customer-needs.js'

// Exact profile IDs and sensory notes carry different kinds of commercial evidence.
type LimitationRole = 'specific-profile' | 'functional-purpose'

const preferences = {
  'cleansing-intense': { aspect: 'cleansing', text: /\blimpeza (?:mais )?intensa\b/, profiles: ['limpeza-intensa'], label: 'limpeza intensa', limitation: 'specific-profile' },
  'cleansing-deep': { aspect: 'cleansing', text: /\blimpeza (?:mais )?profunda\b/, profiles: ['limpeza-profunda'], label: 'limpeza profunda', limitation: 'specific-profile' },
  'cleansing-gentle': { aspect: 'cleansing', text: /\blimpeza (?:mais )?suave\b/, profiles: ['limpeza-suave'], label: 'limpeza suave', limitation: 'specific-profile' },
  hydration: { aspect: 'hydration', text: /\b(?:hidratacao|hidratante)\b/, profiles: ['hidratacao-conforto', 'hidratacao-equilibrada', 'hidratacao-fresca', 'hidratacao-leve', 'cachos-hidratados', 'citrico-hidratante'], label: 'hidratação', limitation: 'functional-purpose' },
  'nutrition-intense': { aspect: 'nutrition', text: /\bnutricao (?:mais )?intensa\b/, profiles: ['nutricao-intensa'], label: 'nutrição intensa', limitation: 'specific-profile' },
  nutrition: { aspect: 'nutrition', text: /\bnutricao\b(?! (?:mais )?intensa\b)/, profiles: ['nutricao-intensa', 'nutricao-envolvente'], label: 'nutrição', limitation: 'functional-purpose' },
  'fragrance-gentle': { aspect: 'fragrance', text: /\b(?:fragrancia|aroma) (?:mais )?suave\b/, notes: /^(?:fragrancia|aroma) suave[.!]?$/, label: 'fragrância suave', limitation: 'specific-profile' },
  'fragrance-intense': { aspect: 'fragrance', text: /\b(?:fragrancia|aroma) (?:mais )?intens[ao]\b/, notes: /\b(?:fragrancia|aroma) intens[ao]\b/, label: 'fragrância intensa', limitation: 'specific-profile' },
  'freshness-intense': { aspect: 'freshness', text: /\bfrescor (?:mais )?intenso\b/, notes: /\bfrescor intenso\b/, label: 'frescor intenso', limitation: 'specific-profile' },
  freshness: { aspect: 'freshness', text: /\b(?:refrescante|frescor(?! (?:mais )?intenso\b))\b/, notes: /\b(?:frescor|refrescante)\b/, profiles: ['oleosidade-frescor', 'frescor-citrico', 'citrico-refrescante', 'hidratacao-fresca'], label: 'frescor' },
  citrus: { aspect: 'scent', text: /\bcitric[ao]\b/, notes: /\bcitric[ao]\b/, profiles: ['frescor-citrico', 'citrico-refrescante', 'citrico-hidratante'], label: 'um perfil cítrico' },
  floral: { aspect: 'scent', text: /\bfloral\b/, notes: /\bfloral\b/, profiles: ['floral-suave', 'relaxamento-floral'], label: 'um perfil floral' },
  herbal: { aspect: 'scent', text: /\bherbal\b/, notes: /\bherbal\b/, profiles: ['equilibrio-herbal', 'herbal-equilibrante'], label: 'um perfil herbal' },
  mint: { aspect: 'mint', text: /\bhortela\b/, notes: /\bhortela\b/, label: 'hortelã' },
  lemon: { aspect: 'lemon', text: /\blimao\b/, notes: /\blimao\b/, label: 'limão' },
} satisfies Record<string, PreferenceRule>

interface PreferenceRule {
  readonly aspect: string
  readonly text: RegExp
  readonly label: string
  readonly profiles?: readonly string[]
  readonly notes?: RegExp
  readonly limitation?: LimitationRole
}

export type RationalePreference = keyof typeof preferences

const keys = Object.keys(preferences) as RationalePreference[]
const ruleFor = (value: string): PreferenceRule | undefined =>
  Object.hasOwn(preferences, value) ? preferences[value as RationalePreference] : undefined
const profileMatches = (product: Product, profiles: readonly string[]) => profiles.includes(product.variant.profile ?? '')

function mentionedPreferences(text: string) {
  return keys.filter((key) => preferences[key].text.test(text))
}

export function suppressedRationalePreferences(terms: readonly string[]) {
  const matches = new Set<RationalePreference>()
  for (const term of terms.map(normalize)) {
    for (const key of mentionedPreferences(term)) matches.add(key)
    if (/^(?:fragrancia|aroma|perfume)s?$/.test(term)) {
      for (const key of keys) {
        if (['fragrance', 'scent', 'mint', 'lemon'].includes(preferences[key].aspect)) matches.add(key)
      }
    }
  }
  return [...matches]
}

export function rationalePreferencesConflict(prior: RationalePreference, next: RationalePreference) {
  const aspect = preferences[prior].aspect
  // Citrus and herbal can coexist unless a specific replacement was declared.
  return prior !== next && aspect !== 'scent' && aspect === preferences[next].aspect
}

const intensitySubjects: ReadonlyMap<string, string> = new Map([
  ['cleansing', 'limpeza'], ['fragrance', 'fragrancia'], ['freshness', 'frescor'], ['nutrition', 'nutricao'],
])

// The caller supplies the sanitized statement and exclusions from the current objective.
export function readRationalePreferenceUpdate(text: string, excluded: readonly string[]): ContextListUpdate<RationalePreference> {
  const normalized = normalize(text).replace(/\b(limpeza|fragrancia|aroma) ((?:mais )?(?:intens[ao]|suave|profunda)) ou ((?:mais )?(?:intens[ao]|suave|profunda))\b/g,
    '$1 $2 ou $1 $3')
  const removed: string[] = []
  const removalPhrase = /\b(?:em vez de|no lugar de|nao prefiro)\s+([^,.!?;]+?)(?=[,.!?;]|\s+(?:(?:e|mas)\s+)?(?:tambem\s+)?(?:prefiro|quero|gosto de)\b|$)/g
  const positive = normalized.replace(removalPhrase, (_, term: string) => {
    removed.push(term)
    return ''
  })
  const excludedKeys = new Set(suppressedRationalePreferences([...excluded, ...removed]))
  const revoke = new Set(excludedKeys)
  const add = new Set<RationalePreference>()
  let preceding: readonly RationalePreference[] = []
  const clauses = positive.split(/(?<=[.!?;])\s+|,\s*(?=na verdade\b)|\s+(?:e|mas)\s+(?=(?:tambem\s+)?prefiro\b)/)
  for (const clause of clauses) {
    const correction = clause.trim().match(/^na verdade[,\s]+(.+)$/)?.[1]
    let candidates = mentionedPreferences(clause)
    // A short correction may complete the preceding aspect in the same turn.
    if (correction && /^(?:mais )?(?:suave|intens[ao]|profunda)[.!]?$/.test(correction)) {
      const aspects = new Set(preceding.map((value) => preferences[value].aspect))
      const subject = aspects.size === 1 ? intensitySubjects.get([...aspects][0] ?? '') : undefined
      if (subject) candidates = mentionedPreferences(`${subject} ${correction}`)
    }
    preceding = candidates
    const unsure = /\b(?:talvez|nao sei se)\b/.test(clause) ||
      /^(?:(?:e|tambem|mas)\s+)*(?:se|caso|supondo)\b/.test(clause.trim()) || /\bse for necessario\b/.test(clause)
    if (correction && !unsure) {
      for (const previous of add) {
        if (candidates.some((value) => !excludedKeys.has(value) && rationalePreferencesConflict(previous, value))) {
          add.delete(previous)
        }
      }
    }
    for (const value of candidates) {
      const alternative = /\bou\b/.test(clause) && candidates.some((other) =>
        other !== value && preferences[other].aspect === preferences[value].aspect)
      if (unsure || alternative) {
        for (const key of keys) {
          if (key === value || rationalePreferencesConflict(key, value)) {
            revoke.add(key)
            add.delete(key)
          }
        }
        continue
      }
      if (correction && !excludedKeys.has(value)) {
        revoke.delete(value)
      }
      if (!revoke.has(value)) add.add(value)
    }
  }
  return { add: [...add], revoke: [...revoke] }
}

export function matchRationalePreference(product: Product, preference: string) {
  const rule = ruleFor(preference)
  if (!rule) return undefined
  const noteMatches = rule.notes && product.variant.sensoryNotes?.some((note) => rule.notes?.test(normalize(note)))
  const supported = noteMatches || (rule.profiles && profileMatches(product, rule.profiles)) ||
    (preference === 'fragrance-gentle' && product.variant.profile === 'floral-suave' &&
      product.benefits.some((benefit) => /^oferece sensacao de limpeza com aroma suave[.!]?$/.test(normalize(benefit)))) ||
    (preference === 'cleansing-gentle' && product.applicationArea === 'body' && product.bodyConcerns.includes('limpeza-suave')) ||
    (preference === 'hydration' && product.subcategory === 'hidratacao') ||
    (preference === 'nutrition' && product.subcategory === 'nutricao')
  return supported ? `combina com a preferência por ${rule.label}` : undefined
}

export function rationaleLimitation(preference: string, hasConfirmedCurrentPreference: boolean) {
  const rule = ruleFor(preference)
  if (rule?.limitation === 'specific-profile') return { label: rule.label, priority: 2 }
  if (rule?.limitation === 'functional-purpose' && !hasConfirmedCurrentPreference) return { label: rule.label, priority: 1 }
  return undefined
}
