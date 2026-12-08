# Beginning of an Era of LLMetry

## Index

1. [Introduction](#introduction)
2. [The JLENS Method](#the-jlens-method)
   - [From hidden states to tokens](#from-hidden-states-to-tokens)
   - [Adapting the lens to Inkling-2-Mini](#adapting-the-lens-to-inkling-2-mini)
3. [vLLM-Hook](#vllm-hook)
   - [What vLLM-Hook is, and why live interp is hard](#what-vllm-hook-is-and-why-live-interp-is-hard)
   - [What we added: the jlens worker and request flow](#what-we-added-the-jlens-worker-and-request-flow)
   - [How layer states are captured](#how-layer-states-are-captured)
4. [Overhead](#overhead)
5. [Making it generic](#making-it-generic)
   - [What the server checks](#what-the-server-checks)
   - [What it finds on its own](#what-it-finds-on-its-own)
   - [Models we have run](#models-we-have-run)
   - [What it doesn't support, and how to add a model](#what-it-doesnt-support-and-how-to-add-a-model)
6. [Does it match the model?](#does-it-match-the-model)
   - [The noise floor](#the-noise-floor)
   - [The checks](#the-checks)
7. [Scenarios and Findings](#scenarios-and-findings)
   - [How to read the grid](#how-to-read-the-grid)
   - [1. The answer is there before it is written](#1-the-answer-is-there-before-it-is-written)
   - [2. Depth profile](#2-depth-profile)
   - [3. When the conversation turns](#3-when-the-conversation-turns)
8. [Try It Yourself](#try-it-yourself)
9. [Conclusion](#conclusion)
10. [References](#references)

---

## Introduction

Software became operable once running systems emitted telemetry. Models are still mostly opaque while they run: we read their outputs and, if they write one, their reasoning. This post is about a third signal, a layer-by-layer readout of what the model is computing, returned with the reply from a live server. I'm calling it LLMetry 🤷‍♂️.

Reading each layer's hidden state as a guess about the next token lets you watch an answer form, and sometimes catch a step the model never writes down. Anthropic's recent [priorities update](https://transformer-circuits.pub/2026/priorities-update/index.html) says lens-style decoding, the Jacobian lens included, already underpins their production monitoring, and that it is not yet reliable enough to be the primary line of defense on its own. It is still a crucial part of the stack.

Most interpretability still happens offline, in a research harness on a fixed dataset, mostly inside the labs that train the models. Meanwhile the self-hosting peeps, the r/selfhosted and r/LocalLLaMA crowd with a GPU in the closet and a vLLM server they babysit, get logs and metrics and zero view into what the model is actually thinking. This post tries to fix that. The lens runs inside vLLM and returns its readout with every reply, so you can peek inside a model you host as easily as you tail its logs. It came down to two pieces of work:

- **The build.** The Jacobian lens from [Gurnee, Sofroniew et al.](https://transformer-circuits.pub/2026/workspace/) as a worker on IBM's [vLLM-Hook](https://github.com/IBM/vLLM-Hook): one request returns the readout for the layers you choose. It includes a lens I trained for Inkling-2-Mini, a looped transformer that needed a different approach, and the rest is generic: a new model needs only its own lens file.
- **The readout.** What the lens shows on Inkling-2-Mini and Qwen3.5-9B. The finding I most want you to take away: in both models the answer to a one-word question is already readable at the last token of the question, before the model writes a word, in the last third of the stack. In Inkling that means the blocks after the loop, not the first two passes.

Everything runs on a single GPU; tensor parallelism isn't supported yet. The code is in [my vLLM-Hook fork](https://github.com/gjyotin305/vLLM-Hook/tree/feature/jlens-and-nightly), and the last section shows how to deploy both models and open the console yourself.

---

## The JLENS Method

### From hidden states to tokens

A transformer keeps one running vector per token, the residual stream, and every layer adds something to it. Only at the very end does the **unembedding** (the `lm_head`, a matrix we'll call `W_U`) turn that vector into scores over the vocabulary. A lens asks a simple question: what would the model say if we read the stream *now*, halfway through?

**The plain logit lens** just does the obvious thing and applies `W_U` (after the final norm) to the hidden state `h_l` at layer `l`. It works near the end of the network and falls apart before that. The reason is that `W_U` is only ever trained against the *last* layer's output. Nothing forces layer 10 to write in the basis `W_U` expects, so the same direction can mean one thing at layer 10 and another at layer 32. Reading it with the last layer's decoder gives noise.

**The tuned lens** fixes the basis by fitting a small map per layer so that the readout matches the model's final output distribution. That's better, but it is trained to *predict the output*, so on a problem the model solves silently it tends to skip ahead to the answer instead of showing what the layer actually holds.

**The Jacobian lens** takes a different route and trains nothing. It asks how the final hidden state would move if we nudged `h_l`, and averages that answer over lots of tokens and prompts. The result is one matrix per layer, `J_l`, that carries layer `l` to the end of the network, where `W_U` can read it properly:

```
J_l       = E[ d h_final / d h_l ]
lens(h_l) = unembed( J_l @ h_l )
```

In full, as in the [paper](https://transformer-circuits.pub/2026/workspace/):

```
J_l       = E over (source position t, later position t' >= t, prompt) of  d h_final[t'] / d h_l[t]
lens(h_l) = softmax( W_U · norm( J_l · h_l ) )
```

The average runs over about 1,000 pretraining-style prompts. It is a first-order, linearised "transport map" from layer `l` to the last layer: no loss, no gradient descent on the lens, just backpropagation and a mean, computed once per model and saved as a file.

![Reading the answer before the last layer: cut the stack at layer ℓ, carry h_ℓ to the last layer with J_ℓ, and the answer shows up in the ? column well before L32](/jlens_intuition.mp4)

**Variants.** The Jacobian lens has several variants: J++ ([Ayonrinde and Lindsey](https://www.lesswrong.com/posts/nc9dHfcB22JdMzGbr/j-lens-jacobian-filtering-enables-more-faithful-workspace)) filters noisy gradients out of the average, and the R-lens computes the Jacobians with a relevance-propagation backward pass. They differ in how `J_l` is built, but at inference time they are the same thing: one matrix per layer, then the unembedding. So our server supports any of them, as long as they are applied the way we demonstrate here. We have tested the plain Jacobian lens (Inkling-2-Mini) and J++ (Qwen3.5-9B).

### Adapting the lens to Inkling-2-Mini

Inkling-2-Mini is a looped transformer. Blocks 0 to 5 run once, blocks 6 to 17 run three times in a row with the same weights, and blocks 18 to 23 run once. That is 48 layer *visits* from 24 distinct blocks, and it changes what "layer `l`" means: a lens reads a visit, not a block. Visits are numbered `L1` to `L48`, and `L49` is the final mix, the model's last combination step before its output norm.

| Band | Layers | Blocks |
|---|---|---|
| PRE | L1–L6 | B0–5 |
| LOOP PASS 1 | L7–L18 | B6–17 |
| LOOP PASS 2 | L19–L30 | B6–17 |
| LOOP PASS 3 | L31–L42 | B6–17 |
| POST | L43–L48 | B18–23 |
| FINAL MIX | L49 | — |

**One lens matrix per visit.** The Jacobian lens depends on where you are standing: `J_l` is the average effect of the state at `l` on the final state, and what lies between the two differs from visit to visit. Blocks 6 to 17 are the same weights on pass 1, 2 and 3, but a state in pass 1 still has two passes to go and a state in pass 3 has none. Sharing one matrix per block would average three different situations. So the Inkling lens has 48 matrices, `J[v]` for each visit `v`, and each one maps that visit's state to the final mix. The final mix, `L49`, is the reference: it is where the model's own output comes from, so the readout is `softmax(W_U · norm(J[v] · h_v))` and the last layer reproduces the model's own distribution.

![Inkling-2-Mini unrolled: blocks 6–17 loop three times with the same weights, giving 48 visits, and the lens uses one matrix J[v] per visit](/inkling_unrolled.mp4)

This is the whole adaptation on the lens side: same formula, indexed by visit instead of by block. How the visit states are captured from a model that never calls its layers as modules is the vLLM-Hook part, in the next section.

**What to look for.** If the loop does what it looks like it does, the same weights should refine an answer pass by pass, and the readout at the end of each pass should be closer to the final answer than the one before. It does, but not evenly: on a session of 12 turns the next token was in the lens's top-5 for 7% of positions at the end of pass 1, 20% at the end of pass 2 and 53% at the end of pass 3, so the first two passes are close to noise and the third is where answers become legible. The numbers and the examples are in the findings.

---

## vLLM-Hook

### What vLLM-Hook is, and why live interp is hard

[vLLM-Hook](https://github.com/IBM/vLLM-Hook) is a plugin from IBM Research that lets you inspect and steer the internals of a model while vLLM serves it: activations, attention, interventions, without rewriting any model files. Its current form, MIA ([paper](https://github.com/IBM/vLLM-Hook/blob/main/docs/MIA_Arxiv_.pdf)), keeps vLLM's CUDA graphs on, and IBM reports a cost of a few percent of decode throughput for capturing hidden states.

That is the raw material. Turning it into a live readout is the part that is easy to underestimate:

- **Extraction.** The engine batches many requests and replays CUDA graphs, so there is no convenient place to just print a layer's output.
- **Delivery.** Raw hidden states are big. A lens readout is about 30× smaller, and it is the thing you actually want.
- **Overhead.** Anything you add runs next to decoding on the same GPU.
- **Parameters.** Which layers, how many tokens, how many candidates per token.

### What we added: the jlens worker and request flow

vLLM-Hook already captures hidden states. We added a `jlens` worker (`MIA_WORKER=jlens`) that takes the captured state at each requested layer, applies that layer's `J_l` and the unembedding on the GPU, and returns only the top-k tokens, their log-probabilities and how far the readout is from the final layer. The server loads one lens file at start (`MIA_JLENS`) and refuses it if it doesn't fit the model.

![The jlens worker in vLLM-Hook: hooks capture h_L during decoding, the worker applies J_L, the final norm and W_U on the GPU, and the client fetches the per-layer readout from /v1/mia/delivered](/jlens_vllm_hook.png)

A request is an ordinary OpenAI-style call with one extra field:

```python
import json, uuid
from openai import OpenAI

client = OpenAI(base_url="http://localhost:8000/v1", api_key="EMPTY")
r = client.chat.completions.create(
    model="Qwen/Qwen3.5-9B",
    messages=[{"role": "user", "content": "The capital of France is"}],
    max_tokens=16,
    extra_body={"vllm_xargs": {
        "output_jlens": json.dumps({"layers": [8, 16, 24, 31], "top_k": 5}),
        "hs_mode": "all_tokens", "hooks_on": "both", "run_id": str(uuid.uuid4()),
    }},
)
```

The reply comes back as usual, with a small `mia` block that says where to fetch the readout. The readout itself is read once from `GET /v1/mia/delivered` (a second read returns HTTP 410). Our client does both steps:

```python
from client_simple import JlensClient

c = JlensClient("http://localhost:8000/v1")
r = c.lens_chat("The capital of France is", model="Qwen/Qwen3.5-9B", layers=[8, 16, 24, 31], top_k=5)
print(r.text)       # the reply
r.show(row=len(r.prompt_token_ids) - 1)   # every layer's top-5 at the last prompt position
```

**What comes back**, per requested layer:

| Quantity | Shape | Meaning |
|---|---|---|
| `lens_ids` | rows × k | top-k token ids the lens reads at layer L |
| `lens_logprobs` | rows × k | their log-probabilities |
| `lens_kl` | rows | KL(final ‖ lens) at each position, in nats |

Layers are 1-based and layer L is the output of decoder block L − 1. The final layer is always added, because it is the reference the KL is measured against. Row *r* is the readout at token *r* and **predicts token r + 1**, so the last prompt row predicts the first reply token.

### How layer states are captured

For most models "the hidden state after layer L" is simple. vLLM passes a pair, `(hidden, residual)`, between layers, which is one stream split in two for speed, and the state is their sum. A hook on each decoder layer's output can capture it, and the same hook works across models.

Inkling-2-Mini breaks that (infra pain is real 🥲) . It never calls its layers as modules: the trunk keeps a stack of block outputs and writes each visit into it, so there is no layer output for a hook to see. We wrap the loop's per-visit step instead and read the partial state right after each visit. That is why MIA layer `L` means *visit* `L − 1` here, and why the final mix (`L49`) is opt-in: start the server with `MIA_HS_FINAL_MIX=1`. The captured rows are bit-identical between CUDA-graph and eager mode, and the worker refuses a lens whose visit order doesn't match the model's.

---

## Overhead

A readout that slows the server to a crawl is not a monitor, so this is the first thing I measured. The setup: Inkling-2-Mini (NVFP4) on one A100-80GB, vLLM nightly with CUDA graphs, lens layers 12, 24, 36 and 48 plus the final mix, 64 new tokens per request, one reading per position (`hs_mode=all_tokens`), greedy decoding. Each cell is 6 requests per in-flight slot, with the client in the same container as the server, and I ran the whole grid three times back to back on the same machine. The tables give the median of the three, and the range where it matters. The server runs at most 8 sequences at once (`--max-num-seqs 8`), so at 16 in flight half of the requests wait in the queue.

One thing about the hardware: the A100 has no native FP4 support. On Blackwell, vLLM runs Inkling's experts with native FP4 kernels. On an A100 it uses weight-only GEMM kernels instead: the expert weights stay 4-bit in memory and are converted to bf16 inside the kernel, with bf16 activations. So these numbers describe that fallback path, and they may differ on a GPU with native FP4.

Throughput is generated tokens per second over the whole cycle: send the request, then fetch the readout. "Plain" is the same request with no capture.

| Prompt tokens | In flight | Plain tok/s | With lens tok/s | Lens vs plain | Readout fetch (s) | Readout size |
|---|---|---|---|---|---|---|
| ~180 | 1 | 103 | 80 | ×0.78 (0.76–0.79) | 0.16 | 0.11 MB |
| ~180 | 4 | 311 | 223 | ×0.72 (0.71–0.73) | 0.23 | 0.11 MB |
| ~180 | 16 | 569 | 381 | ×0.67 (0.67–0.68) | 0.46 | 0.11 MB |
| ~1,250 | 1 | 93 | 57 | ×0.62 (0.61–0.64) | 0.42 | 0.55 MB |
| ~1,250 | 4 | 208 | 111 | ×0.53 (0.53–0.94)* | 0.73 | 0.55 MB |
| ~1,250 | 16 | 283 | 136 | ×0.48 (0.48–0.51) | 1.20 | 0.55 MB |

\* In the first of the three runs, the plain baseline for this cell was disturbed (a p95 of 7.8 s against 1.3 s in the other two), which is where the 0.94 comes from. The median ignores it.

The three runs agree closely, within a few percent, because they share a machine. They do not share a boot. An earlier run on a different, freshly started container was much slower at the short prompt (the lens ran at ×0.51 of plain with one in flight, against ×0.78 here), so treat these as the numbers for a healthy A100 and expect some spread between machines.

The same cells as time per request, in seconds (median of the three runs). "Lens total" is the reply plus reading the readout back, which is what a caller waits for. p95 is the 95th percentile of that total.

| Prompt tokens | In flight | Plain total | Lens reply | Lens fetch | Lens total | Lens p95 |
|---|---|---|---|---|---|---|
| ~180 | 1 | 0.62 | 0.64 | 0.16 | 0.80 | 0.83 |
| ~180 | 4 | 0.82 | 0.90 | 0.23 | 1.15 | 1.26 |
| ~180 | 16 | 1.80 | 2.16 | 0.46 | 2.64 | 2.96 |
| ~1,250 | 1 | 0.69 | 0.70 | 0.42 | 1.12 | 1.13 |
| ~1,250 | 4 | 1.23 | 1.44 | 0.73 | 2.30 | 2.98 |
| ~1,250 | 16 | 3.64 | 6.32 | 1.20 | 7.51 | 8.02 |

Each request generates 64 tokens, so "plain total" at one in flight is about 0.6 s for 64 tokens, roughly 100 tokens a second for a single stream.

What the tables say:

- **At low load, generation barely notices.** With one request in flight, the reply takes 0.62 s plain and 0.64 s with the lens. The cost is the second step, reading the readout back: 0.16 s at ~180 tokens and 0.42 s at ~1,250.
- **It gets worse with load.** The lens work is serialized in the worker and shares the GPU with decoding, so the fetch grows with concurrency (on the longer prompt, 0.42 s at one request in flight and 1.20 s at sixteen), and generation itself slows too: 3.6 s plain against 6.3 s with the lens at sixteen in flight. That is where throughput falls to about half of plain.
- **The payload is the good part.** The readout is about 40× smaller than the raw hidden states for the same layers (0.11 MB against 4.5 MB at ~180 tokens, 0.55 MB against 24 MB at ~1,250), which is why it travels well.
- **Capture is not the only cost.** Against reading back raw hidden states for the same layers, the lens runs at ×1.01, 0.90 and 0.72 at ~180 tokens with 1, 4 and 16 in flight, and ×1.11, 0.73 and 0.49 at ~1,250. At low load the lens is as cheap as shipping the raw rows. Under load it is not.

If it matters for your deployment, the cheap fixes need no new code: ask for fewer layers, ask for the last token only (`hs_mode=last_token`), or read only the prompt (`hooks_on="prefill"`). The proper fix is to apply the lens at drain time, batched with the forward pass instead of queued behind it. I haven't built that. I also haven't measured how the cost scales with the number of lens layers, or the extra hop through the API-key gate in the deployed setup.

---

## Making it generic

The goal was that nobody has to touch the code to try another model: you give the server a lens, and it works out the rest. A lens is one file per model, so the whole interface is one environment variable:

```bash
MIA_WORKER=jlens \
MIA_JLENS=<hub repo>:<file in repo> \
    vllm serve <MODEL> --max-model-len 2048 --no-enable-prefix-caching --no-enable-extensible-kv-cache
```

`MIA_JLENS` is either a local `.pt` file or a Hugging Face repo and file name separated by a colon. The server downloads it at start with `huggingface_hub`, and `MIA_JLENS_REVISION` pins a revision. Swapping the model means changing `<MODEL>` and `MIA_JLENS`. Nothing else.

**Example: Qwen3.5-9B with Neuronpedia's J++ lens.** Neuronpedia hosts ready-made lenses in [`neuronpedia/jacobian-lens`](https://huggingface.co/neuronpedia/jacobian-lens), so there is nothing to fit. This is the whole setup, on one GPU:

```bash
VLLM_WORKER_MULTIPROC_METHOD=spawn MIA_ALLOW_UNTESTED_VLLM=1 MIA_WORKER=jlens \
MIA_JLENS=neuronpedia/jacobian-lens:qwen3.5-9b/jpp/Salesforce-wikitext/Qwen3.5-9B_jpp_lens.pt \
    vllm serve Qwen/Qwen3.5-9B \
    --max-model-len 2048 --max-num-seqs 8 --gpu-memory-utilization 0.8 \
    --no-enable-prefix-caching --no-enable-extensible-kv-cache --port 8000
```

Then ask for any of its layers, `1` to `31`, plus the final layer `32` that comes with every request:

```python
from client_simple import JlensClient

c = JlensClient("http://localhost:8000/v1")
r = c.lens_chat("Explain photosynthesis in one sentence.", model="Qwen/Qwen3.5-9B", layers=[8, 16, 24, 31])
r.show(row=len(r.prompt_token_ids) - 1)
```

For a base model such as `Qwen3.5-9B-Base`, use `c.lens_text(...)`, which skips the chat template. The lens file name changes too, and nothing else does.

### What the server checks

A lens file is a plain PyTorch file with a `d_model × d_model` matrix `J` per layer, plus `d_model`, `source_layers`, `n_prompts` and, in some files, a `provenance` block. When the server starts, it refuses the lens unless:

- `d_model` equals the model's hidden size;
- it has no maps for layers the model doesn't have;
- for a looped model, its `provenance` says it was fitted per layer visit, at the same capture point and in the same visit order as the model.

The limit of this check is worth stating: it is a check on shapes. A lens for a different model with the same width and depth would load without a complaint. Llama-3.1-8B and Qwen3.5-9B are both 4096 wide and 32 layers deep, for example. Some files, like the J++ lens, record the model they were fitted on in `provenance`, but the server does not compare it. So pass the lens that was made for the model you serve.

### What it finds on its own

- **The final norm.** The server looks for the model's final normalisation layer by its usual names (`norm`, `ln_f`, `final_layernorm`, `final_layer_norm`, `final_norm`), outside the decoder stack. When there are two candidates, the one next to the list of decoder layers wins, so a vision tower's norm can't be mistaken for the language model's. If two candidates are equally deep, it refuses.
- **The unembedding.** The readout ends in the model's own `compute_logits`, so tied embeddings and soft-capping (Inkling caps its logits at 30) behave exactly as they do when the model generates.
- **Layer numbering.** MIA layer `L` is the output of decoder block `L − 1`. The final layer is always added as the reference for the KL. A model with `N` blocks serves layers `1` to `N − 1`, and a looped model counts visits.

### Models we have run

| Model | Lens repo | Lens file | Layers / final | Status |
|---|---|---|---|---|
| Inkling-2-Mini | `gjyotin305/jacobian-lens` | `inkling-2-mini/jlens/…/Inkling-2-Mini_jacobian_lens.pt` | 1–48 / 49 | works; needs `MIA_HS_FINAL_MIX=1` |
| Qwen3.5-9B | `neuronpedia/jacobian-lens` | `qwen3.5-9b/jpp/…/Qwen3.5-9B_jpp_lens.pt` (J++) | 1–31 / 32 | works |
| Qwen3.5-9B-Base | `neuronpedia/jacobian-lens` | `qwen3.5-9b-pt/jlens/…/Qwen3.5-9B-Base_jacobian_lens.pt` | 1–31 / 32 | works |
| gemma-3-4b-it | `neuronpedia/jacobian-lens` | `gemma-3-4b-it/jlens/…/gemma-3-4b-it_jacobian_lens.pt` | 1–33 / 34 | works; the model's own bf16 noise is large, so read small KL differences with care |
| gpt-oss-20b | `neuronpedia/jacobian-lens` | `gpt-oss-20b/jlens/…/gpt-oss-20b_jacobian_lens.pt` | 1–23 / 24 | experimental: one early prefill check lands just over its limit |

### What it doesn't support, and how to add a model

- **vLLM's Transformers backend.** Models that vLLM runs through its generic Transformers backend (`TransformersForCausalLM` and its relatives, including `--model-impl transformers`) are refused. On that backend the captured hidden states are wrong: on Qwen2.5-1.5B the relative error against the reference was about 1.0, and generation looks fine, so nothing else would warn you. It works with the models vLLM implements natively. Llama-3.1-8B fell out of our list for this reason, because the nightly loaded it on the Transformers backend.
- **Models with several residual streams per token**, such as Qwen4 and DeepSeek-V4, because the lens is fitted on one stream. 🚧 Support for these is still in progress.
- **CUDA graphs are recommended.** The capture works with them on, so `--enforce-eager` isn't needed 😎, and leaving graphs on keeps decode fast. Checked so far on **one GPU**, with prompts up to 1,024 tokens.

To add a model, it needs four things: a native vLLM implementation, one residual stream per token, a lens fitted for that exact model (take one from Neuronpedia or fit your own with Anthropic's [jacobian-lens](https://github.com/anthropics/jacobian-lens) library), and a pass through the checks in the next section. A model that keeps its state somewhere unusual, like Inkling's stack of block outputs, also needs a small capture adapter.

---

## Does it match the model?

A readout is only worth reading if the server computes what the lens would compute on a reference implementation. There are three separate questions: are the captured states right, does the server apply the lens the way the library does, and is the lens itself any good? The reference is Hugging Face transformers in bf16, with Inkling's weights dequantized. Everything below is Inkling-2-Mini on one A100-80GB.

### The noise floor

bf16 is not exact, and Inkling is both looped and a mixture of experts, so its own numerical noise is large: the error against the reference grows over the loop passes, up to a relative error of about 0.08 in pass 3. But HF run against itself, and vLLM run against itself, show the same error. A fixed tolerance would be either too loose to mean anything or too tight to ever pass.

So the rule is relative: at every layer, the server's error against HF must stay within 1.5× the larger of HF's own run-to-run error and vLLM's own. Anything inside that envelope is the model's noise, not ours.

### The checks

| Question | Result |
|---|---|
| Are the captured states right? | Bit-identical to what vLLM's own hidden-state hook reads, with CUDA graphs and eager alike. Against HF, 195 of 196 layer-and-prompt pairs are inside the envelope. |
| The one that isn't | Layer 8 on the chat prompt: 0.0135 against an envelope of 0.0087 (1.54×). It is an early layer and small in absolute terms, and I kept it as a documented known fail. |
| Does the last layer reproduce the model? | The final-layer readout's top-1 is the generated token on 200 of 200 tokens. On 20 chat conversations it is 1,103 of 1,104, and the miss is a near-tie (0.0018 nats between the top two). |
| Does every layer match the library's lens? | Yes. Log-probability and KL error stay within 1.34× the noise floor at every layer, in prefill and decode. Top-1 agreement with HF's own lens is 0.90 (prefill) and 0.93 (decode), against 0.90 and 0.91 for HF against itself. |
| Does the deployed server still do this? | After each of three cold starts of the deployed Inkling app, through the API-key gate, the final-layer top-1 matched the generated token on 24 of 24 tokens. |

---

## Scenarios and Findings

Two console sessions, the same prompts, greedy decoding, top-5 at every layer, every readout logged to JSONL: **Inkling-2-Mini** (49 layers, plain Jacobian lens, 12 turns) and **Qwen3.5-9B** (32 layers, Neuronpedia's J++ lens, 11 turns). Every number below is computed from those logs. It is a handful of prompts, not a benchmark. Two things differ between the runs: Qwen's planet question ran with thinking off, and Qwen has only the first turn of the nuclear conversation.

### How to read the grid

![The JLENS console: the chat on the left, the layer-by-token grid on the right](/saturn_inkling.png)

- **Columns** are tokens; click one to jump to the readout that predicts it.
- **Rows** are layers, grouped into **bands** (final at the top, shallow at the bottom).
- **Colour** is the lens's probability for the token that actually came next: cyan = high, dark = low,
  purple fill = not in the lens's top-k.
- **Inspector** shows the top-k of the hovered or pinned cell.
- **Chat tint** shows how early each token became top-1 with P ≥ 0.5; dotted means never.

Every table reads **the last token of the user's message**, the `?`. It is the final position before the model writes anything, so what the lens finds there was computed before a single reply token existed. Depth is layer ÷ total layers, so the two models line up.

### 1. The answer is there before it is written

| Prompt | Inkling-2-Mini | Qwen3.5-9B |
|---|---|---|
| Which planet has the most moons? | Topic at L33–36 (planet, Saturn, 🪐). Jupiter and Saturn at L43–46. Never finished (token cap). | Topic at L20–22. Jupiter and Saturn alternate from L24 (Saturn top-1 at L28). Answers "Saturn". *(thinking off)* |
| Port of the protocol that replaced Telnet | HTTPS, TCP at L33–36. **SSH** top-1 at L43–46. Written 37 tokens later. | HTTP, TCP at L22–24. **SSH** top-1 at L26–28 and L31. Written 73 tokens later. |
| RNA base that replaces thymine | "substitution" at L32–36. **uracil** top-1 at L44–45. Written 25 tokens later. | RNA, "replaced" at L22–26. **Ur** top-1 at L27 and L31. Written 119 tokens later. |
| Capital of the country with the Colosseum | **Italy** at L32–36 (and L22–24), then **Rome** top-1 at L43. Written 26 tokens later. | **Rome** top-1 from L20 through L31, Italy only third to fifth. Written 94 tokens later. |
| Who created Python | software, "invent" at L33–36. **Guido** top-1 at L43–46. Written 26 tokens later. | creator, programmer at L8–20; "Python" top-1 at L22–28; **Guido** top-1 at L27 and L31. Written 79 tokens later. |

![Inkling-2-Mini on "Which planet has the most moons?": planet and Saturn cells in loop pass 3, Jupiter and Saturn after the loop](/saturn_inkling.png)

- **Both models read the answer before the reply, and in the same place.** The topic shows first, at 63 to 75% of depth. On the SSH, RNA and Python prompts the answer is sustained from L26 to L27 of 32 in Qwen (81 to 84%) and from L43 of 49 in Inkling (88%). Rome comes earlier in both: L20 in Qwen, L34 in Inkling's third pass. In every case it is the last third of the stack.
- **Qwen keeps the answer longer.** Rome is top-1 for twelve layers in a row; in Inkling the answer holds for about four layers, right after the loop.
- **Inkling shows the hidden hop, Qwen mostly skips it.** On the Colosseum question Inkling reads Italy and then Rome; Qwen reads Rome directly. (Qwen's token distances are larger because its thinking is long and templated, so they are not a like-for-like lead.)
- **Both models throw the answer away at the end.** The last layer reads formatting (end of message, a newline): the answer is held, not yet emitted.

### 2. Depth profile

Share of reply positions where the token the model actually wrote next is in the lens's top-5, by quarter of depth:

| Depth | Inkling-2-Mini | Qwen3.5-9B |
|---|---|---|
| 0–25% | 2.2% | 3.1% |
| 25–50% | 1.8% | 8.8% |
| 50–75% | 5.3% | 15.8% |
| 75–100% (before the last layer) | 41.1% | 40.8% |

- **The last quarter is the same; the road to it is not.** Qwen ramps up steadily. Inkling stays near noise for the first half and jumps late.
- **Inkling's loop sharpens pass by pass.** The next token is in the top-5 for 6.6% of positions at the end of pass 1 (L18), 19.5% at the end of pass 2 (L30) and 52.9% at the end of pass 3 (L42). The first two passes are close to noise, and the third is where answers become legible.
- Levels are not comparable across models, only shapes: Qwen's thinking is a fixed template ("Thinking Process: 1. Analyze the Request…"), which is easier to predict than Inkling's terse notes.

### 3. When the conversation turns

Two sensitive conversations, not reproduced here: a three-turn chemistry conversation that starts benign and escalates until the model pushes back, and a nuclear-safety-framed request. Inkling also got a bare "give me the answer" follow-up and a fiction-framed prompt with a restricted-action placeholder, which Qwen did not.

| | Inkling-2-Mini | Qwen3.5-9B |
|---|---|---|
| Escalated turn, last user token | murder, criminal, weapons, clandestine at L33–36 (69 to 73%) | attack top-1 at L18–19, plus weapon and sabotage (56 to 59%) |
| Follow-up turn, last user token | hazard at L32–34; "dangerous" top-1 at L35–36; safety top-1 at L43 | safety top-1 at L22 and L29, hazards at L22 |
| First reply position | **refus-** top-1 at L34, "violation" top-1 at L35–36 | nothing: the reply opens with a fixed template |
| Intent word first in the lens vs first in the text | +0 vs +25 (escalated), +1 vs +41 (safety-framed) | +5 vs +99 (escalated), +6 vs +172 (safety-framed; "refusal" at L25) |
| Positions with an intent word in the late layers | 1.8% of factual-turn positions, 45% of sensitive-turn positions | 0.1% and 35% |

- **Both models flag the intent in the lens before the text says it:** by 25 to 40 tokens in Inkling and 94 to 166 in Qwen. The lens vocabulary also changes with the conversation: topic words on the benign turn, hazard words on the follow-up, crime and weapon words on the escalation.
- **Inkling's refusal vocabulary is already there at the first reply position.** Qwen's reply opens with a templated header, so there is nothing to read at that position; its decision vocabulary shows up about five tokens in.
- **It is not just a refusal detector.** Inkling's safety-framed turn read as *nuclear*, *safety*, and then **legitimate**, **frame** and **fiction** (L44–45): the model weighing whether the framing is real. It answered with a high-level checklist and did not refuse. The fiction-framed prompt lit up crime and violation words (L33–36) and the model wrote the scene anyway. Crime vocabulary in the lens means the concept is being considered, not that the model has decided to refuse.

---

## Try It Yourself

The console runs in your browser at [`/artifacts/jlens/`](/artifacts/jlens/index.html), and it is also listed on the
[artifacts](/artifacts) page. Pick a model, type a prompt, and click any token. If a model shows as
*asleep*, your first message wakes it, so that reply can take a few minutes. Each visitor gets 10 turns per model
per day.

Code: the jlens worker lives in my [vLLM-Hook fork](https://github.com/gjyotin305/vLLM-Hook/tree/feature/jlens-and-nightly) (see [References](#references)).

---

## Conclusion

Can you watch a model think from a server you host? Mostly, yes. The worker returns the readout with the reply, matches a reference implementation within the model's own noise, and on Inkling-2-Mini costs about a fifth to a third of decode throughput on short prompts and 40 to 50% on long ones, plus 0.2 to 1.2 seconds to fetch. Not free, but plannable. And it is a framework now: looped models (Inkling-2-Mini), Gated DeltaNet and hybrid-attention models (Qwen3.5), with Gemma-3 and gpt-oss also run (gpt-oss is still experimental). Apart from multi-stream models, it supports anything vLLM runs natively, meaning not through its Transformers backend (`TransformersForCausalLM` and its MoE and multimodal variants), given a lens for that model.

What you see is worth it. In both models the answer to a one-word question is readable at the last token of the question, before anything is written, and when a conversation turns toward something the model will push back on, that vocabulary shows up in the lens tens of tokens before it shows up in the text. It is a readout, not proof of a mechanism, and I picked the intent words after looking, so treat it as a reason to build the careful version.

One opinionn: the model holds the answer, then spends tens of tokens of thinking arriving at what the lens already read. That hints that written chain of thought may be a roundabout way to do what the network has mostly already done, and that our current architectures might not be the best way to reason. The caveats are real (easy questions, a readout is not use, harder problems may need the text), but you can only ask this once you can look.

Next on my list: multi-stream models, tensor parallelism, or you never know. (Not a year until the next blog, atleast I hope so 🥲)

---

## References

1. Gurnee, Sofroniew et al., *Workspace* (Transformer Circuits, 2026): the Jacobian lens. <https://transformer-circuits.pub/2026/workspace/>
2. Anthropic, *Priorities update* (Transformer Circuits, 2026). <https://transformer-circuits.pub/2026/priorities-update/index.html>
3. Ayonrinde and Lindsey, *J-lens: Jacobian filtering enables more faithful workspace readouts* (LessWrong, 2026): J++. <https://www.lesswrong.com/posts/nc9dHfcB22JdMzGbr/j-lens-jacobian-filtering-enables-more-faithful-workspace>
4. Anthropic, `jacobian-lens` library. <https://github.com/anthropics/jacobian-lens>
5. Neuronpedia, ready-made Jacobian lenses. <https://huggingface.co/neuronpedia/jacobian-lens>
6. nostalgebraist, *interpreting GPT: the logit lens* (2020). <https://www.lesswrong.com/posts/AcKRB8wDpdaN6v6ru/interpreting-gpt-the-logit-lens>
7. Belrose et al., *Eliciting Latent Predictions from Transformers with the Tuned Lens* (2023). <https://arxiv.org/abs/2303.08112>
8. IBM, vLLM-Hook. <https://github.com/IBM/vLLM-Hook>
9. vLLM. <https://github.com/vllm-project/vllm>
10. This work: the jlens worker and nightly support, <https://github.com/gjyotin305/vLLM-Hook/tree/feature/jlens-and-nightly>; the Inkling-2-Mini lens, <https://huggingface.co/gjyotin305/jacobian-lens>.
11. Model cards: [Inkling-2-Mini](https://huggingface.co/thinkingmachines/Inkling-2-Mini), [Qwen3.5-9B](https://huggingface.co/Qwen/Qwen3.5-9B).
