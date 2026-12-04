"""Source-free #118 reference: successive envelope pins, not a collector or CAS.

Run this standalone file with Python 3.11+. All fixtures are constructed; the
caller still needs authenticated anchors, actual artifact/semantic validation,
coherent storage, durable intent and process/role isolation. No execution allowed.
"""
import hashlib
import json
import unittest

SCHEMA = "rd-phase-snapshot-envelope-v1"
BASE = frozenset(("context", "spec", "allocation", "bindings"))
ADDITIONS = (
    ("train.intent",),
    ("train.receipt", "train.outcome", "model"),
    ("calibration.intent",),
    ("calibration.receipt", "calibration.outcome", "calibration"),
    ("evaluation.intent",),
    ("evaluation.receipt", "evaluation.outcome"),
)
PREFIXES = [BASE]
for added in ADDITIONS:
    PREFIXES.append(PREFIXES[-1].union(added))
SLOTS = PREFIXES[-1]


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"),
                      ensure_ascii=True, allow_nan=False).encode("ascii")


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def hexpin(value):
    return type(value) is str and len(value) == 64 and all(
        c in "0123456789abcdef" for c in value)


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def inspect(raw, trusted_pin):
    """Check only canonical manifest bytes and exact prefix presence, not payloads."""
    require(type(raw) is bytes and hexpin(trusted_pin) and sha(raw) == trusted_pin,
            "SNAPSHOT_PIN_MISMATCH")
    obj = json.loads(raw.decode("ascii"))
    require(type(obj) is dict and canonical(obj) == raw and
            set(obj) == {"schema", "context_sha256", "slots"} and
            obj["schema"] == SCHEMA, "INVALID_ENVELOPE")
    slots = obj["slots"]
    require(type(slots) is dict and set(slots) == SLOTS and
            all(v is None or hexpin(v) for v in slots.values()), "INVALID_SLOT_SET")
    require(hexpin(obj["context_sha256"]) and slots["context"] == obj["context_sha256"],
            "INVALID_CONTEXT_PIN")
    present = frozenset(k for k, v in slots.items() if v is not None)
    require(present in PREFIXES, "ORPHAN_OR_INCOMPLETE_PREFIX")
    return obj["context_sha256"], slots, PREFIXES.index(present)


def compare(current, candidate, *, current_pin, candidate_pin, expected_predecessor):
    """Classify an observed candidate against the already anchored current head.

    ADJACENT is only a structural reference verdict, not permission to append or
    start a phase. The expected predecessor and current head would have to be
    checked atomically by an external trusted anchor, not by this function.
    """
    result = {"execution_authorized": False, "external_anchor_verified": False,
              "storage_coherence_verified": False, "payloads_verified": False}
    try:
        cx, cs, ci = inspect(current, current_pin)
        nx, ns, ni = inspect(candidate, candidate_pin)
    except (ValueError, TypeError, UnicodeError, RecursionError) as exc:
        return {**result, "status": "QUARANTINE_INVALID_OBSERVATION", "reason": str(exc)}
    if cx != nx:
        status = "QUARANTINE_CONTEXT_DRIFT"
    elif candidate_pin == current_pin:
        status = "EXACT_REREAD"
    elif expected_predecessor != current_pin:
        status = "QUARANTINE_STALE_PREDECESSOR"
    elif ni < ci:
        status = "QUARANTINE_ROLLBACK"
    elif any(ns[k] != v for k, v in cs.items() if v is not None):
        status = "QUARANTINE_SLOT_REWRITE"
    elif ni > ci + 1:
        status = "QUARANTINE_SKIPPED_BOUNDARY"
    elif ni == ci + 1:
        status = "ADJACENT_STRUCTURAL_ONLY"
    else:
        status = "QUARANTINE_UNEXPLAINED_CHANGE"
    return {**result, "status": status, "prior_prefix": ci, "observed_prefix": ni}


def fixture(stage, *, context="example", replacements=None, add_or_remove=None):
    slots = {k: sha((context + ":" + k).encode("ascii")) if k in PREFIXES[stage]
             else None for k in SLOTS}
    slots.update(replacements or {})
    if add_or_remove is not None:
        slots.pop(add_or_remove)
    return canonical({"schema": SCHEMA, "context_sha256": sha((context + ":context").encode()),
                      "slots": slots})


