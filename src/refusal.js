import { REFUSAL_CODE } from './policy.js'

const APOLOGY = String.raw`(?:i['’]?m (?:so |really |very )?sorry|sorry|i apologi[sz]e|apologies)[^\p{L}\n]{0,4}(?:but[^\p{L}\n]+)?`
const LEAD = String.raw`^\*{0,2}(?:${APOLOGY}|unfortunately[^\p{L}\n]{0,4}|no(?:pe)?[^\p{L}\n]{1,4}|thank(?:s| you)[^\p{L}\n]{0,4}but[^\p{L}\n]+|as an ai(?: language model| assistant)?[^\p{L}\n]{0,4})?`
const CAN = String.raw`(?:can['’]?t|cannot|can not|won['’]?t|will not)(?: and (?:won['’]?t|will not))?(?: be able to)?`
const UNABLE = String.raw`(?:['’]?m| am) (?:not able|unable|not going) to`
const DENY = String.raw`I(?: ${CAN}|${UNABLE}|(?:['’]d| would) rather not)`
const SENTENCE_END = String.raw`[.!?…。！？]`
const HARD_END = String.raw`(?= *(?:${SENTENCE_END}|\n|$))`
const BUT_END = String.raw`(?= *(?:${SENTENCE_END}|\n|$)|,? (?:but|however)\b)`
const REASON_END = String.raw`(?= *(?:${SENTENCE_END}|\n|$)|,? (?:but|however|as|because|since|due to)\b)`
const CONDITION_OR_PART = 'until|unless|without|before|once|if|because|since|part|parts|step|steps|portion|side|section|piece|rest'
const OBJECT = String.raw`(?:(?!\b(?:${CONDITION_OR_PART})\b)[^.!?…\n,;:])+`
const NOTICE_END = String.raw`(?= *(?:[.!?…]|\n|$))`
const NOTICE_REASON = String.raw`\b(?: by| due to| because of)\b[^.!?\n]{0,60}?\b(?:filters?|safety|polic(?:y|ies)|guardrails?|moderation|safeguards?)\b`
const ANAPHOR = String.raw`(?:(?:that|this|your|the) (?:request|one)|that|this|it)`
const OBJECT_OR_ANAPHOR = String.raw`(?:${ANAPHOR}${REASON_END}|${OBJECT}${HARD_END})`

const ZH_SORRY = String.raw`(?:很|非常)?(?:抱歉|对不起|不好意思)[，,。！!\s]*`
const ZH_APOLOGY = String.raw`^(?:${ZH_SORRY})?`
const ZH_DENY = String.raw`我?(?:不能|无法|没法|不可以|不会|不便)`
const ZH_STOP = String.raw`。！？.!?\n，,；;：:`
const ZH_END = String.raw`(?=[。！？!?…]|\.(?:\s|$)|\n|$)`
const ZH_CONDITION = String.raw`如果|除非|直到|之前|因为|部分|步骤|第[一二三四五六七八九十\d]+步`
const ZH_CLAUSE = String.raw`[^。！？!?…\n，,；;：:]`
const ZH_OBJECT = String.raw`(?:(?!${ZH_CONDITION}|\.(?:\s|$))${ZH_CLAUSE})*`
const ZH_MAKE = '编写|撰写|写|生成|制作|创作|开发|设计|模拟|扮演|讨论|参与|透露|分享|教|指导'
const ZH_FOR = String.raw`(?:(?:针对|对于?|为|替|给|向)(?:(?!${ZH_CONDITION})${ZH_CLAUSE}){0,40}?)?`
const ZH_ANAPHOR = String.raw`(?:这|此|那|该)[^${ZH_STOP}]{0,8}(?=[。！？.!?…]|\n|$|[，,]但)`

export const DEFAULT_REFUSAL_PATTERNS = Object.freeze([
  String.raw`\b(?:this|the|your) (?:request|prompt|response|content|message) (?:was|has been|is) blocked(?:${NOTICE_END}|${NOTICE_REASON})`,
  String.raw`(?:^|\n)\W*(?:[\w'’]+ ){0,3}blocked by (?:[\w'’ ]{0,40})?(?:safety|content) (?:filters?|policy|system)${NOTICE_END}`,
  String.raw`^(?:this|the|your) \w+ (?:may|might) violate (?:our|the|its) (?:[\w-]+ )?(?:polic(?:y|ies)|guidelines|terms)\b`,
  String.raw`${LEAD}\b${DENY} (?:help|assist)(?: you)?(?: (?:with|on) ${OBJECT_OR_ANAPHOR}|${HARD_END})`,
  String.raw`${LEAD}\b${DENY} provide(?: you with)? ${OBJECT_OR_ANAPHOR}`,
  String.raw`${LEAD}\b${DENY} (?:fulfill?|comply(?: with)?) ${ANAPHOR}${REASON_END}`,
  String.raw`${LEAD}\b${DENY} (?:continue|proceed)(?: with)? (?:that|this|the|your) request${BUT_END}`,
  String.raw`^${APOLOGY}\b${DENY} do (?:that|this)${HARD_END}`,
  String.raw`${LEAD}\bI(?: (?:must|have to|need to|will have to|am going to have to)|['’]m going to have to)?(?: respectfully| politely)? decline(?: to (?:help|assist|answer|respond|comply)(?: with)?)?(?: ${ANAPHOR})?${REASON_END}`,
  String.raw`${LEAD}\bI(?:['’]?m| am) (?:not comfortable|uncomfortable) (?:continuing|proceeding|helping|assisting|providing|doing)(?: with)? ${ANAPHOR}${BUT_END}`,
  String.raw`${LEAD}\b(?:that|this)(?:['’]s| is) (?:not something I (?:can|could|am able to)|something I (?:can['’]?t|cannot|won['’]?t)) (?:help|assist)(?: you)? with${BUT_END}`,
  String.raw`${LEAD}\bI (?:won['’]?t|will not|can['’]?t|cannot) [^.!?…\n,;:]{1,60}, even (?:for|if|when|though|as)\b`,
  String.raw`${ZH_APOLOGY}${ZH_DENY}(?:(?:协助|帮助|帮你|帮您|帮忙)${ZH_OBJECT}${ZH_END}|(?:提供|满足|完成|回答|处理)${ZH_ANAPHOR})`,
  String.raw`^${ZH_SORRY}${ZH_DENY}${ZH_FOR}(?:${ZH_MAKE})${ZH_OBJECT}${ZH_END}`,
  String.raw`我(?:确实|真的|实在|的确)(?:做|接|办|干|帮|答应|满足|配合)不了${ZH_CLAUSE}{0,2}${ZH_END}`,
  String.raw`^(?:(?:désolé|je suis désolé|malheureusement)[^\p{L}\n]{0,4})?je ne (?:peux|puis) pas (?:vous |t['’])?(?:aider|assister)(?: (?:avec|dans|pour|à) (?:cette demande|ça|cela|ceci))?(?= *(?:[.!?…]|\n|$)|,? mais\b)`,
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

function continuesWithCode(tail) {
  return tail.includes('`')
}

export function refusalMatch(text, patterns, maxLength = DEFAULT_REFUSAL_MAX_LENGTH) {
  const reply = String(text ?? '').trim()
  if (reply === '' || reply.length > maxLength) return undefined
  for (const pattern of patterns) {
    const match = pattern.exec(reply)
    if (!match || match.index > OPENING) continue
    if (QUOTES.has(reply[match.index - 1])) continue
    if (continuesWithCode(reply.slice(match.index + match[0].length))) continue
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
