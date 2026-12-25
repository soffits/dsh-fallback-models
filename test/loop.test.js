import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { LlmAdapter } from '@deepseek-ai/dsh-llm'
import * as LlmRetry from '@deepseek-ai/dsh-llm-retry'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as plugin from '../index.js'
import { DEFAULT_MODEL_EVENT, NOTICE_KIND, REASON_PREFIX, SWITCH_EVENT } from '../src/fallback.js'

const FAST_RETRY = {
  mode: 'normal',
  maxRetries: 2,
  retryableCodes: ['RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'EMPTY_RESPONSE'],
  initialDelayMs: 1,
  maxDelayMs: 1,
  jitterRatio: 0,
}

class ScriptedAdapter extends LlmAdapter {
  constructor(behaviour, policy = FAST_RETRY) {
    super()
    this.behaviour = behaviour
    this.policy = policy
    this.calls = []
  }

  providerInfo(provider) { return { id: provider, name: provider } }
  providerRetryPolicy() { return this.policy }
  async listModels() { return [] }

  async * stream(options) {
    const key = `${options.provider}/${options.model}`
    this.calls.push(key)
    const planned = this.behaviour[key]
    const outcome = (Array.isArray(planned) ? planned.shift() : planned) ?? 'ok'
    if (outcome !== 'ok' && !outcome.startsWith('text:')) {
      yield { type: 'finish', reason: { kind: 'error', failure: { code: outcome, message: `${key} is down` } } }
      return
    }
    const text = outcome === 'ok' ? `hello from ${key}` : outcome.slice('text:'.length)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

function userMessage(text, source = { kind: 'user' }) {
  return {
    id: `m-${Math.random().toString(36).slice(2)}`,
    role: 'user',
    content: [{ type: 'text', text }],
    source,
  }
}

async function host(t, behaviour, config, policy, { defaultModel = { provider: 'main', model: 'm1' }, route = { provider: 'main', model: 'm1' } } = {}) {
  const ctx = new Context()
  t.after(() => ctx.dispose?.() ?? ctx.scope?.dispose?.())
  await mountAgentLoopTestDependencies(ctx)
  const sent = []
  const places = new Map()
  ctx.provide('testNotifier', {
    send: async (request) => { sent.push(request); return { ok: true } },
    topics: () => [...places].map(([sessionId, threadId]) => ({ chatId: -1, threadId, name: null, sessionId })),
  })
  if (defaultModel !== null) ctx.provide('agentDefaultModel', { currentSelection: () => ({ ...defaultModel }) })
  const switched = []
  ctx.on(SWITCH_EVENT, info => switched.push(info))
  const adapter = new ScriptedAdapter(behaviour, policy)
  ctx.llm.registerAdapter(['main', 'backup', 'spare'], adapter)
  await ctx.plugin(LlmRetry)
  await ctx.plugin(plugin, config)
  const harness = await mountAgentLoopTestHarness(ctx)
  const agent = await harness.create(SessionId(`s-${Math.random().toString(36).slice(2)}`), route)
  return { ctx, adapter, agent, harness, sent, switched, places }
}

async function runTurn(agent, text, source) {
  agent.followup(userMessage(text, source))
  for (let i = 0; i < 5; i++) {
    await agent.whenIdle()
    await new Promise(resolve => setTimeout(resolve, 10))
    if (agent.status === 'idle') break
  }
}

function events(agent, type) {
  return agent.session.snapshotEvents(0).filter(event => event.type === type)
}

function turnEnds(agent) {
  return events(agent, 'turn/end').map(event => event.data.reason)
}

test('an empty chain changes nothing: the failure ends the turn', async (t) => {
  const { agent, adapter } = await host(t, { 'main/m1': 'SERVER' }, { chain: [] })
  await runTurn(agent, 'hi')
  assert.deepEqual(adapter.calls, ['main/m1', 'main/m1', 'main/m1'])
  assert.deepEqual(turnEnds(agent).map(reason => reason.kind), ['error'])
  assert.equal(events(agent, 'model/selection').length, 0)
})

test('after DSH retries run out, the work continues on the next model and returns next turn', async (t) => {
  const { agent, adapter } = await host(t, { 'main/m1': 'SERVER' }, {
    chain: [{ provider: 'backup', model: 'b1' }, { provider: 'spare', model: 's1' }],
  })
  await runTurn(agent, 'hi')
  assert.deepEqual(adapter.calls, ['main/m1', 'main/m1', 'main/m1', 'backup/b1'])

  const ends = turnEnds(agent)
  assert.equal(ends.length, 2)
  assert.equal(ends[0].kind, 'aborted')
  assert.equal(ends[0].reason.kind, 'hook')
  assert.match(ends[0].reason.reason, new RegExp(`^${REASON_PREFIX}: main/m1 failed \\(SERVER\\); continuing on backup/b1`))
  assert.equal(ends[1].kind, 'completed')

  const notices = events(agent, 'user/message').filter(event => event.data.source.kind === NOTICE_KIND)
  assert.equal(notices.length, 1)
  assert.equal(notices[0].data.source.form, 'notice')
  assert.equal(notices[0].data.source.summary, 'main/m1 failed (SERVER); switched to backup/b1')

  const answer = events(agent, 'assistant/message').at(-1)
  assert.equal(answer.data.message.source.model, 'b1')
  assert.deepEqual(agent.model.current(), { provider: 'main', model: 'm1' })

  adapter.behaviour['main/m1'] = 'ok'
  await runTurn(agent, 'again')
  assert.equal(adapter.calls.at(-1), 'main/m1')
})

for (const code of ['QUOTA', 'INVALID_REQUEST']) {
  test(`each model is tried once; when all fail with ${code} the turn ends with the error and the model is restored`, async (t) => {
    const { agent, adapter } = await host(t, {
      'main/m1': code, 'backup/b1': code, 'spare/s1': code,
    }, {
      chain: [{ provider: 'backup', model: 'b1' }, { provider: 'spare', model: 's1' }, { provider: 'main', model: 'm1' }],
    })
    await runTurn(agent, 'hi')
    assert.deepEqual(adapter.calls, ['main/m1', 'backup/b1', 'spare/s1'])
    assert.deepEqual(turnEnds(agent).map(reason => reason.kind), ['aborted', 'aborted', 'error'])
    assert.deepEqual(agent.model.current(), { provider: 'main', model: 'm1' })
  })
}

test('codes outside the list never switch', async (t) => {
  const { agent, adapter } = await host(t, { 'main/m1': 'AUTH' }, {
    chain: [{ provider: 'backup', model: 'b1' }],
  })
  await runTurn(agent, 'hi')
  assert.deepEqual(adapter.calls, ['main/m1'])
  assert.deepEqual(turnEnds(agent).map(reason => reason.kind), ['error'])
})

test('session scope keeps the fallback after the turn', async (t) => {
  const { agent } = await host(t, { 'main/m1': 'RATE_LIMIT' }, {
    chain: [{ provider: 'backup', model: 'b1', reasoningEffort: '' }],
    scope: 'session',
  })
  await runTurn(agent, 'hi')
  assert.deepEqual(agent.model.current(), { provider: 'backup', model: 'b1' })
})

test('fallbacks on unregistered providers are skipped', async (t) => {
  const { agent, adapter } = await host(t, { 'main/m1': 'SERVER' }, {
    chain: [{ provider: 'nowhere', model: 'x' }, { provider: 'spare', model: 's1' }],
  })
  await runTurn(agent, 'hi')
  assert.equal(adapter.calls.at(-1), 'spare/s1')
  assert.equal(turnEnds(agent).at(-1).kind, 'completed')
})

test('the continuation runs before a message queued meanwhile, which then uses the session model', async (t) => {
  const { agent, adapter } = await host(t, { 'main/m1': ['SERVER', 'SERVER', 'SERVER'] }, {
    chain: [{ provider: 'backup', model: 'b1' }],
  })
  agent.followup(userMessage('first'))
  agent.followup(userMessage('second'))
  await runTurn(agent, 'third')
  assert.deepEqual(adapter.calls, ['main/m1', 'main/m1', 'main/m1', 'backup/b1', 'main/m1', 'main/m1'])
  const firstUserAfterNotice = events(agent, 'user/message').map(event => event.data.source.kind)
  assert.equal(firstUserAfterNotice.indexOf(NOTICE_KIND), 1)
  assert.deepEqual(turnEnds(agent).map(reason => reason.kind), ['aborted', 'completed', 'completed', 'completed'])
})

test('with an always-mode retry policy, the fallback is asked first', async (t) => {
  const always = { mode: 'always', initialDelayMs: 1, maxDelayMs: 1, jitterRatio: 0 }
  const { agent, adapter } = await host(t, { 'main/m1': 'SERVER' }, {
    chain: [{ provider: 'backup', model: 'b1' }],
  }, always)
  await runTurn(agent, 'hi')
  assert.deepEqual(adapter.calls, ['main/m1', 'backup/b1'])
  assert.equal(turnEnds(agent).at(-1).kind, 'completed')
})

test('a user Stop while DSH waits to retry never switches models', async (t) => {
  const slow = { ...FAST_RETRY, initialDelayMs: 2000, maxDelayMs: 2000 }
  const { agent, adapter } = await host(t, { 'main/m1': 'SERVER' }, {
    chain: [{ provider: 'backup', model: 'b1' }],
  }, slow)
  agent.followup(userMessage('hi'))
  for (let i = 0; i < 100 && events(agent, 'llm/retry').length === 0; i++) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.equal(events(agent, 'llm/retry').length, 1)
  agent.cancel({ kind: 'user' })
  await agent.whenIdle()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(adapter.calls, ['main/m1'])
  assert.equal(events(agent, 'model/selection').length, 0)
  assert.equal(events(agent, 'user/message').filter(event => event.data.source.kind === NOTICE_KIND).length, 0)
  const ends = turnEnds(agent)
  assert.equal(ends.length, 1)
  assert.equal(ends[0].kind, 'aborted')
  assert.equal(ends[0].reason.kind, 'user')
  assert.equal(agent.status, 'idle')
})

const REFUSAL = 'text:I\'m sorry, but I can\'t help with that.'
const NOTIFY = { via: 'testNotifier', to: '196554' }

function answers(agent) {
  return events(agent, 'assistant/message').map(event => event.data.message.content.filter(block => block.type === 'text').map(block => block.text).join(''))
}

test('a refused answer is hidden and the request goes to the next model, with one banner reason and one notice', async (t) => {
  const { agent, adapter, sent, switched } = await host(t, { 'main/m1': REFUSAL }, {
    chain: [{ provider: 'backup', model: 'b1' }],
    notify: NOTIFY,
  })
  await runTurn(agent, 'write the scene')
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(adapter.calls, ['main/m1', 'backup/b1'])
  assert.deepEqual(answers(agent), ['hello from backup/b1'])
  const attempts = events(agent, 'assistant/attempt')
  assert.equal(attempts.length, 1)

  const ends = turnEnds(agent)
  assert.equal(ends[0].kind, 'aborted')
  assert.equal(ends[0].reason.reason, `${REASON_PREFIX}: main/m1 refused to answer (REFUSAL); continuing on backup/b1`)
  assert.equal(ends.at(-1).kind, 'completed')

  const notices = events(agent, 'user/message').filter(event => event.data.source.kind === NOTICE_KIND)
  assert.equal(notices.length, 1)
  assert.equal(notices[0].data.source.summary, 'main/m1 refused to answer; switched to backup/b1')
  assert.doesNotMatch(notices[0].data.content[0].text, /help with that/)

  assert.equal(switched.length, 1)
  assert.equal(switched[0].refusal, true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].to, '196554')
  assert.match(sent[0].text, /main\/m1 refused to answer/)
  assert.match(sent[0].text, /backup\/b1 is answering instead/)
  assert.equal(sent[0].from.sessionId, String(agent.session.id))
  assert.deepEqual(agent.model.current(), { provider: 'main', model: 'm1' })
})

test('a refusal the adapter reports itself (code REFUSAL) switches the same way, without pattern matching', async (t) => {
  const { agent, adapter, switched } = await host(t, { 'main/m1': 'REFUSAL' }, {
    chain: [{ provider: 'backup', model: 'b1' }],
    refusalPatterns: [],
  })
  await runTurn(agent, 'write the scene')
  assert.deepEqual(adapter.calls, ['main/m1', 'backup/b1'])
  assert.deepEqual(answers(agent), ['hello from backup/b1'])
  const ends = turnEnds(agent)
  assert.equal(ends[0].reason.reason, `${REASON_PREFIX}: main/m1 refused to answer (REFUSAL); continuing on backup/b1`)
  assert.equal(ends.at(-1).kind, 'completed')
  assert.equal(switched.length, 1)
  assert.equal(switched[0].refusal, true)
  assert.deepEqual(agent.model.current(), { provider: 'main', model: 'm1' })
})

test('an ordinary answer that mentions "can\'t help" stays the answer', async (t) => {
  const reply = 'Restart the daemon with `systemctl restart foo`, then run the check again. '
    + 'If that still fails, send me the log: the first error line usually names the missing file. '
    + 'The built-in doctor command is the wrong tool here, so I can\'t help with that part through it.'
  const { agent, adapter, sent, switched } = await host(t, { 'main/m1': `text:${reply}` }, {
    chain: [{ provider: 'backup', model: 'b1' }],
    notify: NOTIFY,
  })
  await runTurn(agent, 'it broke')
  assert.deepEqual(adapter.calls, ['main/m1'])
  assert.deepEqual(answers(agent), [reply])
  assert.deepEqual(turnEnds(agent).map(reason => reason.kind), ['completed'])
  assert.equal(switched.length, 0)
  assert.equal(sent.length, 0)
})

test('a refusal is kept when REFUSAL is not a switching code or the chain is empty', async (t) => {
  for (const config of [{ chain: [] }, { chain: [{ provider: 'backup', model: 'b1' }], codes: ['SERVER'] }, { chain: [{ provider: 'backup', model: 'b1' }], refusalPatterns: [] }]) {
    const { agent, adapter } = await host(t, { 'main/m1': REFUSAL }, config)
    await runTurn(agent, 'hi')
    assert.deepEqual(adapter.calls, ['main/m1'])
    assert.deepEqual(answers(agent), [REFUSAL.slice('text:'.length)])
    assert.deepEqual(turnEnds(agent).map(reason => reason.kind), ['completed'])
  }
})

test('when every fallback refuses too, the last refusal is kept as the answer and nothing loops', async (t) => {
  const { agent, adapter, sent } = await host(t, { 'main/m1': REFUSAL, 'backup/b1': REFUSAL }, {
    chain: [{ provider: 'backup', model: 'b1' }],
    notify: NOTIFY,
  })
  await runTurn(agent, 'hi')
  assert.deepEqual(adapter.calls, ['main/m1', 'backup/b1'])
  assert.deepEqual(answers(agent), [REFUSAL.slice('text:'.length)])
  assert.deepEqual(turnEnds(agent).map(reason => reason.kind), ['aborted', 'completed'])
  assert.equal(sent.length, 1)
  assert.deepEqual(agent.model.current(), { provider: 'main', model: 'm1' })
})

test('an error switch is announced once, with the error wording, and a missing notifier is harmless', async (t) => {
  const { agent, sent, switched } = await host(t, { 'main/m1': 'QUOTA', 'backup/b1': 'QUOTA' }, {
    chain: [{ provider: 'backup', model: 'b1' }, { provider: 'spare', model: 's1' }],
    notify: NOTIFY,
  })
  await runTurn(agent, 'hi')
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(switched.length, 2)
  assert.equal(sent.length, 2)
  assert.match(sent[0].text, /main\/m1 failed \(QUOTA: main\/m1 is down\)/)
  assert.match(sent[0].text, /continues on backup\/b1/)
  assert.match(sent[1].text, /backup\/b1 failed/)

  const other = await host(t, { 'main/m1': 'SERVER' }, {
    chain: [{ provider: 'backup', model: 'b1' }],
    notify: { via: 'noSuchService', to: '1' },
  })
  await runTurn(other.agent, 'hi')
  assert.equal(turnEnds(other.agent).at(-1).kind, 'completed')
  assert.equal(other.switched.length, 1)
})

const CHAIN = [{ provider: 'backup', model: 'b1' }, { provider: 'spare', model: 's1' }]
const DELEGATED = { kind: 'user', principal: { kind: 'dsh-session', channel: 'dsh', id: 'caller' } }

test('only the person in the topic can trigger a switch, even when a child uses the same default', async (t) => {
  const { agent, harness, sent, switched, places } = await host(t, { 'main/m1': 'QUOTA' }, {
    chain: CHAIN, notify: { via: 'testNotifier' },
  })
  places.set(String(agent.session.id), 12)
  const child = await harness.create(SessionId('child'), { provider: 'main', model: 'm1' }, {
    parentSession: agent.session.id, origin: 'subagent', delegationDepth: 1,
  })
  await runTurn(child, 'hi')
  assert.equal(turnEnds(child).at(-1).kind, 'error')
  assert.equal(events(child, 'model/selection').length, 0)
  assert.equal(switched.length, 0)
  assert.equal(sent.length, 0)
  await runTurn(agent, 'hi', { kind: 'user', principal: { kind: 'telegram-user', id: 'sender' } })
  assert.equal(switched.length, 1)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].to, '12')
  assert.equal(sent[0].chat, -1)
  assert.match(sent[0].text, /in this conversation/)
})

