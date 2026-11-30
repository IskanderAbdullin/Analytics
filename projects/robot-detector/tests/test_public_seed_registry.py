"""Spent subsets remain dependent; a smaller replay is never a new holdout."""
import json
from pathlib import Path
import tempfile
import unittest

from tools.research_seed_registry import read_ledger, assess_proposed_seeds


class SeedReplayTests(unittest.TestCase):
    def ledger(self, seeds, classification="non_independent_development_replay"):
        return {
            "schema_version": "market-robot-detector-seed-ledger-v1",
            "studies": [{"id": "parent", "kind": "genuine_abides", "phase": "evaluated",
                         "seeds": [3301, 3302]}],
            "replays": [{"study_id": "subset", "canonical_study_id": "parent",
                         "seeds": seeds, "classification": classification}],
        }

    def read(self, value):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "ledger.json"; path.write_text(json.dumps(value))
            return read_ledger(path)

    def test_nonempty_spent_subset_remains_replay(self):
        value = self.read(self.ledger([3301]))
        status = assess_proposed_seeds(value, [3301])
        self.assertEqual(status["known_spent_overlap"], [{"seed": 3301, "spent_study": "parent"}])
        self.assertFalse(status["eligible_for_claim_of_fresh_blind_test"])

    def test_full_parent_replay_remains_accepted(self):
        self.read(self.ledger([3301, 3302]))

    def test_replay_cannot_smuggle_in_new_seeds(self):
        with self.assertRaisesRegex(ValueError, "outside"):
            self.read(self.ledger([3301, 9999]))

    def test_subset_cannot_be_called_independent(self):
        with self.assertRaisesRegex(ValueError, "falsely independent"):
            self.read(self.ledger([3301], "independent_holdout"))

    def test_empty_or_repeated_replay_seed_list_rejected(self):
        for seeds in ([], [3301, 3301], [True]):
            with self.assertRaises(ValueError):
                self.read(self.ledger(seeds))


if __name__ == "__main__":
    unittest.main()
