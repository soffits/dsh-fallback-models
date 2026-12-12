import { z } from 'zod'
import { routeKey } from './policy.js'

export const NOTICE_KIND = 'model-fallback'

function humanMessage(source) {
  if (source?.kind !== 'user' && source?.kind !== 'retry') return false
  const caller = source.principal
  return caller === undefined || caller?.kind === 'owner'
    || (typeof caller?.kind === 'string' && caller.kind.endsWith('-user'))
}

export const chatProjection = {
  key: 'fallbackModelsChat',
  stateVersion: 1,
  stateSchema: z.object({
    inherited: z.int(),
    chat: z.boolean().nullable(),
    turn: z.boolean().nullable(),
    selection: z.int().nullable(),
    restore: z.string().nullable(),
    restoreAt: z.int().nullable(),
  }),
  init(header, inherited) {
    const child = header.origin === 'subagent' || header.delegationDepth > 0
    return { inherited, chat: child ? false : null, turn: null, selection: null, restore: null, restoreAt: null }
  },
  apply(state, event) {
    if (state.chat === false || event.seq < state.inherited) return state
    if (event.type === 'model/selection') {
      const automatic = event.seq === state.restoreAt && routeKey(event.data) === state.restore
      return { ...state, selection: automatic ? null : event.seq, restore: null, restoreAt: null }
    }
    if (event.type === 'turn/start') return { ...state, turn: null, restore: null, restoreAt: null }
    if (event.type === 'turn/end' && state.restore !== null) return { ...state, restoreAt: event.seq + 1 }
    if (event.type !== 'user/message') return state
    const { source } = event.data
    if (source?.kind === NOTICE_KIND) {
      if (source.selectedAt !== state.selection || !state.chat) return state
      const restore = typeof source.restore === 'string' ? source.restore : null
      return { ...state, turn: state.turn ?? true, restore }
    }
    const human = humanMessage(source)
    if (!human && !source?.principal && source?.kind !== 'schedule' && (source?.form || source?.kind === 'runtime-context')) return state
    return { ...state, chat: state.chat ?? human, turn: state.turn !== false && human }
  },
}