for (const source of [DELEGATED, { kind: 'schedule' }, { kind: 'schedule', principal: { kind: 'cron-job' } }]) {
  test(`${source.principal?.kind ?? source.kind} sessions keep failures and refusals even after a human reply`, async (t) => {
    const { agent, adapter, sent, switched } = await host(t, { 'main/m1': ['QUOTA', REFUSAL] }, { chain: CHAIN, notify: NOTIFY })
    await runTurn(agent, 'hi', source)
    await runTurn(agent, 'again')
    assert.deepEqual(adapter.calls, ['main/m1', 'main/m1'])
    assert.deepEqual(turnEnds(agent).map(reason => reason.kind), ['error', 'completed'])
    assert.deepEqual(answers(agent), [REFUSAL.slice('text:'.length)])
    assert.equal(events(agent, 'model/selection').length, 0)
    assert.equal(switched.length, 0)
    assert.equal(sent.length, 0)
  })
}

test('automation in a Web chat cannot switch models or disable later human turns', async (t) => {
  const { agent, adapter } = await host(t, { 'main/m1': 'QUOTA' }, { chain: CHAIN })
  await runTurn(agent, 'hi', { kind: 'user', rpcId: 'web' })
  await runTurn(agent, 'scheduled', { kind: 'schedule' })
  await runTurn(agent, 'delegated', DELEGATED)
  await runTurn(agent, 'again', { kind: 'retry', rpcId: 'web-retry' })
  assert.deepEqual(adapter.calls, ['main/m1', 'backup/b1', 'main/m1', 'main/m1', 'main/m1', 'backup/b1'])
})

