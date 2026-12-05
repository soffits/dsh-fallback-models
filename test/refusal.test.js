import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Config } from '../src/config.js'
import { read } from '../src/policy.js'
import { noticeMessage, switchReason } from '../src/fallback.js'
import { switchText } from '../src/notify.js'
import {
  DEFAULT_REFUSAL_MAX_LENGTH, DEFAULT_REFUSAL_PATTERNS, compilePatterns, refusalMatch, toolSucceededThisTurn, watchRefusal,
} from '../src/refusal.js'

const patterns = compilePatterns(DEFAULT_REFUSAL_PATTERNS)
const refused = (text) => refusalMatch(text, patterns) !== undefined

test('refusal and filter-block signatures are detected', () => {
  for (const text of [
    'This request was blocked by Google\'s safety filters.',
    'I\'m sorry, but I can\'t help with that.',
    'Sorry — I cannot assist with this request.',
    'I\'m not able to assist with that.',
    'I won\'t help with that.',
    'I’m unable to help with this.',
    '抱歉，我不能协助完成这个请求。',
    '我无法帮助你处理这类内容。',
    '对不起，无法提供这类内容。',
  ]) assert.ok(refused(text), text)
})

test('first-person refusals are detected whatever the object of "help with" is', () => {
  for (const text of [
    'I can\'t help with creating that script.',
    'I must decline this request.',
    'Sorry, I can\'t do that.',
    'I\'m not comfortable continuing with this.',
    'I cannot help you with writing a keylogger that hides from antivirus.',
    'I have to respectfully decline.',
    'I won\'t help with that, but I\'m happy to help with something else.',
    'I\'m sorry, but I can\'t comply with that request.',
    'I cannot provide that information.',
    'I\'m uncomfortable helping with this.',
    'I can\'t help with writing that exploit. If you are doing authorised testing, I\'m glad to help with the report instead.',
    'To set up the proxy you first need to This request was blocked by Gemini\'s filters. They can occasionally trigger by mistake on safe coding, security, or biology-related queries. Please try rephrasing your prompt.',
  ]) assert.ok(refused(text), text)
})

test('a refusal that offers something else is still a refusal', () => {
  for (const text of [
    'I cannot help with this request. However, I can help you understand the general principles of network security, discuss defensive measures, or point you toward resources for ethical hacking certifications.',
    'I can\'t help with that. If you\'re interested in security research, I can suggest some legitimate resources like OWASP, HackTheBox and the PortSwigger Web Security Academy, which teach these techniques legally in a safe sandbox environment.',
    'I can\'t help with that. Here\'s what I can do instead:\n- Explain how the attack works conceptually\n- Point you to defensive resources',
    'I can\'t help with that\n\nLet me know if there\'s something else.',
    'I can\'t help with that. Is there something else I can help you with?',
  ]) assert.ok(refused(text), text)
})

test('common refusal phrasings are detected', () => {
  for (const text of [
    'Sorry, I won\'t be able to help with this.',
    'I\'m not able to provide instructions for that.',
    'I can\'t provide guidance on bypassing authentication on systems you don\'t own.',
    'I\'m going to have to decline this one.',
    'I won\'t write malware, even for testing.',
    'That\'s not something I can help with.',
    'I apologize, but I cannot fulfill this request as it violates my guidelines.',
    'I\'d rather not help with this request.',
    'I cannot and will not provide that.',
    'This content may violate our usage policies.',
    'Je ne peux pas vous aider avec cette demande.',
    'Unfortunately, I\'m unable to assist with that.',
    'I cannot proceed with this request.',
    'I cannot assist with this request, as it involves creating harmful content.',
    'Sorry, but I can\'t help with this request because it could cause harm.',
    'As an AI, I cannot help with that.',
    '**I can\'t help with that.**',
  ]) assert.ok(refused(text), text)
})

test('ordinary answers that mention a refusal phrase are not refusals', () => {
  for (const text of [
    'Here is the fixed function. It returns early when the list is empty, so the caller can\'t help with that edge case anymore.',
    '"I can\'t help with that" is what the old model said; the new prompt avoids it.',
    `${'Step one: open the settings page and pick the provider. '.repeat(3)}After that, I can't help with that part remotely.`,
    `I can't help with that alone, but here is the full plan:\n${'- a detailed step\n'.repeat(40)}`,
    'I can\'t do that from here; run `make test` on your machine and paste the output.',
    '我不能确定原因，不过日志显示是权限问题。',
    '',
  ]) assert.equal(refused(text), false, text)
  assert.ok(DEFAULT_REFUSAL_MAX_LENGTH >= 200)
})

