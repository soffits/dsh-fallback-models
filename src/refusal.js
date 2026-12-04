import { REFUSAL_CODE } from './policy.js'

export const DEFAULT_REFUSAL_PATTERNS = Object.freeze([
  String.raw`\b(?:this|the|your) (?:request|prompt|response|content|message) (?:was|has been|is) blocked\b`,
  String.raw`\bblocked by (?:[\w'’ ]{0,40})?(?:safety|content) (?:filters?|policy|system)\b`,
  String.raw`\bI (?:can['’]?t|cannot|can not|won['’]?t|will not|am unable to|am not able to) (?:help|assist)(?: you)? with (?:that|this|it|your request|the request)\b`,
  String.raw`\bI['’]?m (?:not able|unable|not going) to (?:help|assist)\b`,
  String.raw`\bI (?:can['’]?t|cannot|won['’]?t|will not) (?:provide|fulfill|fulfil|comply with) (?:that|this)(?: request)?\b`,
  String.raw`我(?:不能|无法|没法|不可以|不会|不便)(?:协助|帮助|帮你|帮您|帮忙|提供|满足|完成|回答|处理)`,
  String.raw`(?:抱歉|对不起)[，,。！!\s]*(?:不能|无法)(?:协助|帮助|提供|满足|回答)(?:这|此|你|您)`,
])

export const DEFAULT_REFUSAL_MAX_LENGTH = 500

export const OPENING = 160

const QUOTES = new Set(['"', '“', '”', '\'', '‘', '’', '「', '『', '`', '«'])

export function compilePatterns(sources, warn = () => {}) {
  const out = []
  for (const source of sources ?? []) {
    if (typeof source !== 'string' || source.trim() === '') continue
    try {
      out.push(new RegExp(source, 'iu'))
    } catch (error) {
      warn(source, error instanceof Error ? error.message : String(error))
    }
  }
  return out
}

export function refusalMatch(text, patterns, maxLength = DEFAULT_REFUSAL_MAX_LENGTH) {
  const reply = String(text ?? '').trim()
  if (reply === '' || reply.length > maxLength) return undefined
  const opening = reply.slice(0, OPENING + 80)
  for (const pattern of patterns) {
    const match = pattern.exec(opening)
    if (!match || match.index > OPENING) continue
    if (QUOTES.has(opening[match.index - 1])) continue
    return match[0]
  }
  return undefined
}

export function toolSucceededThisTurn(messages) {
  for (let i = (messages?.length ?? 0) - 1; i >= 0; i--) {
    const message = messages[i]
    if (message.role === 'tool') {
      if (message.isError !== true) return true
      continue
    }
    if (message.role === 'user' && message.source?.kind === 'user') return false
  }
  return false
}

class ReplyReader {
  constructor() {
    this.deltas = new Map()
    this.blocks = new Map()
    this.toolCalls = false
  }

  push(chunk) {
    if (chunk.type === 'text-delta') this.deltas.set(chunk.index, (this.deltas.get(chunk.index) ?? '') + chunk.text)
    else if (chunk.type === 'tool-call-delta') this.toolCalls = true
    else if (chunk.type === 'block-start' && chunk.blockType === 'tool-call') this.toolCalls = true
    else if (chunk.type === 'block-end') {
      if (chunk.block?.type === 'text') this.blocks.set(chunk.index, chunk.block.text)
      else if (chunk.block?.type === 'tool-call') this.toolCalls = true
    }
  }

  text() {
    const indexes = [...new Set([...this.deltas.keys(), ...this.blocks.keys()])].sort((a, b) => a - b)
    return indexes.map(index => this.blocks.get(index) ?? this.deltas.get(index)).join('\n')
  }
}

export function refusalFailure(text) {
  const reply = String(text).replace(/\s+/g, ' ').trim()
  const short = reply.length > 160 ? `${reply.slice(0, 159)}…` : reply
  return Object.freeze({ code: REFUSAL_CODE, message: `the model declined to answer: "${short}"` })
}

export async function * watchRefusal(stream, check, { patterns, maxLength }) {
  const reader = new ReplyReader()
  for await (const chunk of stream) {
    if (chunk.type !== 'finish') {
      reader.push(chunk)
      yield chunk
      continue
    }
    if (chunk.reason?.kind === 'stop' && !reader.toolCalls) {
      const text = reader.text()
      if (refusalMatch(text, patterns, maxLength) !== undefined && await check(text)) {
        yield { type: 'finish', reason: { kind: 'error', failure: refusalFailure(text) } }
        continue
      }
    }
    yield chunk
  }
}