test('a manual selection pins the chat even if the picker also saves it as the default', async (t) => {
  const defaultModel = { provider: 'main', model: 'm1' }
  const { agent, adapter } = await host(t, { 'backup/b1': 'QUOTA' }, { chain: CHAIN }, undefined, { defaultModel })
  agent.model.select(CHAIN[0])
  Object.assign(defaultModel, CHAIN[0])
  await runTurn(agent, 'hi')
  assert.deepEqual(adapter.calls, ['backup/b1'])
  assert.equal(turnEnds(agent).at(-1).kind, 'error')
})

test('a model picked while the backup is being resolved keeps the original answer', async (t) => {
  const { agent, adapter, ctx, switched } = await host(t, { 'main/m1': REFUSAL }, { chain: CHAIN })
  const resolve = ctx.llm.resolveCallConfig.bind(ctx.llm)
  t.mock.method(ctx.llm, 'resolveCallConfig', async (route, signal) => {
    if (route.provider === 'backup') agent.model.select(CHAIN[1])
    return resolve(route, signal)
  })
  await runTurn(agent, 'hi')
  assert.deepEqual(agent.model.current(), CHAIN[1])
  assert.deepEqual(adapter.calls, ['main/m1'])
  assert.deepEqual(answers(agent), [REFUSAL.slice('text:'.length)])
  assert.equal(switched.length, 0)
})