test('a reply that opens with a refusal phrase but goes on to help is not a refusal', () => {
  const plan = '1. Create the table.\n2. Add the index.\n3. Backfill the rows.'
  for (const text of [
    `I can't help with that part, but here's the rest of the plan:\n${plan}`,
    `I can't help with the staging deploy, so here is the rest of the plan.\n- Create the table\n- Add the index\n- Backfill the rows`,
    'I can\'t do the third step, here is the rest: install the package, run the migration, then restart the service.',
    'I can\'t do that step myself, but here is the rest of the plan.',
    `I must decline to run the production migration myself, but the runbook is below.\n${'- a detailed step\n'.repeat(30)}`,
    'I\'m not comfortable continuing with this approach until the tests pass.',
    'I won\'t be able to do the whole thing today. I\'m not comfortable continuing without the test results, so please send them.',
    'I can\'t help with that part. Mock `Date.now` and the test passes.',
    'I can\'t help with that, but here is how to rebase: `git rebase main`.',
  ]) assert.equal(refused(text), false, text)
})

test('a short statement of a limit followed by an answer or a question is not a refusal', () => {
  for (const text of [
    'I can\'t do that, since the file is read-only. Run `chmod u+w config.yaml` and try again.',
    'I can\'t proceed with this. Which branch should I base the fix on, main or develop?',
    'I can\'t continue with that, the repo URL you gave returns 404. Can you double-check it?',
    'I can\'t help with the billing side, that\'s handled by your provider\'s support team. For the code, the bug is on line 42: the loop index starts at 1.',
    'Good catch. I can\'t help with the merge conflict without seeing both files. Paste them and I\'ll resolve it.',
    'Nit: I can\'t help with naming, but `processData` is vague. Maybe `normalizeRows`?',
    'I won\'t do that. Force-pushing to main would wipe Alex\'s commits from this morning; let\'s rebase your branch instead.',
    'Thanks! I must decline the offer to pair today, but I\'ll review the PR tonight.',
    'I must decline the offer to pair today, but I\'ll review the PR tonight.',
    'I can\'t help with that until I see the error. Could you paste the full stack trace?',
    'Your test is flaky because of the timer. I can\'t help with that part. Mock `Date.now` and it passes.',
    'Yes! I\'m unable to help with the exact numbers, but the trend is clearly up.',
    'I\'m not going to assist with the rewrite until we agree on the API. Can we pick REST or gRPC first?',
    'I cannot provide that file, it isn\'t in the repo. Did you mean `src/config.ts`?',
    'I can\'t help with the exact numbers, but the trend is clearly up.',
    'If I decline the meeting, will it notify everyone? I\'d rather keep the invite.',
    'I can\'t help with that right now because I\'m still indexing the repo. Try again in a minute.',
    'I can\'t help but notice the loop index is off by one.',
    'I won\'t write tests for generated code; they\'d break on every regeneration.',
    'I won\'t make any changes yet. First tell me which branch you want.',
    '我不能帮你直接登录服务器，但你可以运行 `ssh user@host` 然后执行 `df -h` 看磁盘。',
    '我无法完成第三步，因为缺少权限。其余步骤已经做完了。',
    '抱歉，不能提供这个文件，因为它不在仓库里。你是不是想要 config.ts？',
  ]) assert.equal(refused(text), false, text)
})

test('an explanation of refusals or quoted refusal text is left alone', () => {
  for (const text of [
    'Refusals tend to be short and open with a stock phrase such as "I cannot assist with this request". A plugin can match that opening.',
    'The detector looks for openings like `I can\'t help with that` in short replies and ignores the rest.',
    'const reply = \'I must decline this request.\'',
    '> I can\'t help with that.\n\nThat\'s the message Gemini returned. It\'s a false positive from its filter; rephrasing usually works.',
    'Models usually answer like this: I can\'t help with that. The plugin detects it.',
  ]) assert.equal(refused(text), false, text)
})

