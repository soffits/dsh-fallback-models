# Decisions

Implementation choices and their reasons. One line each, grouped by system; a newer choice replaces the line it supersedes.

## Notifications

- By default a switch notice goes to the topic bound to the chat. A fixed `notify.to` also works with services that have no `topics()` method.
- Match the session ID directly against the topic list. Only top-level chats can switch, and a fork may have a different audience from its parent.

## Which conversations fall back

- Use a DSH session projection with a Zod state schema. It can replay session history after a restart and supply the current decision synchronously on the failure path.
- Skip inherited events and exclude `origin: subagent` or a positive `delegationDepth`. An ordinary fork can have a `parentSession` too.
- The first prompt identifies the session. A `user` or `retry` message from the owner or a channel user starts a chat. An agent's `dsh-session` principal and a `schedule` source identify tasks even when the route matches the default. DSH has no per-task fallback setting.
- Check the current turn too. Automation in an existing chat stays on its model for that turn. Runtime context and notices can accompany a prompt without changing its sender.
- Compare provider and model with `agentDefaultModel.currentSelection()` and pin external `model/selection` events. The Web picker can change the host default at the same time it changes the chat. If the default is unavailable, leave the model alone.
- A chat can also run on a default another plugin gave it. The log cannot tell that selection from a pick, and a plugin cannot add its own session events without making the log unreadable to DSH, so the plugin that owns the default answers a synchronous `fallback-models/default-model` event (`ctx.bail`). A declared default that matches the route counts beside the host default.
- Remember each live fallback by its selection sequence and original model. Its continuation notice identifies that selection and, in turn scope, the expected restore route. Replay recognizes the matching selection immediately after the turn ends. A later selection pins the chat, and a restart during an active switch leaves the model in place.
- Use the same check for error recovery and refusal detection, including after resolving a candidate. A user can pick a model while the provider is loading.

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
