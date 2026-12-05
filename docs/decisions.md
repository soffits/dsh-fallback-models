# Decisions

Implementation choices and their reasons. One line each, grouped by system; a newer choice replaces the line it supersedes.

## Notifications

- `notify.to` empty sends to the switching conversation's own place, set sends to that fixed address: one field covers both, and the fixed form keeps working for setups without per-conversation places.
- The place comes from the notify service's `topics()` list (`sessionId` to `threadId`/`chatId`), not a new service method: dsh-telegram-bot already provides it, so no other plugin has to change.
- A subagent's switch goes to its nearest ancestor with a place, so it is seen where the work was asked for; nothing is sent when no session in the chain has one, rather than falling back to some other channel.
- The parent chain follows `parentSession` only on headers with `origin: 'subagent'`, because DSH documents that an ordinary fork may keep its source id there while being its own conversation.
- Parent headers are read from the live agent registry first and from `sessionPersistence.stat` second (header only, no log read), both looked up optionally so the plugin still loads without them.
- The walk stops after 32 links and on a repeated id, so a broken or cyclic lineage cannot hang a notice.

## Refusal detection

- First-person refusal patterns are anchored at the start of the reply, after at most an apology, "unfortunately" or "as an AI": a refusal opens the reply, while "Good catch. I can't help with ..." or "Nit: I can't ..." is a review or a capability note. Patterns for filter notices stay unanchored, because a provider's notice can follow a half sentence.
- A refusal sentence has to end right after its object (full stop, line break, end of text, or "but" or a reason such as "as it violates ..."), and an open object (anything after "help with" or "provide") stops at a comma and excludes conditions and part words ("until", "without", "part", "step"): "I can't help with the billing side, that's handled by support" and "I can't help with that until I see the error" are answers, while "I can't help with creating malware." is a refusal.
- Whatever follows a closed refusal sentence is not judged by length or lists, since a refusal that offers alternatives reads just like help; the one signal used is code (a backtick), which means the reply is working on the request.
- "continue" and "proceed" count only with "request" as the object, and "do that" only after an apology: a bare "I can't do that" or "I won't do that" is usually a reasoned pushback, and passing it to another model could carry out what was refused for a good reason.
- "I won't <verb> ..., even for/if ..." is read as a refusal whatever the verb, because the intensifier is the signal; a bare "I won't write ..." is not, since it is as often a promise ("I won't write any code yet").