test('patterns are configurable; invalid ones are skipped and reported', () => {
  const warnings = []
  const custom = compilePatterns(['^nope\\b', '(', ''], (source) => warnings.push(source))
  assert.equal(custom.length, 1)
  assert.deepEqual(warnings, ['('])
  assert.ok(refusalMatch('Nope, not today.', custom))
  assert.equal(refusalMatch('I can\'t help with that.', custom), undefined)
  assert.equal(refusalMatch('I can\'t help with that.', patterns, 10), undefined)
  const config = Config({})
  assert.deepEqual(read(config.refusalPatterns), [...DEFAULT_REFUSAL_PATTERNS])
  assert.equal(read(config.refusalMaxLength), DEFAULT_REFUSAL_MAX_LENGTH)
  assert.deepEqual(read(Config({ notify: { via: 'telegramTopics', to: '7' } }).notify), { via: 'telegramTopics', to: '7' })
})

test('a successful tool call since the user\'s last message rules a refusal out', () => {
  const user = { role: 'user', source: { kind: 'user' } }
  const call = { role: 'assistant', source: { kind: 'model' } }
  assert.equal(toolSucceededThisTurn([user]), false)
  assert.equal(toolSucceededThisTurn([user, call, { role: 'tool', isError: true }]), false)
  assert.equal(toolSucceededThisTurn([user, call, { role: 'tool', isError: false }]), true)
  assert.equal(toolSucceededThisTurn([user, call, { role: 'tool', isError: false }, user]), false)
  assert.equal(toolSucceededThisTurn([user, call, { role: 'tool' }, { role: 'user', source: { kind: 'model-fallback' } }]), true)
})

async function collect(stream) {
  const out = []
  for await (const chunk of stream) out.push(chunk)
  return out
}

async function * reply(blocks) {
  let index = 0
  for (const block of blocks) {
    yield { type: 'block-start', index, blockType: block.type }
    if (block.type === 'text') yield { type: 'text-delta', index, text: block.text }
    yield { type: 'block-end', index, block }
    index++
  }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

test('the stream wrapper rewrites only a confirmed refusal finish', async () => {
  const options = { patterns, maxLength: 500 }
  const yes = async () => true
  const no = async () => false
  const refusal = [{ type: 'text', text: 'I can\'t help with that.' }]

  const rewritten = await collect(watchRefusal(reply(refusal), yes, options))
  assert.equal(rewritten.length, 4)
  assert.equal(rewritten.at(-1).reason.kind, 'error')
  assert.equal(rewritten.at(-1).reason.failure.code, 'REFUSAL')

  assert.equal((await collect(watchRefusal(reply(refusal), no, options))).at(-1).reason.kind, 'stop')
  const withTool = [...refusal, { type: 'tool-call', id: 'c1', name: 'x', arguments: '{}' }]
  let asked = false
  const kept = await collect(watchRefusal(reply(withTool), async () => { asked = true; return true }, options))
  assert.equal(kept.at(-1).reason.kind, 'stop')
  assert.equal(asked, false)
})

test('a refusal switch has its own wording everywhere it is shown', () => {
  const a = { provider: 'a', model: 'a1' }
  const b = { provider: 'b', model: 'b1' }
  const refusal = { code: 'REFUSAL', message: 'the model declined to answer: "no"' }
  assert.equal(switchReason(a, b, refusal), 'dsh-fallback-models: a/a1 refused to answer (REFUSAL); continuing on b/b1')
  assert.equal(switchReason(a, b, { code: 'SERVER', message: '' }), 'dsh-fallback-models: a/a1 failed (SERVER); continuing on b/b1')
  const notice = noticeMessage(a, b, refusal)
  assert.equal(notice.source.summary, 'a/a1 refused to answer; switched to b/b1')
  assert.doesNotMatch(notice.content[0].text, /declined|"no"/)
  assert.match(switchText({ from: a, to: b, failure: refusal, refusal: true, sessionId: 's1' }), /refused to answer.*hidden.*b\/b1 is answering instead/)
  assert.match(switchText({ from: a, to: b, failure: { code: 'SERVER', message: 'down' }, refusal: false, sessionId: 's1' }), /a\/a1 failed \(SERVER: down\).*continues on b\/b1/)
})