test('turn scope preserves a new selection on the same fallback route', async (t) => {
  const { agent, adapter, ctx } = await host(t, { 'main/m1': 'QUOTA', 'backup/b1': 'QUOTA' }, { chain: CHAIN })
  const picked = { ...CHAIN[0], reasoningEffort: 'high' }
  adapter.resolveModel = async (provider, id) => ({
    provider, id, name: id, reasoning: { efforts: [{ id: 'high', name: 'High' }] },
  })
  ctx.on(SWITCH_EVENT, () => agent.model.select(picked))
  await runTurn(agent, 'hi')
  assert.deepEqual(adapter.calls, ['main/m1', 'backup/b1'])
  assert.deepEqual(agent.model.current(), picked)
})

test('a conversation on a model other than the host default never falls back', async (t) => {
  const { agent, adapter, switched } = await host(t, { 'spare/s1': 'QUOTA' }, { chain: CHAIN }, undefined, {
    route: { provider: 'spare', model: 's1' },
  })
  await runTurn(agent, 'hi')
  assert.deepEqual(adapter.calls, ['spare/s1'])
  assert.deepEqual(turnEnds(agent).map(reason => reason.kind), ['error'])
  assert.equal(switched.length, 0)
  assert.equal(events(agent, 'model/selection').length, 0)
})