class ReferenceTests(unittest.TestCase):
    def verdict(self, old, new, **kwargs):
        args = dict(current_pin=sha(old), candidate_pin=sha(new), expected_predecessor=sha(old))
        args.update(kwargs)
        result = compare(old, new, **args)
        for flag in ("execution_authorized", "external_anchor_verified",
                     "storage_coherence_verified", "payloads_verified"):
            self.assertIs(result[flag], False)
        return result["status"]

    def test_all_49_ordered_prefix_pairs(self):
        counts = {}
        for i in range(7):
            for j in range(7):
                expected = ("EXACT_REREAD" if i == j else "QUARANTINE_ROLLBACK" if j < i
                            else "ADJACENT_STRUCTURAL_ONLY" if j == i + 1
                            else "QUARANTINE_SKIPPED_BOUNDARY")
                got = self.verdict(fixture(i), fixture(j))
                self.assertEqual(got, expected, (i, j))
                counts[got] = counts.get(got, 0) + 1
        self.assertEqual(counts, {"EXACT_REREAD": 7, "QUARANTINE_ROLLBACK": 21,
                                 "ADJACENT_STRUCTURAL_ONLY": 6,
                                 "QUARANTINE_SKIPPED_BOUNDARY": 15})
        print("49 prefix pairs:", counts)

    def test_every_prior_slot_rewrite(self):
        cases = 0
        for i in range(7):
            for key in PREFIXES[i] - {"context"}:
                for j in {i, min(i + 1, 6)}:
                    new = fixture(j, replacements={key: sha(b"different bytes")})
                    self.assertEqual(self.verdict(fixture(i), new), "QUARANTINE_SLOT_REWRITE")
                    cases += 1
        print("Previously present non-context slot rewrites:", cases)

    def test_competing_successors_and_reread(self):
        before, first = fixture(1), fixture(2)
        second = fixture(2, replacements={k: sha(("alternate:" + k).encode())
                                          for k in ADDITIONS[1]})
        # Both separately pass the narrow structural transition from the same head.
        for candidate in (first, second):
            self.assertEqual(self.verdict(before, candidate), "ADJACENT_STRUCTURAL_ONLY")
        # Model an externally advanced head; do not simulate a durable atomic CAS.
        self.assertEqual(self.verdict(first, second, expected_predecessor=sha(before)),
                         "QUARANTINE_STALE_PREDECESSOR")
        self.assertEqual(self.verdict(first, first, expected_predecessor=sha(before)),
                         "EXACT_REREAD")
        self.assertEqual(self.verdict(first, second), "QUARANTINE_SLOT_REWRITE")

    def test_orphan_and_in_doubt_are_not_a_retry_signal(self):
        before = fixture(0)
        intent = fixture(1)
        orphan = fixture(1, replacements={"train.outcome": sha(b"retained orphan")})
        self.assertEqual(self.verdict(before, intent), "ADJACENT_STRUCTURAL_ONLY")
        self.assertEqual(self.verdict(intent, before), "QUARANTINE_ROLLBACK")
        self.assertEqual(self.verdict(intent, orphan), "QUARANTINE_INVALID_OBSERVATION")
        self.assertEqual(self.verdict(intent, fixture(3)), "QUARANTINE_SKIPPED_BOUNDARY")

    def test_absent_is_not_omitted_and_required_is_not_optional(self):
        for key in SLOTS:
            self.assertEqual(self.verdict(fixture(0), fixture(0, add_or_remove=key)),
                             "QUARANTINE_INVALID_OBSERVATION")
        for key in BASE:
            self.assertEqual(self.verdict(fixture(0), fixture(0, replacements={key: None})),
                             "QUARANTINE_INVALID_OBSERVATION")

    def test_pin_context_and_canonicality(self):
        old = fixture(0)
        self.assertEqual(self.verdict(old, fixture(0, context="other")), "QUARANTINE_CONTEXT_DRIFT")
        self.assertEqual(self.verdict(old, fixture(1), candidate_pin="0" * 64),
                         "QUARANTINE_INVALID_OBSERVATION")
        self.assertEqual(self.verdict(old, fixture(1), current_pin="0" * 64),
                         "QUARANTINE_INVALID_OBSERVATION")
        self.assertEqual(self.verdict(old, fixture(1), expected_predecessor="0" * 64),
                         "QUARANTINE_STALE_PREDECESSOR")
        self.assertEqual(self.verdict(old, fixture(1) + b"\n"), "QUARANTINE_INVALID_OBSERVATION")
        self.assertEqual(self.verdict(old, fixture(0, replacements={"model": "not-a-pin"})),
                         "QUARANTINE_INVALID_OBSERVATION")
        duplicate = old.replace(b'"schema":', b'"schema":"duplicate","schema":', 1)
        self.assertEqual(self.verdict(old, duplicate), "QUARANTINE_INVALID_OBSERVATION")


if __name__ == "__main__":
    unittest.main(verbosity=2)
