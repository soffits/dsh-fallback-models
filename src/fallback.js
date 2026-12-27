import { randomUUID } from 'node:crypto'
import {
  REFUSAL_CODE, boundSummary, candidates, chainFor, failureText, isRefusal, read,
  routeKey, routeLabel, sameRoute, switches, toSelection,
} from './policy.js'
import { sendNotice } from './notify.js'
import {
  DEFAULT_REFUSAL_MAX_LENGTH, DEFAULT_REFUSAL_PATTERNS, compilePatterns,
  toolSucceededThisTurn, watchRefusal,
} from './refusal.js'
import { NOTICE_KIND, chatProjection } from './chat.js'

export { NOTICE_KIND }

export const REASON_PREFIX = 'dsh-fallback-models'

export const SWITCH_EVENT = 'fallback-models/switch'
export const DEFAULT_MODEL_EVENT = 'fallback-models/default-model'

export function switchReason(from, to, failure) {
  const what = isRefusal(failure) ? 'refused to answer' : 'failed'
  return `${REASON_PREFIX}: ${routeLabel(from)} ${what} (${failure.code}); continuing on ${routeLabel(to)}`
}

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) freeze(value[key])
    Object.freeze(value)
  }
  return value
}

export function noticeMessage(from, to, failure, { selectedAt, restore } = {}) {
  const text = isRefusal(failure)
    ? `[model fallback: the reply from ${routeLabel(from)} could not be used. `
      + `Continuing on ${routeLabel(to)}: answer the latest request.]`
    : `[model fallback: the request to ${routeLabel(from)} failed (${failureText(failure)}). `
      + `Continuing on ${routeLabel(to)}: resume the interrupted work where it stopped.]`
  const summary = isRefusal(failure)
    ? `${routeLabel(from)} refused to answer; switched to ${routeLabel(to)}`
    : `${routeLabel(from)} failed (${failure.code}); switched to ${routeLabel(to)}`
  return freeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: {
      kind: NOTICE_KIND, form: 'notice', summary: boundSummary(summary),
      ...(selectedAt !== undefined && { selectedAt }),
      ...(restore && { restore: routeKey(restore) }),
    },
  })
}

function failedRoute(agent, provider) {
  const header = agent.session.requestHeader?.()?.config
  if (header && header.provider === provider) return toSelection(header)
  const current = agent.model.current()
  if (current && current.provider === provider) return toSelection(current)
  return { provider, model: current?.model ?? '' }
}