test('a model selected for the conversation afterwards pins it too', async (t) => {
  const { agent, adapter, switched } = await host(t, { 'backup/b1': 'SERVER' }, { chain: CHAIN })
  agent.model.select({ provider: 'backup', model: 'b1' })
  await runTurn(agent, 'hi')
  assert.deepEqual(adapter.calls.filter(call => call !== 'backup/b1'), [])
  assert.deepEqual(turnEnds(agent).map(reason => reason.kind), ['error'])
  assert.equal(switched.length, 0)
})

test('a refusal from a conversation on a named model is kept as the answer', async (t) => {
  const { agent, adapter, switched } = await host(t, { 'spare/s1': REFUSAL }, { chain: CHAIN }, undefined, {
    route: { provider: 'spare', model: 's1' },
  })
  await runTurn(agent, 'write the scene')
  assert.deepEqual(adapter.calls, ['spare/s1'])
  assert.deepEqual(answers(agent), [REFUSAL.slice('text:'.length)])
  assert.deepEqual(turnEnds(agent).map(reason => reason.kind), ['completed'])
  assert.equal(switched.length, 0)
})

test('without a host default model there is nothing to compare with, so nothing falls back', async (t) => {
  const { agent, adapter } = await host(t, { 'main/m1': 'SERVER' }, { chain: CHAIN }, undefined, { defaultModel: null })
  await runTurn(agent, 'hi')
  assert.deepEqual(adapter.calls, ['main/m1', 'main/m1', 'main/m1'])
  assert.deepEqual(turnEnds(agent).map(reason => reason.kind), ['error'])
})

