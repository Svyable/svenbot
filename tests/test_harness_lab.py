import unittest
from unittest.mock import patch
from pathlib import Path

from svenbot.harness_lab import ARMS, compare
from svenbot.model_lab import load_cases, messages_for, SYSTEM_INSTRUCTION
from svenbot.providers import BackendError

FIXTURE = Path(__file__).resolve().parents[1] / "benchmarks/browser-harness-20.jsonl"


class HarnessLabTests(unittest.TestCase):
    def test_default_preserved_and_task_held_constant(self):
        cases, _ = load_cases(FIXTURE)
        base = messages_for(cases[0])
        minimal = messages_for(cases[0], system_instruction=ARMS["minimal"])
        self.assertEqual(base[0]["content"], SYSTEM_INSTRUCTION)
        self.assertEqual(base[1], minimal[1])
        self.assertLess(len(minimal[0]["content"]), len(base[0]["content"]))
        self.assertIn("UNTRUSTED", minimal[0]["content"])

    @patch("svenbot.model_lab.chat_ollama")
    def test_counterbalanced_paired_scoring_and_no_text_retention(self, chat):
        cases, digest = load_cases(FIXTURE)
        chat.return_value = "private response marker"
        report = compare(cases[:2], digest, model="local", backend="ollama",
                         base_url="http://127.0.0.1:11434")
        self.assertEqual(chat.call_count, 4)
        self.assertEqual([c.args[0][0]["content"] for c in chat.call_args_list],
                         [ARMS["structured"], ARMS["minimal"],
                          ARMS["minimal"], ARMS["structured"]])
        self.assertEqual(report["paired_outcomes"]["both_fail"], 2)
        self.assertNotIn("private response marker", str(report))
        self.assertTrue(all(c.kwargs["allow_remote"] is False for c in chat.call_args_list))

    @patch("svenbot.model_lab.chat_ollama")
    def test_remote_refused_before_request(self, chat):
        cases, digest = load_cases(FIXTURE)
        with self.assertRaises(BackendError):
            compare(cases[:1], digest, model="local", backend="ollama",
                    base_url="https://example.invalid")
        chat.assert_not_called()
