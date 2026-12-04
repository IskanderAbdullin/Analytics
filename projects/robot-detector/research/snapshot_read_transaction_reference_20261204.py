"""Constructed local SQLite snapshot reader for #118; NOT a trusted collector.

Run: python snapshot_read_transaction_reference_20261204.py
No source runs, external authority, execution permission, or market conclusions.
"""
import hashlib
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

SCHEMA = "rd-phase-snapshot-envelope-v1"
BASE = frozenset(("context", "spec", "allocation", "bindings"))
ADDITIONS = (("train.intent",), ("train.receipt", "train.outcome", "model"),
             ("calibration.intent",), ("calibration.receipt", "calibration.outcome", "calibration"),
             ("evaluation.intent",), ("evaluation.receipt", "evaluation.outcome"))
PREFIXES = [BASE]
for group in ADDITIONS:
    PREFIXES.append(PREFIXES[-1].union(group))
SLOTS = PREFIXES[-1]


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True,
                      allow_nan=False).encode("ascii")


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def pin_ok(pin):
    return type(pin) is str and len(pin) == 64 and all(c in "0123456789abcdef" for c in pin)


def manifest(slots):
    return canonical(dict(schema=SCHEMA, context_sha256=sha(slots["context"]),
                          slots={k: sha(v) if v is not None else None for k, v in slots.items()}))


def fixture(stage):
    return {k: k.encode("ascii") if k in PREFIXES[stage] else None for k in SLOTS}


def publish(db, slots):
    """Test-only atomic writer; not a monotone or authenticated publisher."""
    raw = manifest(slots)
    db.execute("BEGIN IMMEDIATE")
    try:
        db.execute("DELETE FROM slots")
        db.executemany("INSERT INTO slots VALUES (?, ?)", slots.items())
        db.execute("UPDATE head SET pin=?, body=? WHERE id=1", (sha(raw), raw))
        db.execute("COMMIT")
    except BaseException:
        db.execute("ROLLBACK")
        raise
    return sha(raw)


def observe(db, *, after_head=None, transactional=True):
    """Retain raw observation; no decision to execute, retry, delete or discard."""
    if transactional:
        db.execute("BEGIN")
    try:
        heads = db.execute("SELECT pin, body FROM head ORDER BY id").fetchall()
        if after_head is not None:
            after_head()
        rows = db.execute("SELECT name, payload FROM slots ORDER BY name").fetchall()
        return heads, rows
    finally:
        if transactional:
            db.execute("ROLLBACK")  # read-only transaction


def verify(observation, *, expected_pin, expected_context):
    """Only local structural byte checks; caller must retain rejected observations."""
    heads, rows = observation
    require(len(heads) == 1, "HEAD_CARDINALITY")
    pin, raw = heads[0]
    require(type(raw) is bytes and pin_ok(expected_pin) and pin == expected_pin
            and sha(raw) == pin, "HEAD_PIN_MISMATCH")
    obj = json.loads(raw.decode("ascii"))
    require(type(obj) is dict and canonical(obj) == raw and
            set(obj) == {"schema", "context_sha256", "slots"} and obj["schema"] == SCHEMA,
            "INVALID_MANIFEST")
    require(pin_ok(expected_context) and obj["context_sha256"] == expected_context,
            "CONTEXT_MISMATCH")
    pins = obj["slots"]
    require(type(pins) is dict and set(pins) == SLOTS and
            all(p is None or pin_ok(p) for p in pins.values()), "INVALID_MANIFEST_SLOTS")
    require(pins["context"] == expected_context, "CONTEXT_SLOT_MISMATCH")
    slots = dict(rows)
    require(len(rows) == len(slots) and set(slots) == SLOTS, "OBSERVED_SLOT_SET_MISMATCH")
    for key, body in slots.items():
        p = pins[key]
        require((body is None and p is None) or
                (type(body) is bytes and p is not None and sha(body) == p),
                "SLOT_PIN_OR_PRESENCE_MISMATCH")
    present = frozenset(k for k, v in slots.items() if v is not None)
    require(present in PREFIXES, "ORPHAN_OR_INCOMPLETE_PREFIX")
    return dict(status="COHERENT_STRUCTURAL_BUNDLE_ONLY", prefix=PREFIXES.index(present),
                snapshot_sha256=pin, latest_head_verified=False,
                external_pin_authority_verified=False, storage_absence_verified=False,
                payload_semantics_verified=False, execution_authorized=False)


class ReaderTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        path = str(Path(self.tmp.name) / "constructed.sqlite")
        self.writer = sqlite3.connect(path, isolation_level=None)
        self.addCleanup(self.writer.close)
        self.assertEqual(self.writer.execute("PRAGMA journal_mode=WAL").fetchone()[0], "wal")
        self.writer.executescript("CREATE TABLE head(id INTEGER PRIMARY KEY CHECK(id=1), pin TEXT, body BLOB);"
                                  "INSERT INTO head VALUES(1,NULL,NULL);"
                                  "CREATE TABLE slots(name TEXT PRIMARY KEY, payload BLOB);")
        self.reader = sqlite3.connect(path, isolation_level=None)
        self.addCleanup(self.reader.close)
        self.reader.execute("PRAGMA query_only=ON")
        self.context = sha(fixture(0)["context"])
        self.old = publish(self.writer, fixture(0))

    def check(self, obs, pin):
        result = verify(obs, expected_pin=pin, expected_context=self.context)
        for flag in ("latest_head_verified", "external_pin_authority_verified", "storage_absence_verified",
                     "payload_semantics_verified", "execution_authorized"):
            self.assertIs(result[flag], False)
        return result

    def test_all_seven_prefixes(self):
        for stage in range(7):
            pin = publish(self.writer, fixture(stage))
            self.assertEqual(self.check(observe(self.reader), pin)["prefix"], stage)

    def test_interleaved_commit_stable_read(self):
        for stage in range(6):
            old = publish(self.writer, fixture(stage))
            new = []
            obs = observe(self.reader, after_head=lambda: new.append(publish(self.writer, fixture(stage+1))))
            self.assertEqual(self.check(obs, old)["prefix"], stage)
            self.assertEqual(self.check(observe(self.reader), new[0])["prefix"], stage+1)
            with self.assertRaisesRegex(ValueError, "HEAD_PIN_MISMATCH"):
                self.check(obs, new[0])

    def test_autocommit_mixed_view_refused(self):
        for stage in range(6):
            old = publish(self.writer, fixture(stage))
            obs = observe(self.reader, transactional=False,
                          after_head=lambda: publish(self.writer, fixture(stage+1)))
            self.assertEqual(obs[0][0][0], old)
            self.assertEqual(dict(obs[1]), fixture(stage+1))
            with self.assertRaisesRegex(ValueError, "SLOT_PIN_OR_PRESENCE_MISMATCH"):
                self.check(obs, old)

    def test_stale_pin_at_start(self):
        publish(self.writer, fixture(1))
        with self.assertRaisesRegex(ValueError, "HEAD_PIN_MISMATCH"):
            self.check(observe(self.reader), self.old)

    def test_explicit_null_not_missing(self):
        for key in sorted(SLOTS - BASE):
            pin = publish(self.writer, fixture(0))
            self.assertIsNone(dict(observe(self.reader)[1])[key])
            self.writer.execute("DELETE FROM slots WHERE name=?", (key,))
            with self.assertRaisesRegex(ValueError, "OBSERVED_SLOT_SET_MISMATCH"):
                self.check(observe(self.reader), pin)

    def test_extra_and_required_missing(self):
        self.writer.execute("INSERT INTO slots VALUES('unknown',NULL)")
        with self.assertRaisesRegex(ValueError, "OBSERVED_SLOT_SET_MISMATCH"):
            self.check(observe(self.reader), self.old)
        for key in sorted(BASE):
            pin = publish(self.writer, fixture(0))
            self.writer.execute("DELETE FROM slots WHERE name=?", (key,))
            with self.assertRaisesRegex(ValueError, "OBSERVED_SLOT_SET_MISMATCH"):
                self.check(observe(self.reader), pin)

    def test_mutated_or_wrong_typed_slot(self):
        for payload in (b"different", "context", None):
            pin = publish(self.writer, fixture(0))
            self.writer.execute("UPDATE slots SET payload=? WHERE name='context'", (payload,))
            with self.assertRaisesRegex(ValueError, "SLOT_PIN_OR_PRESENCE_MISMATCH"):
                self.check(observe(self.reader), pin)

    def test_invalid_manifest_and_context_pin(self):
        self.writer.execute("UPDATE head SET body=? WHERE id=1", (b"changed",))
        with self.assertRaisesRegex(ValueError, "HEAD_PIN_MISMATCH"):
            self.check(observe(self.reader), self.old)
        pin = publish(self.writer, fixture(0))
        with self.assertRaisesRegex(ValueError, "CONTEXT_MISMATCH"):
            verify(observe(self.reader), expected_pin=pin, expected_context="0"*64)

    def test_rebound_orphans_preserved_and_refused(self):
        for key in ("train.outcome", "model", "calibration.intent", "evaluation.receipt"):
            slots = fixture(1)
            slots[key] = b"retained-orphan"
            pin = publish(self.writer, slots)
            obs = observe(self.reader)
            with self.assertRaisesRegex(ValueError, "ORPHAN_OR_INCOMPLETE_PREFIX"):
                self.check(obs, pin)
            self.assertEqual(dict(obs[1])[key], b"retained-orphan")
            self.assertEqual(observe(self.reader), obs)  # verifier did not modify storage

    def test_in_doubt_is_not_authorization(self):
        for stage in (1, 3, 5):
            pin = publish(self.writer, fixture(stage))
            self.assertEqual(self.check(observe(self.reader), pin)["prefix"], stage)


if __name__ == "__main__":
    unittest.main(verbosity=2)
