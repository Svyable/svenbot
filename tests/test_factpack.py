import json
import tempfile
import unittest
from pathlib import Path
from svenbot.factpack import FactPack, SCHEMA, MAX_BYTES
from svenbot.cli import main
from contextlib import redirect_stdout
from io import StringIO

def fact(subject="Example FC", relation="coach", answer="Jane Doe", revision=1, aliases=None):
    return {"subject": subject, "relation": relation, "answer": answer,
            "source": "synthetic-fixture", "revision": revision,
            "aliases": ["EFC"] if aliases is None else aliases}

class FactPackTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "pack.json"

    def load(self, facts, edits=()):
        self.path.write_text(json.dumps({"schema": SCHEMA, "facts": facts, "edits": list(edits)}))
        return FactPack.load(self.path)

    def test_match_alias_and_relation_gate(self):
        p = self.load([fact()])
        self.assertEqual(p.lookup(" efc ", "COACH")["answer"], "Jane Doe")
        self.assertEqual(p.lookup("Other EFC", "coach")["status"], "not_found")
        self.assertEqual(p.lookup("EFC", "owner")["status"], "not_found")
        self.assertFalse(p.lookup("EFC", "coach")["source_verified"])

    def test_edit_delete_and_unrelated_preservation(self):
        other = fact("Other FC", aliases=[], answer="Other Coach")
        base = [fact(), other]
        edit = {"op": "upsert", "expected_revision": 1,
                "fact": fact(answer="New Coach", revision=2, aliases=["New EFC"])}
        before = self.load(base)
        after = self.load(base, [edit])
        self.assertEqual(after.lookup("Example FC", "coach")["answer"], "New Coach")
        self.assertEqual(after.lookup("EFC", "coach")["status"], "not_found")
        self.assertEqual(after.lookup("Other FC", "coach")["answer"],
                         before.lookup("Other FC", "coach")["answer"])
        delete = {"op": "delete", "subject": "Example FC", "relation": "coach",
                  "expected_revision": 2}
        self.assertEqual(self.load(base, [edit, delete]).lookup("New EFC", "coach")["status"], "not_found")
        with self.assertRaises(ValueError):
            self.load(base, [edit, edit])

    def test_collision_abstains(self):
        p = self.load([fact(), fact("Other FC")])
        self.assertEqual(p.lookup("EFC", "coach")["status"], "ambiguous")
        self.assertEqual(p.lookup("Example FC", "coach")["status"], "match")

    def test_duplicate_and_bad_inputs(self):
        with self.assertRaises(ValueError):
            self.load([fact(), fact()])
        self.path.write_text('{"schema": 1, "schema": 2}')
        with self.assertRaises(ValueError):
            FactPack.load(self.path)
        self.path.write_bytes(b" " * (MAX_BYTES + 1))
        with self.assertRaises(ValueError):
            FactPack.load(self.path)

    def test_cli_local_receipt(self):
        self.load([fact()])
        output = StringIO()
        with redirect_stdout(output):
            self.assertEqual(main(["fact", "--pack", str(self.path), "--subject", "EFC",
                                   "--relation", "coach"]), 0)
        self.assertEqual(json.loads(output.getvalue())["backend"], "local-fact-pack")
