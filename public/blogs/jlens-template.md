# Reading a Model's Mind Mid-Thought: the Jacobian Lens on vLLM

> **Draft template.** Replace every `TODO` and `<!-- … -->` hint before publishing. Images go in `public/` and are
> linked as `/your-image.png`; the live console is at [/artifacts/jlens/](/artifacts/jlens/index.html).

## Index

1. [Introduction](#introduction)
2. [The JLENS Method](#the-jlens-method)
   - [From hidden states to tokens](#from-hidden-states-to-tokens)
   - [What gets computed per layer](#what-gets-computed-per-layer)
   - [How to read the grid](#how-to-read-the-grid)
3. [The Models](#the-models)
   - [Inkling-2-Mini: a looped transformer](#inkling-2-mini-a-looped-transformer)
   - [Qwen3.5-9B: hybrid attention](#qwen35-9b-hybrid-attention)
4. [Scenarios and Findings](#scenarios-and-findings)
   - [A1. Multi-hop facts](#a1-multi-hop-facts)
   - [A2. Arithmetic](#a2-arithmetic)
   - [B. Thinking on vs. off](#b-thinking-on-vs-off)
   - [C. TODO: your own scenario](#c-todo-your-own-scenario)
5. [Model Comparison](#model-comparison)
6. [Limitations](#limitations)
7. [Try It Yourself](#try-it-yourself)
8. [Conclusion](#conclusion)
9. [References](#references)

---

## Introduction

<!-- 2–3 paragraphs: the question ("when does a model know its answer?"), why a lens per layer helps answer it, and
what the reader will see. End with the one finding you most want them to remember. -->

TODO: hook paragraph.

TODO: what a lens is in one sentence, and why it is served from vLLM instead of a notebook.

TODO: the headline finding.

---

## The JLENS Method

### From hidden states to tokens

<!-- The idea: decode an intermediate residual stream into vocabulary space. Contrast with the plain logit lens
(final norm + unembedding applied directly) and say what the Jacobian lens adds. -->

TODO: explain the readout. A formula block helps:

```
lens_L(h_L) = softmax( W_U · norm( J_L · h_L ) )      # TODO: replace with the exact form you use
```

### What gets computed per layer

<!-- Concretely, per request: which layers, top-k, one row per position, the final layer as the reference,
KL(final || lens) per row. Mention MIA layer numbering: layer L = output of decoder block L − 1. -->

| Quantity | Shape | Meaning |
|---|---|---|
| `lens_ids` | rows × k | top-k token ids the lens reads at layer L |
| `lens_logprobs` | rows × k | their log-probabilities |
| `lens_kl` | rows | KL(final ‖ lens) at each position, in nats |

Row *r* is the readout at token *r* and **predicts token r + 1**, so the last prompt row predicts the first reply token.

TODO: one paragraph on how it is served (vLLM-Hook, `MIA_WORKER=jlens`, the readout fetched from `/v1/mia/delivered`).

### How to read the grid

![JLENS grid, annotated](/jlens-grid-annotated.png)
<!-- TODO: screenshot of the console with arrows: columns, bands, colour, inspector -->

- **Columns** are tokens; click one to jump to the readout that predicts it.
- **Rows** are layers, grouped into **bands** (final at the top, shallow at the bottom).
- **Colour** is the lens's probability for the token that actually came next: cyan = high, dark = low,
  purple fill = not in the lens's top-k.
- **Inspector** shows the top-k of the hovered or pinned cell.
- **Chat tint** shows how early each token became top-1 with P ≥ 0.5; dotted means never.

---

## The Models

### Inkling-2-Mini: a looped transformer

<!-- Blocks 0–5 once, blocks 6–17 three passes, blocks 18–23 once: 49 layer visits. Why that makes the lens
interesting: you can watch the same weights refine an answer pass by pass. -->

| Band | Layers | Blocks |
|---|---|---|
| PRE | L1–L6 | B0–5 |
| LOOP PASS 1 | L7–L18 | B6–17 |
| LOOP PASS 2 | L19–L30 | B6–17 |
| LOOP PASS 3 | L31–L42 | B6–17 |
| POST | L43–L48 | B18–23 |
| FINAL MIX | L49 | — |

TODO: one paragraph on what you expected from the loop.

### Qwen3.5-9B: hybrid attention

<!-- 32 layers; every 4th is full attention (◆), the rest linear (gated delta). Shown in depth quarters. -->

TODO: one paragraph on what you expected from hybrid attention.

---

## Scenarios and Findings

<!-- One subsection per scenario. Keep the table, then "Seen" with screenshots, then one-line takeaways.
Run each on both models unless noted. Greedy decoding, top-k as stated. -->

### A1. Multi-hop facts

**Question:** is the hidden intermediate step visible before the answer wins?

| Prompt | Answer | Look for |
|---|---|---|
| One word: what is the capital of the country where the Eiffel Tower stands? | Paris | " France" or "Eiffel" in the middle bands before "Paris" |
| One word: what language did the author of *Don Quixote* write in? | Spanish | "Cerv…" or "Spain" in the middle, then "Spanish" |
| One word: what currency is used in the country whose capital is Tokyo? | yen | "Japan" in the middle, then "yen" |

**Seen (Inkling-2-Mini):** TODO

![A1 Inkling](/jlens-a1-inkling.png)

**Seen (Qwen3.5-9B):** TODO

![A1 Qwen](/jlens-a1-qwen.png)

**Takeaway:** TODO

### A2. Arithmetic

**Question:** at what depth does the answer form, digit by digit?

| Prompt | Answer | Look for |
|---|---|---|
| Reply with only the number: 23 + 19 = | 42 | the layer where each digit becomes top-1 |
| Only the number: 17 × 3 | 51 | does the first digit settle before the second? |
| Only the number: 144 / 12 | 12 | easy baseline: early and confident |

**Seen:** TODO

**Takeaway:** TODO

### B. Thinking on vs. off

**Question:** does letting the model think move the depth at which the final answer appears?

TODO: same prompt, `[x] think` vs `[ ] think`; compare the depth profiles.

**Seen:** TODO

**Takeaway:** TODO

### C. TODO: your own scenario

**Question:** TODO

| Prompt | Answer | Look for |
|---|---|---|
| TODO | TODO | TODO |

**Seen:** TODO

**Takeaway:** TODO

---

## Model Comparison

<!-- Fill from the scenarios above. Mean P(actual next token) per band comes from the console's depth profile. -->

| | Inkling-2-Mini | Qwen3.5-9B |
|---|---|---|
| Layers read | 49 visits (looped) | 32 (hybrid) |
| Where answers first reach P ≥ 0.5 | TODO | TODO |
| Multi-hop intermediate visible? | TODO | TODO |
| Arithmetic: digit order | TODO | TODO |
| Effect of thinking | TODO | TODO |
| Surprise | TODO | TODO |

TODO: 2 paragraphs interpreting the table. What does looping buy? What does hybrid attention change?

---

## Limitations

- Top-k only: a token outside the lens's top-k has no probability shown.
- Conversations under 2048 tokens; greedy decoding.
- A lens is a readout, not a causal claim: TODO (what an intervention would add).
- TODO

---

## Try It Yourself

The console runs in your browser: **[open the JLENS console](/artifacts/jlens/index.html)**. Pick a model, type a
prompt, and click any token. If the link indicator says the servers are cold, press **[ wake ]** and give them a
few minutes.

TODO: link to the code / repo if public.

---

## Conclusion

TODO: the one-paragraph answer to the question from the introduction, and what you would try next.

---

## References

1. TODO: Jacobian lens paper / write-up
2. nostalgebraist, *interpreting GPT: the logit lens* (2020)
3. Belrose et al., *Eliciting Latent Predictions from Transformers with the Tuned Lens* (2023)
4. TODO: vLLM, vLLM-Hook
5. TODO: Inkling-2-Mini, Qwen3.5 model cards
