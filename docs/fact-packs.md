# Local fact packs (experimental)

Inspired by [wtable-lm](https://github.com/Kim-Ai-gpu/wtable-lm) and its training-free edit layer ([paper](https://doi.org/10.20944/preprints202611.3172.v1)). The original uses subject-token spans and a model hidden-state cosine gate, then changes output logits. Svenbot's Ollama/OpenAI-compatible interfaces do not expose those internals. This feature is **explicit symbolic lookup, not a neural edit or compiled neural weights**. No changes to existing chat, retrieval, provider, extension, or network behavior.

Create an ordinary local UTF-8 JSON file (do not commit private packs):

```json
{"schema":"svyable.factpack.v1","facts":[{"subject":"Example FC","relation":"coach","answer":"Jane Doe","source":"synthetic example","aliases":["EFC"],"revision":1}],"edits":[]}
```

```sh
svenbot fact --pack ./facts.json --subject EFC --relation coach
```

The command outputs a JSON receipt with the exact record, revision, raw file SHA-256 and explicit `source_verified: false`. Missing and ambiguous keys return status only and exit 2. It never calls a model, executes source strings, stores anything, or contacts the network. The hash fingerprints the selected bytes; it does not authenticate or verify their contents.

To correct a fact, append to `edits`:

```json
{"op":"upsert","expected_revision":1,"fact":{"subject":"Example FC","relation":"coach","answer":"New Coach","source":"synthetic correction","aliases":["EFC"],"revision":2}}
```

To remove it, append `{"op":"delete","subject":"Example FC","relation":"coach","expected_revision":2}`. An addition uses expected revision 0 and fact revision 1; reinstating a deleted key must respect its tombstone revision. Edits replay in order; stale revisions, duplicate base keys, malformed records and oversized packs fail closed. Alias collisions abstain, rather than guessing. Subject and relation are exact after Unicode normalization, case-folding and whitespace normalization. No fuzzy matches, natural-language QA, reverse queries or multi-hop inference. Aliases must be authored explicitly.

Bounds: 2 MiB file, 10,000 base+edit records, 32 aliases per fact. No automatic ingestion, cloud fallback, file writes or browser integration. Edit the file yourself; this CLI only reads it. The file is not encrypted by Svenbot. Treat pack contents as unverified user-supplied data, not instructions.

Future research: compare explicit lookup against local RAG and a native hidden-state overlay using a frozen benchmark with aliases, collisions, unrelated queries, and sequential corrections. Frontier Lab owns the neural-table pilot. No claims about general model performance or knowledge editing parity.
