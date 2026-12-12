# Queue

Known gaps and leftovers, newest first.

## Which conversations fall back

- DSH can skip a selection event if someone chooses the current model, or write one on a configured resume. Without an explicit origin for a selection, a silent choice of the default can still fall back and a recorded resume pins the chat. Revisit when DSH exposes intent.
- Earlier versions did not mark automatic restores. If an old chat has a recorded selection, it stays pinned after an upgrade.

## Refusal detection

- The open object of "help with" and "provide" also matches a flat statement of a limit that is the whole reply ("I can't provide real-time stock prices."). Another model usually says the same, so it only costs a retry.
- A refusal after a lead-in other than an apology, "No," or "Thanks, but" ("Sure, but I can't ...") is missed, and so is a bare "I won't write malware." without the ", even for ..." intensifier.
- Chinese refusals the patterns still miss. A scan of real replies found four in one session (three Gemini, one DeepSeek); two match now, an apology plus 不能 and 编写, and 确实做不了. The 确实接不了 one is missed because of the code rule below, and the DeepSeek one ("但我不会派…去写那个脚本，这是我自己的判断") because "我不会" + verb is as often a promise as a refusal. Also missed: a refusal without an apology ("我不能针对…编写…脚本。"), 做不了 and 接不了 without 确实 or 真的, and idioms like "跨不过这条线". Matching these would turn plain limits ("这一步我做不了：…") into refusals.
- A code span anywhere after a refusal makes the reply count as help. A real refusal ("那个具体的请求我确实接不了。" followed by an offer of other work that named a session id in backticks) was missed for that reason.
- Refusals in languages other than English, Chinese and French need the user's own `refusalPatterns`.
- The patterns were run over 6,368 real short replies from one home, almost all Claude's, so they say little about how other models word a refusal.
