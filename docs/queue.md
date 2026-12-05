# Queue

Known gaps and leftovers, newest first.

## Refusal detection

- The filter-notice patterns are unanchored and fire on plain mentions: "The response was blocked by the CDN's WAF, not the app" and "A model that is blocked by a safety filter usually answers in one sentence". Requiring the notice to open its sentence would fix both.
- The open object of "help with" and "provide" also matches a flat statement of a limit that is the whole reply ("I can't provide real-time stock prices."). Another model usually says the same, so it only costs a retry.
- A refusal after a lead-in other than an apology ("No, I can't help with that", "Thanks, but I can't ...") is missed, and so is a bare "I won't write malware." without the ", even for ..." intensifier.
- Refusals in languages other than English, Chinese and French need the user's own `refusalPatterns`.
- No real model output has been run through the patterns; the test replies are written by hand.
