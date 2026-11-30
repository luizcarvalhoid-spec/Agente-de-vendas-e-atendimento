import type { Product } from '../catalog/product-schema.js'
import { normalize, type ContextListUpdate } from './customer-needs.js'

// Exact profile IDs and sensory notes carry different kinds of commercial evidence.
const preferences = {
  'cleansing-intense': { aspect: 'cleansing', text: /\blimpeza (?:mais )?intensa\b/, profiles: ['limpeza-intensa'], label: 'limpeza intensa' },
  'cleansing-deep': { aspect: 'cleansing', text: /\blimpeza (?:mais )?profunda\b/, profiles: ['limpeza-profunda'], label: 'limpeza profunda' },
  'cleansing-gentle': { aspect: 'cleansing', text: /\blimpeza (?:mais )?suave\b/, profiles: ['limpeza-suave'], label: 'limpeza suave' },
  hydration: { aspect: 'hydration', text: /\b(?:hidratacao|hidratante)\b/, profiles: ['hidratacao-conforto', 'hidratacao-equilibrada', 'hidratacao-fresca', 'hidratacao-leve', 'cachos-hidratados', 'citrico-hidratante'], label: 'hidratação' },
  'nutrition-intense': { aspect: 'nutrition', text: /\bnutricao (?:mais )?intensa\b/, profiles: ['nutricao-intensa'], label: 'nutrição intensa' },
  nutrition: { aspect: 'nutrition', text: /\bnutricao\b(?! (?:mais )?intensa\b)/, profiles: ['nutricao-intensa', 'nutricao-envolvente'], label: 'nutrição' },
  'fragrance-gentle': { aspect: 'fragrance', text: /\b(?:fragrancia|aroma) (?:mais )?suave\b/, notes: /\b(?:fragrancia|aroma) suave\b/, profiles: ['floral-suave'], label: 'fragrância suave' },
  'fragrance-intense': { aspect: 'fragrance', text: /\b(?:fragrancia|aroma) (?:mais )?intens[ao]\b/, notes: /\b(?:fragrancia|aroma) intens[ao]\b/, label: 'fragrância intensa' },
  'freshness-intense': { aspect: 'freshness', text: /\bfrescor (?:mais )?intenso\b/, notes: /\bfrescor intenso\b/, label: 'frescor intenso' },
  freshness: { aspect: 'freshness', text: /\b(?:refrescante|frescor(?! (?:mais )?intenso\b))\b/, notes: /\b(?:frescor|refrescante)\b/, profiles: ['oleosidade-frescor', 'frescor-citrico', 'citrico-refrescante', 'hidratacao-fresca'], label: 'frescor' },
  citrus: { aspect: 'scent', text: /\bcitric[ao]\b/, notes: /\bcitric[ao]\b/, profiles: ['frescor-citrico', 'citrico-refrescante', 'citrico-hidratante'], label: 'um perfil cítrico' },
  herbal: { aspect: 'scent', text: /\bherbal\b/, notes: /\bherbal\b/, profiles: ['equilibrio-herbal', 'herbal-equilibrante'], label: 'um perfil herbal' },
  mint: { aspect: 'mint', text: /\bhortela\b/, notes: /\bhortela\b/, label: 'hortelã' },
  lemon: { aspect: 'lemon', text: /\blimao\b/, notes: /\blimao\b/, label: 'limão' },
} satisfies Record<string, {
  aspect: string; text: RegExp; label: string; profiles?: readonly string[]; notes?: RegExp
}>

export type RationalePreference = keyof typeof preferences

const keys = Object.keys(preferences) as RationalePreference[]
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

export function readRationalePreferenceUpdate(text: string, excluded: readonly string[]): ContextListUpdate<RationalePreference> {
  const normalized = normalize(text).replace(/\b(limpeza|fragrancia|aroma) ((?:mais )?(?:intens[ao]|suave|profunda)) ou ((?:mais )?(?:intens[ao]|suave|profunda))\b/g,
    '$1 $2 ou $1 $3')
  const removed: string[] = []
  const removalPhrase = /\b(?:em vez de|no lugar de|nao prefiro)\s+([^,.!?;]+?)(?=[,.!?;]|\s+(?:(?:e|mas)\s+)?(?:tambem\s+)?(?:prefiro|quero|gosto de)\b|$)/g
  const positive = normalized.replace(removalPhrase, (_, term: string) => {
    removed.push(term)
    return ''
  })
  const candidates = mentionedPreferences(positive)
  const unsure = /\b(?:talvez|nao sei se)\b/.test(positive)
  const ambiguous = candidates.filter((value) =>
    unsure || (/\bou\b/.test(positive) && candidates.some((other) => other !== value &&
      preferences[other].aspect === preferences[value].aspect)))
  const revoke = suppressedRationalePreferences([...excluded, ...removed])
  for (const value of ambiguous) {
    revoke.push(value, ...keys.filter((other) => rationalePreferencesConflict(value, other)))
  }
  return { add: candidates.filter((value) => !revoke.includes(value)), revoke }
}

export function matchRationalePreference(product: Product, preference: string) {
  const rule: { label: string; profiles?: readonly string[]; notes?: RegExp } | undefined =
    Object.hasOwn(preferences, preference) ? preferences[preference as RationalePreference] : undefined
  if (!rule) return undefined
  const noteMatches = rule.notes && product.variant.sensoryNotes?.some((note) => rule.notes?.test(normalize(note)))
  const supported = noteMatches || (rule.profiles && profileMatches(product, rule.profiles)) ||
    (preference === 'cleansing-gentle' && product.applicationArea === 'body' && product.bodyConcerns.includes('limpeza-suave')) ||
    (preference === 'hydration' && product.subcategory === 'hidratacao') ||
    (preference === 'nutrition' && product.subcategory === 'nutricao')
  return supported ? `combina com a preferência por ${rule.label}` : undefined
}

export function rationalePreferenceLabel(preference: string) {
  return Object.hasOwn(preferences, preference) ? preferences[preference as RationalePreference].label : undefined
}
