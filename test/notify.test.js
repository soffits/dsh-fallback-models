import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sendNotice, switchText } from '../src/notify.js'

const quiet = { warn() {}, info() {} }

function fakeCtx(services) {
  return { get: name => services[name] }
}

const topic = (sessionId, threadId, chatId = -100) => ({ chatId, threadId, name: null, sessionId })

const info = sessionId => ({
  sessionId,
  from: { provider: 'a', model: 'a1' },
  to: { provider: 'b', model: 'b1' },
  failure: { code: 'SERVER', message: 'down' },
  refusal: false,
})

test('the message says where the switch happened', () => {
  const base = info('s1')
  assert.match(switchText(base), /failed \(SERVER: down\) in session s1\. The work continues on b\/b1/)
  assert.match(switchText(base, 'own'), / in this conversation\./)
  assert.match(switchText({ ...base, refusal: true }, 'own'), /refused to answer.*in this conversation.*b\/b1 is answering instead/)
})

function recordingService(topics) {
  const sent = []
  const service = { sent, send: async (request) => { sent.push(request) } }
  if (topics) service.topics = () => topics
  return service
}

test('a notice stays in the topic bound to the chat', async () => {
  const service = recordingService([topic('other', 1), topic('root', 2, -42)])
  await sendNotice(fakeCtx({ topicsService: service }), quiet, info('root'), { via: 'topicsService' })
  assert.equal(service.sent.length, 1)
  assert.equal(service.sent[0].to, '2')
  assert.equal(service.sent[0].chat, -42)
  assert.match(service.sent[0].text, /in this conversation/)
  assert.deepEqual(service.sent[0].from, { label: 'dsh-fallback-models', sessionId: 'root' })
})

test('without notify.to, a session with no place, or a service without topics, sends nothing', async () => {
  const listed = recordingService([topic('other', 1)])
  const bare = recordingService(undefined)
  const ctx = fakeCtx({ listed, bare })
  await sendNotice(ctx, quiet, info('web'), { via: 'listed', to: '' })
  await sendNotice(ctx, quiet, info('web'), { via: 'bare' })
  assert.equal(listed.sent.length, 0)
  assert.equal(bare.sent.length, 0)
})

test('a fixed notify.to gets every message, whatever the session', async () => {
  const service = recordingService([topic('root', 5)])
  const ctx = fakeCtx({ fixed: service })
  await sendNotice(ctx, quiet, info('root'), { via: 'fixed', to: ' 777 ' })
  assert.deepEqual(service.sent.map(request => request.to), ['777'])
  assert.equal(service.sent[0].chat, undefined)
  assert.match(service.sent[0].text, /in session root/)
})

test('a failing service or topics call is logged and never throws', async () => {
  const warnings = []
  const logger = { info() {}, warn: (...args) => warnings.push(args) }
  const ctx = fakeCtx({
    throwsSend: { send: async () => { throw new Error('offline') } },
    throwsTopics: { send: async () => {}, topics: () => { throw new Error('not ready') } },
  })
  await sendNotice(ctx, logger, info('root'), { via: 'throwsSend', to: '1' })
  await sendNotice(ctx, logger, info('root'), { via: 'throwsTopics' })
  await sendNotice(ctx, logger, info('root'), { via: 'missing' })
  assert.equal(warnings.length, 3)
})
