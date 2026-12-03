# Freehand-inspired harness experiment (prompt-only)

Source: [Freehand, arXiv:2612.02442v1](https://arxiv.org/abs/2612.02442v1); [reference implementation](https://github.com/microsoft/FreeHand).

The authors report gains on frontier models and a reversal on lower-tier models. Svenbot runs local models across a wide capability range, so this experiment does not assume the result transfers. It compares the existing Model Lab prompt and a shorter descriptive prompt while holding the task, model, verifier, and timeout constant. Arm order alternates by task and repeat.

```sh
python -m svenbot.harness_lab --model YOUR_INSTALLED_MODEL --limit 4 --output harness-smoke.json
python -m svenbot.harness_lab --model YOUR_INSTALLED_MODEL --limit 20 --runs 3 --hardware 'describe actual hardware' --output harness-full.json
```

Use a different output file per model. For a local OpenAI-compatible backend add `--backend openai --base-url http://127.0.0.1:8080`. Smoke run is eight requests; full run is 120 per model. Report includes paired pass outcomes, failures, elapsed time and prompt byte counts; no raw responses, tokens, dollars or RAM measurements. No live model runs have been performed. This is a synthetic task-contract proxy, not a reproduction of Freehand or a routing recommendation.

Next: add actual provider usage meters where supported, then evaluate long-horizon context curation in isolated synthetic tasks. The shell interface proposed in Freehand belongs in a separate explicitly enabled sandbox research lane, not the read-only Chrome extension or ordinary chat. Preserve host-enforced permissions, loopback-only inference, consent, source integrity and immutable security/audit data. Never auto-execute page-proposed actions, modify authority messages, or enable cloud fallback. Promote only after held-out task quality and privacy tests on real local hardware.
