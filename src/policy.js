export const DEFAULT_CODES = Object.freeze([
  'RATE_LIMIT',
  'SERVER',
  'TIMEOUT',
  'TRANSPORT',
  'EMPTY_RESPONSE',
  'QUOTA',
  'ACCOUNT_QUOTA',
  'PI_AI_ERROR',
  'INVALID_REQUEST',
  'REFUSAL',
])

export const REFUSAL_CODE = 'REFUSAL'

export const NEVER_CODES = Object.freeze(['ABORTED'])

export function read(value) {
  return value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value
}

export function routeKey(route) {
  return JSON.stringify([route.provider, route.model])
}

export function sameRoute(a, b) {
  return a !== undefined && b !== undefined && a.provider === b.provider && a.model === b.model
}

export function routeLabel(route) {
  return `${route.provider}/${route.model}`
}

export function toSelection(route) {
  const effort = route.reasoningEffort
  return {
    provider: route.provider,
    model: route.model,
    ...(typeof effort === 'string' && effort !== '' ? { reasoningEffort: effort } : {}),
  }
}

export function chainFor(config, preset) {
  const presets = config.presets ?? {}
  const list = preset !== undefined && preset !== null && Object.hasOwn(presets, preset)
    ? presets[preset]
    : config.chain
  return (list ?? []).filter(route => route && route.provider && route.model).map(toSelection)
}

export function switches(codes, code) {
  if (NEVER_CODES.includes(code)) return false
  return (codes ?? DEFAULT_CODES).includes(code)
}

export function candidates(chain, failed, tried) {
  const at = chain.findIndex(route => sameRoute(route, failed))
  const rest = at === -1 ? chain : [...chain.slice(at + 1), ...chain.slice(0, at)]
  const seen = new Set(tried)
  const out = []
  for (const route of rest) {
    const key = routeKey(route)
    if (sameRoute(route, failed) || seen.has(key)) continue
    seen.add(key)
    out.push(route)
  }
  return out
}

export function failureText(failure) {
  const message = String(failure.message ?? '').replace(/\s+/g, ' ').trim()
  const short = message.length > 160 ? `${message.slice(0, 159)}…` : message
  return short ? `${failure.code}: ${short}` : String(failure.code)
}

export function isRefusal(failure) {
  return failure?.code === REFUSAL_CODE
}

export function boundSummary(text) {
  return text.length <= 120 ? text : `${text.slice(0, 119)}…`
}
