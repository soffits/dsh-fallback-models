import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chatProjection as chat, NOTICE_KIND } from '../src/chat.js'
import { routeKey } from '../src/policy.js'

const message = source => ({ type: 'user/message', data: { source } })
const human = message({ kind: 'user', principal: { kind: 'matrix-user' } })
const schedule = message({ kind: 'schedule' })
const start = { type: 'turn/start' }
const end = { type: 'turn/end' }

function replay(header, inherited, events) {
  const state = events.reduce((state, event, seq) => chat.apply(state, { seq, ...event }), chat.init(header, inherited))
  return chat.stateSchema.parse(state)
}

test('ordinary forks start at their own prompt, children stay excluded with either header field', () => {
  const events = [schedule, end, start, message({ kind: 'runtime-context' }), human, message({ kind: 'context', form: 'notice' })]
  const fork = replay({ parentSession: 'old' }, 2, events)
  assert.equal(fork.chat, true)
  assert.equal(fork.turn, true)
  assert.equal(replay({ origin: 'subagent' }, 2, events).chat, false)
  assert.equal(replay({ delegationDepth: 1 }, 2, events).chat, false)
  assert.equal(replay({}, 0, events).chat, false)
})

test('unknown senders and mixed turns cannot trigger a switch', () => {
  for (const source of [{}, { kind: 'user', principal: { kind: 'external' } }, { kind: 'other' }]) {
    const state = replay({}, 0, [start, human, end, start, message(source), human])
    assert.equal(state.chat, true)
    assert.equal(state.turn, false)
  }
})

test('only the matching restore immediately after a fallback survives replay as an automatic selection', () => {
  const original = { provider: 'a', model: 'm' }
  const backup = { provider: 'b', model: 'm' }
  const pick = data => ({ type: 'model/selection', data })
  const notice = message({ kind: NOTICE_KIND, selectedAt: 2, restore: routeKey(original) })
  const events = [start, human, pick(backup), end, start, notice, end]
  assert.equal(replay({}, 0, [...events, pick(original), start, human]).selection, null)
  assert.equal(replay({}, 0, [...events, pick(backup)]).selection, 7)
  assert.equal(replay({}, 0, [...events, start, pick(original)]).selection, 8)
  assert.equal(replay({}, 0, [start, human, pick(backup), pick(original), end, start, notice, end, pick(original)]).selection, 8)
})
