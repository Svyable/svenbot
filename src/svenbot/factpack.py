"""Explicit local fact lookup with a versioned snapshot and edit overlay.

Inspired by wtable-lm's separation of knowledge and computation. This is
deterministic symbolic lookup, not neural weights, logits, or hidden states.
"""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import re
import unicodedata

SCHEMA = "svyable.factpack.v1"
MAX_BYTES = 2 * 1024 * 1024
MAX_RECORDS = 10000

def _unique_object(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError("duplicate JSON object key")
        out[key] = value
    return out

def _string(value, limit=512):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError("invalid or oversized fact string")
    if any(unicodedata.category(c).startswith("C") for c in value):
        raise ValueError("control or format character in fact string")
    return value.strip()

def normalize(value):
    return " ".join(unicodedata.normalize("NFKC", _string(value)).casefold().split())

def _revision(value):
    if type(value) is not int or not 1 <= value <= 2**31 - 1:
        raise ValueError("invalid revision")
    return value

def _shape(value, fields):
    if not isinstance(value, dict) or set(value) != set(fields):
        raise ValueError("invalid fact-pack record fields")

@dataclass(frozen=True)
class Fact:
    subject: str
    relation: str
    answer: str
    source: str
    aliases: tuple[str, ...]
    revision: int

def _fact(row):
    _shape(row, ("subject", "relation", "answer", "source", "aliases", "revision"))
    aliases = row["aliases"]
    if not isinstance(aliases, list) or len(aliases) > 32:
        raise ValueError("invalid alias list")
    return Fact(_string(row["subject"]), _string(row["relation"]),
                _string(row["answer"], 4096), _string(row["source"], 2048),
                tuple(_string(a) for a in aliases), _revision(row["revision"]))

def _key(subject, relation):
    return normalize(subject), normalize(relation)

class FactPack:
    def __init__(self, payload, sha256):
        _shape(payload, ("schema", "facts", "edits"))
        if payload["schema"] != SCHEMA:
            raise ValueError("unsupported fact-pack schema")
        base, edits = payload["facts"], payload["edits"]
        if not isinstance(base, list) or not isinstance(edits, list) or len(base) + len(edits) > MAX_RECORDS:
            raise ValueError("invalid or oversized record list")
        active = {}
        versions = {}
        for row in base:
            fact = _fact(row)
            key = _key(fact.subject, fact.relation)
            if key in versions or fact.revision != 1:
                raise ValueError("duplicate base fact or invalid starting revision")
            active[key] = fact
            versions[key] = 1
        for edit in edits:
            if not isinstance(edit, dict):
                raise ValueError("invalid edit")
            op = edit.get("op")
            if op == "upsert":
                _shape(edit, ("op", "fact", "expected_revision"))
                fact = _fact(edit["fact"])
                key = _key(fact.subject, fact.relation)
            elif op == "delete":
                _shape(edit, ("op", "subject", "relation", "expected_revision"))
                key = _key(edit["subject"], edit["relation"])
            else:
                raise ValueError("unsupported edit")
            expected = edit["expected_revision"]
            old = versions.get(key, 0)
            if type(expected) is not int or expected != old:
                raise ValueError("stale edit revision")
            if op == "upsert":
                if fact.revision != old + 1:
                    raise ValueError("nonsequential revision")
                active[key] = fact
            else:
                if key not in active:
                    raise ValueError("cannot delete missing fact")
                del active[key]
            versions[key] = old + 1
        self.sha256 = sha256
        self._index = {}
        for key, fact in active.items():
            for alias in {normalize(fact.subject), *(normalize(a) for a in fact.aliases)}:
                self._index.setdefault((alias, key[1]), {})[key] = fact

    @classmethod
    def load(cls, path):
        path = Path(path).expanduser()
        if path.is_symlink() or not path.is_file():
            raise ValueError("choose an ordinary local fact-pack file")
        with path.open("rb") as handle:
            raw = handle.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("fact pack exceeds 2 MiB")
        try:
            payload = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_object)
        except (UnicodeError, RecursionError) as exc:
            raise ValueError("invalid fact-pack JSON") from exc
        return cls(payload, hashlib.sha256(raw).hexdigest())

    def lookup(self, subject, relation):
        candidates = self._index.get(_key(subject, relation), {})
        receipt = {"schema": SCHEMA, "pack_sha256": self.sha256,
                   "backend": "local-fact-pack", "source_verified": False}
        if len(candidates) != 1:
            return {**receipt, "status": "ambiguous" if candidates else "not_found"}
        fact = next(iter(candidates.values()))
        return {**receipt, "status": "match", "subject": fact.subject,
                "relation": fact.relation, "answer": fact.answer,
                "source": fact.source, "revision": fact.revision}
