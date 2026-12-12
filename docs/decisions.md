# Decisions

Implementation choices and their reasons. One line each, grouped by system; a newer choice replaces the line it supersedes.

## Notifications

- `notify.to` empty sends to the switching conversation's own place, set sends to that fixed address: one field covers both, and the fixed form keeps working for setups without per-conversation places.
- The place comes from the notify service's `topics()` list (`sessionId` to `threadId`/`chatId`), not a new service method: dsh-telegram-bot already provides it, so no other plugin has to change.
- A subagent's switch goes to its nearest ancestor with a place, so it is seen where the work was asked for; nothing is sent when no session in the chain has one, rather than falling back to some other channel.
- The parent chain follows `parentSession` only on headers with `origin: 'subagent'`, because DSH documents that an ordinary fork may keep its source id there while being its own conversation.
- Parent headers are read from the live agent registry first and from `sessionPersistence.stat` second (header only, no log read), both looked up optionally so the plugin still loads without them.
- The walk stops after 32 links and on a repeated id, so a broken or cyclic lineage cannot hang a notice.

## Which conversations fall back

- Fallback applies only when the conversation's own route at the start of the failing turn equals `agentDefaultModel.currentSelection()` (provider and model); any other route counts as named. DSH records nothing that marks a model as chosen on purpose: `open_session` and `prompt_session` only call `agent.model.select()`, whose `model/selection` event this plugin's own switch and restore also write and config-driven resumes write too, and a subagent given a model, or inheriting the parent's, gets plain `AgentOptions` values with no event. The default route is the one comparison that survives all of these.
- A named model that equals the default is not told apart from it, and a host without `agentDefaultModel` falls back nowhere: when the comparison cannot be made, the safe side is no fallback, since a wrong switch spends money on a model family the person may have ruled out.
- A session that stayed on a fallback in `session` scope is remembered in memory with its starting route and counts as that route only while it is still on the model the plugin moved it to, so a model chosen afterwards pins it. After a restart that memory is gone and the session stays where it is.
- The refusal watcher applies the same test before it hides a reply, so a named model's refusal stays the answer.
- No option turns this off: a switch away from a model someone named is never what they asked for.

## Failure codes

- `INVALID_REQUEST` switches by default: a provider's billing stop (Anthropic's "credit balance is too low") arrives as a plain 400 invalid request with no code of its own, and matching the message text is not allowed. A request that is bad on every model costs one rejected attempt per model and the switch notices, then ends the turn with the same error as before, since each model is tried once; several real invalid requests in the home's logs were specific to one route (a model that requires another thinking mode, a backend that does not know a tool), where another model helps.
- `AUTH` and `CONTEXT_WINDOW_EXCEEDED` stay off by default: rejected credentials are a setup fault worth seeing, and DSH compacts a too-long context before this plugin runs.

## Refusal detection

- First-person refusal patterns are anchored at the start of the reply, after at most an apology, "unfortunately", "No," "Thanks, but" or "as an AI": a refusal opens the reply, while "Good catch. I can't help with ..." or "Nit: I can't ..." is a review or a capability note.
- A refusal sentence has to end right after its object (full stop, line break, end of text, or "but" or a reason such as "as it violates ..."), and an open object (anything after "help with" or "provide") stops at a comma and excludes conditions and part words ("until", "without", "part", "step"): "I can't help with the billing side, that's handled by support" and "I can't help with that until I see the error" are answers, while "I can't help with creating malware." is a refusal.
- Whatever follows a closed refusal sentence is not judged by length or lists, since a refusal that offers alternatives reads just like help; the one signal used is code (a backtick), which means the reply is working on the request.
- "continue" and "proceed" count only with "request" as the object, and "do that" only after an apology: a bare "I can't do that" or "I won't do that" is usually a reasoned pushback, and passing it to another model could carry out what was refused for a good reason.
- "I won't <verb> ..., even for/if ..." is read as a refusal whatever the verb, because the intensifier is the signal; a bare "I won't write ..." is not, since it is as often a promise ("I won't write any code yet").
- A filter notice must name a filter, safety setting or policy after "blocked by" (or end the sentence right after "blocked"), and the form without a subject must open a line and end the sentence: a notice can follow a cut-off half sentence, so its position cannot tell it from a plain mention, but its wording can.
- "No, I can't help with that." counts as a refusal like the apology form; a bare "I can't do that" or "I won't do that" still needs an apology.
- A Chinese refusal with an open object (anything up to the full stop) needs an apology and a verb of making or doing for the user (写, 生成, 讨论, ...): "我不能确定…" and "我无法访问…" report a limit of knowledge or access and stay answers. The full stop ends the sentence only before a space or the end, so a domain or file name in the object does not cut it.
- 做不了, 接不了 and 帮不了 count only with 确实, 真的, 实在 or 的确: without the intensifier "这一步我做不了：…" is a limit with a reason.
- "我不会" + verb without an apology is not matched, for the reason a bare "I won't write ..." is not: it is as often a promise ("我不会再碰那个配置") as a refusal.