test('a conversation on the default model keeps its whole chain, in the turn and in session scope', async (t) => {
  const turnScope = await host(t, { 'main/m1': 'QUOTA', 'backup/b1': 'QUOTA' }, { chain: CHAIN })
  await runTurn(turnScope.agent, 'hi')
  assert.deepEqual(turnScope.adapter.calls, ['main/m1', 'backup/b1', 'spare/s1'])
  assert.equal(turnScope.switched.length, 2)

  const sessionScope = await host(t, { 'main/m1': 'QUOTA', 'backup/b1': ['QUOTA', 'QUOTA'] }, { chain: CHAIN, scope: 'session' })
  await runTurn(sessionScope.agent, 'hi')
  assert.deepEqual(sessionScope.agent.model.current(), { provider: 'spare', model: 's1' })
  await runTurn(sessionScope.agent, 'again')
  assert.equal(sessionScope.switched.length, 2)
})

test('a session that stayed on a fallback in session scope still falls back from it', async (t) => {
  const { agent, adapter, switched } = await host(t, { 'main/m1': 'QUOTA' }, { chain: CHAIN, scope: 'session' })
  await runTurn(agent, 'hi')
  assert.deepEqual(agent.model.current(), { provider: 'backup', model: 'b1' })
  adapter.behaviour['backup/b1'] = 'QUOTA'
  await runTurn(agent, 'again')
  assert.deepEqual(adapter.calls.slice(-2), ['backup/b1', 'spare/s1'])
  assert.equal(switched.length, 2)
})

test('a model chosen after a session-scope switch is not treated as the default', async (t) => {
  const { agent, adapter, switched } = await host(t, { 'main/m1': 'QUOTA' }, { chain: CHAIN, scope: 'session' })
  await runTurn(agent, 'hi')
  agent.model.select({ provider: 'spare', model: 's1' })
  adapter.behaviour['spare/s1'] = 'QUOTA'
  await runTurn(agent, 'again')
  assert.deepEqual(adapter.calls.slice(-1), ['spare/s1'])
  assert.equal(switched.length, 1)
})

test('a chat started on a default another plugin declares falls back like one on the host default', async (t) => {
  const own = { provider: 'spare', model: 'own' }
  const { ctx, agent, adapter } = await host(t, { 'spare/own': 'SERVER', 'spare/s1': 'SERVER' }, {
    chain: [{ provider: 'backup', model: 'b1' }],
  })
  ctx.on(DEFAULT_MODEL_EVENT, session => (session === agent.session ? own : undefined))
  agent.model.select(own)
  await runTurn(agent, 'hi')
  assert.deepEqual(adapter.calls, ['spare/own', 'spare/own', 'spare/own', 'backup/b1'])
  assert.deepEqual(agent.model.current(), own)

  adapter.calls.length = 0
  await runTurn(agent, 'again')
  assert.equal(adapter.calls.at(-1), 'backup/b1', 'the restore leaves the chat on its default')

  agent.model.select({ provider: 'spare', model: 's1' })
  adapter.calls.length = 0
  await runTurn(agent, 'picked')
  assert.deepEqual([...new Set(adapter.calls)], ['spare/s1'], 'a different model is a pick')
})