export async function installFallback(ctx, config) {
  const chats = await ctx.sessionProjections.register(chatProjection)
  const logger = ctx.logger('fallback-models')
  const chains = new Map()
  const moved = new WeakMap()
  let disposed = false

  function settings() {
    return {
      chain: read(config.chain) ?? [],
      presets: read(config.presets) ?? {},
      codes: read(config.codes),
      scope: read(config.scope) ?? 'turn',
      refusalPatterns: read(config.refusalPatterns) ?? DEFAULT_REFUSAL_PATTERNS,
      refusalMaxLength: read(config.refusalMaxLength) ?? DEFAULT_REFUSAL_MAX_LENGTH,
      notify: read(config.notify),
    }
  }

  let compiled = { key: undefined, patterns: [] }
  function patterns(sources) {
    const key = JSON.stringify(sources)
    if (compiled.key !== key) {
      compiled = {
        key,
        patterns: compilePatterns(sources, (source, message) => logger.warn('ignoring refusal pattern %s: %s', source, message)),
      }
    }
    return compiled.patterns
  }

  function presetOf(agent) {
    try {
      return ctx.get('agentPresets')?.presetForSession?.(agent.session) ?? undefined
    } catch {
      return undefined
    }
  }

  function hostDefault() {
    try {
      return ctx.get('agentDefaultModel')?.currentSelection?.() ?? undefined
    } catch {
      return undefined
    }
  }

  function declaredDefault(session) {
    try {
      return ctx.bail(DEFAULT_MODEL_EVENT, session) ?? undefined
    } catch (error) {
      logger.warn('a %s listener failed: %s', DEFAULT_MODEL_EVENT, error instanceof Error ? error.message : String(error))
      return undefined
    }
  }

  function mayFallBack(session, failed) {
    const { chat, turn, selection } = chats.stateOf(session)
    if (!chat || !turn) return false
    const previous = moved.get(session)
    const picked = selection !== null && selection !== previous?.selection
    const start = !picked && previous && sameRoute(previous.target, failed) ? previous.original : failed
    return sameRoute(declaredDefault(session), start) || (!picked && sameRoute(hostDefault(), start))
  }

  async function pick(list, tried, signal) {
    let providers
    try {
      providers = new Set(ctx.llm.listProviders().map(info => info.id))
    } catch {
      providers = undefined
    }
    for (const route of list) {
      tried.add(routeKey(route))
      if (providers && !providers.has(route.provider)) {
        logger.warn('skipping fallback %s: provider is not registered', routeLabel(route))
        continue
      }
      try {
        await ctx.llm.resolveCallConfig(route, signal)
      } catch (error) {
        if (signal.aborted) return undefined
        logger.warn('skipping fallback %s: %s', routeLabel(route), error instanceof Error ? error.message : String(error))
        continue
      }
      return route
    }
    return undefined
  }

  async function recover(payload, next) {
    const downstream = await next()
    if (downstream?.kind === 'retry') return downstream
    const { agent, failure, signal, provider, turn } = payload
    if (disposed || signal.aborted || !agent || !failure) return downstream
    const current = settings()
    if (!switches(current.codes, failure.code)) return downstream
    const chain = chainFor(current, presetOf(agent))
    if (chain.length === 0) return downstream

    const session = agent.session
    const failed = failedRoute(agent, provider)
    let state = chains.get(session)
    if (!mayFallBack(session, failed)) return downstream
    if (state === undefined) {
      const original = moved.get(session)?.original ?? agent.model.current() ?? failed
      state = { original: toSelection(original), tried: new Set(), target: undefined, turn }
    }
    state.tried.add(routeKey(failed))
    const target = await pick(candidates(chain, failed, state.tried), state.tried, signal)
    if (disposed || signal.aborted || !mayFallBack(session, failed)) return downstream
    if (target === undefined) {
      logger.warn('%s failed (%s); no untried fallback left', routeLabel(failed), failureText(failure))
      return downstream
    }

    state.agent = agent
    state.target = target
    state.turn = turn
    chains.set(session, state)
    const reason = switchReason(failed, target, failure)
    try {
      const selectedAt = session.seq
      agent.model.select(target)
      moved.set(session, { original: state.original, target, selection: selectedAt })
      agent.cancel({ kind: 'hook', reason }, { keepInbox: true })
      const notice = noticeMessage(failed, target, failure, {
        selectedAt, restore: current.scope === 'turn' && state.original,
      })
      agent.followup(notice)
      if (agent.inbox.nextTurn[0]?.id !== notice.id && agent.inbox.remove(notice.id)) {
        agent.inbox.prepend('next-turn', notice)
      }
    } catch (error) {
      logger.error('could not switch %s to %s: %s', routeLabel(failed), routeLabel(target),
        error instanceof Error ? error.message : String(error))
      state.turn = turn - 1
      return downstream
    }
    logger.warn('%s failed (%s); switched to %s', routeLabel(failed), failureText(failure), routeLabel(target))
    announce({
      agent,
      sessionId: String(session.id),
      turn,
      from: failed,
      to: target,
      failure,
      refusal: isRefusal(failure),
    }, current.notify)
    return undefined
  }

  function announce(info, notify) {
    try {
      ctx.emit(SWITCH_EVENT, info)
    } catch (error) {
      logger.warn('a %s listener failed: %s', SWITCH_EVENT, error instanceof Error ? error.message : String(error))
    }
    void sendNotice(ctx, logger, info, notify)
  }

  async function refusalSwitches(options, current, signal) {
    if (disposed || signal?.aborted || !switches(current.codes, REFUSAL_CODE)) return false
    if (toolSucceededThisTurn(options.messages)) return false
    let agent
    try {
      agent = ctx.get('agents')?.get(options.sessionId)
    } catch {
      agent = undefined
    }
    if (!agent) return false
    const chain = chainFor(current, presetOf(agent))
    if (chain.length === 0) return false
    const failed = { provider: options.provider, model: options.model }
    const state = chains.get(agent.session)
    if (!mayFallBack(agent.session, failed)) return false
    const tried = new Set(state?.tried ?? [])
    tried.add(routeKey(failed))
    const target = await pick(candidates(chain, failed, tried), tried, signal ?? new AbortController().signal)
    return target !== undefined && !disposed && !signal?.aborted && mayFallBack(agent.session, failed)
  }

  ctx.on('llm/stream', (options, next) => {
    const current = settings()
    const list = patterns(current.refusalPatterns)
    if (disposed || list.length === 0 || options?.sessionId === undefined || options.purpose !== undefined
      || !switches(current.codes, REFUSAL_CODE) || chainFor(current, undefined).length === 0 && Object.keys(current.presets).length === 0) {
      return next()
    }
    return watchRefusal(next(), () => refusalSwitches(options, settings(), options.signal), {
      patterns: list,
      maxLength: current.refusalMaxLength,
    })
  })

  ctx.on('agent/request-error', recover)

  ctx.on('agent/request-finish', (payload, next) => {
    const { reason, config } = payload
    if (reason.kind !== 'error') return next()
    return recover({ ...payload, failure: reason.failure, provider: config.provider }, next)
  })

  ctx.on('agent/disposed', ({ agent }) => {
    if (chains.get(agent.session)?.agent === agent) chains.delete(agent.session)
  })

  ctx.effect(() => () => {
    disposed = true
    const pending = [...chains.values()]
    chains.clear()
    if (settings().scope !== 'turn') return
    for (const state of pending) restore(state)
  }, 'fallback-models: lifetime')

  ctx.on('session/event', (session, event) => {
    if (event.type !== 'turn/end') return
    const state = chains.get(session)
    if (state === undefined || event.data?.turn <= state.turn) return
    chains.delete(session)
    if (!disposed && settings().scope === 'turn') queueMicrotask(() => restore(state))
  })

  function restore(state) {
    const agent = state.agent
    if (!agent || state.target === undefined) return
    try {
      if (!sameRoute(agent.model.current(), state.target)) return
      const { session } = agent
      if (chats.stateOf(session).selection !== moved.get(session)?.selection) return
      agent.model.select(state.original)
      moved.delete(session)
      logger.info('back to %s', routeLabel(state.original))
    } catch (error) {
      logger.warn('could not restore %s: %s', routeLabel(state.original), error instanceof Error ? error.message : String(error))
    }
  }
}
