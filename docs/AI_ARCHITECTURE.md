# AI architecture

The model is never a source of figures. The calculation engine makes **facts**; the model chooses and explains; the code checks.

```
records -> engine (lib/finance) -> facts F1..Fn with evidence -> model -> checkNarrative -> screen + stored run
                                                             \-> no model: fixed text template, labelled as such
```

| Part | File |
|---|---|
| Agents: CFO, liquidity, collections, risk, forecast, analyst, scenario | `lib/agents/agents.ts` |
| Facts, each marked "record", "calculated" or "estimate" | `lib/agents/facts.ts` |
| Prompt, answer schema, check | `lib/agents/narrate.ts` |
| Permission, limit, saved answers, usage record | `lib/agents/llm-run.ts` |
| Provider choice | `lib/ai/provider.ts` |
| Ollama, Anthropic | `lib/ai/ollama.ts`, `lib/ai/anthropic.ts` |

**Check.** A sentence is kept only if it cites existing facts and every number in it occurs in them. Others are removed and the
screen says how many. If nothing usable is left, the template is shown with the reason. The check does not prove that a
sentence draws the right conclusion, so the screen asks the reader to check before deciding.

**Choice of provider.** `AI_PROVIDER` is `ollama` or `anthropic`. If it is empty, Ollama is used when `OLLAMA_MODEL` is set, otherwise
Anthropic when its key is set. The app never changes provider by itself: when Ollama is down, figures are not sent outside instead.

**Ollama.** Native `/api/chat` address, JSON schema output, reasoning first (models that cannot are asked again without), lists limited to 6 or 10 entries, temperature 0, time limit 110 seconds. The context size is set from the
length of the prompt, because Ollama cuts a longer prompt without an error. The OpenAI-compatible address cannot set it.

**Failures shown to the user:** switched off, monthly limit, too many requests, too slow, unreachable, model not installed, incomplete
answer, answer failed the check. None of them produces an invented answer.

**Limits.** Off for each organization until an owner or admin allows it; the text there says where the data goes. Plan limit a month and a limit
per minute, both in the database. Tokens, time, status and estimated cost are stored in `ai_usage`.

**What agents cannot do.** They have no function that pays, sends, changes or deletes anything. Text from records and questions is sent without `<` and `>`
and inside marked sections, so a customer name cannot easily pose as an instruction.

## Measured with a real model, 2026-12-20

`qwen3:8b` on a laptop, fictional demo company, ten cases: the seven agents in Turkish, two questions, one agent in English.

| Setting | Usable answers | Time |
|---|---|---|
| As first written | 6 of 10: three answers repeated list entries without end | 7 to 110 s |
| Lists limited | 9 of 10 | 9 to 24 s |
| Also reasoning first, and a fact with the overdue total of each customer (**in use**) | 10 of 10 | 13 to 45 s |

- The check removed false figures, for example the overdue total of two customers given to one of them.
- Asked for the average salary, which is not in the data, the model said so.
- **The check compares figures, not meaning.** With reasoning there were fewer mistakes, but some remained: 34% of *collections* was called a share of
  *receivables*, and two different weekly balances were called "the same level". Every answer needs a person who looks at the figures.
- Each case ran once. This is not a statement about accuracy in general.

Repeat it: `OLLAMA_TEST_MODEL=qwen3:8b npx vitest run src/lib/agents/local-model.test.ts`. Without the variable the test is skipped.

**Status.** The model was tested through the same code the app uses. The screens were tested in a browser with a stand-in.
Anthropic has not been tested.

The statistics on the Models page are separate: `ml/` (Python) with built-in baselines as fallback. They show "insufficient data" below 8 weeks
of history and claim accuracy only as measured on held-back weeks of the organization's own data.
