"""Source-free calibration receipt boundary audit; never run an engine.
Run from project: python docs/repro/calibration_receipt_boundary.py [source-root].
This deliberately isolates seven pinned functions with an Abstain stand-in.
The reference check is NOT production code, an authorization or attestation.
"""
import ast
import copy
from fractions import Fraction
from hashlib import sha256
import json
from math import comb, isfinite
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(sys.argv.pop(1)) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2]
PLAN_SHA256 = '85b8a6f035efe1f1d5484c320ef74b7708574a7e6cd2a26d95b5bc63bc2bcee1'
ADDENDUM_SHA256 = 'fb7d90f01c7e2e5b2ca09644b4e02396c9d4cc371328235ef24e14d41d96bb0c'
PINS = {
    '_size': '9982f236cc0aa13caa8358b724188e3a1fcefb0999e0ac95190deca385f7422c',
    '_probability': '76c7d9ebc8602bfe9f6d2f908bee333e7fb21e617c1ceab8845834def622ecba',
    'maximum_calibration_violation_bound': '91297caadc9084cd74d51192b92b7dad9082fef2efbb1d294ee538fa2695140c',
    '_finite_score': '71803433a6c854335deef9b3f20b819c1981a2e1b4a9f5bbe359360e60fd03d9',
    'calibrate_seed_block_maximum': '406297528847b687c5e8f9316c56d0fe566e7645940fcb7dfa4c6bb50deb4fc5',
    'apply_seed_block_calibration': '06fe9f4dcd80092c9380f2a8302ef406b8a0e1199a889a5d139802cf03eb5411',
    'read_calibration': '82ccc3921e9dbc7507bb94b390388b1b7829b47a0fbf952f29cfd348cd3e4c1a',
}

class Abstain(ValueError):
    pass

ns = dict(Fraction=Fraction, comb=comb, isfinite=isfinite, Abstain=Abstain,
          Path=Path, sha256=sha256, json=json, PLAN_SHA256=PLAN_SHA256,
          ADDENDUM_SHA256=ADDENDUM_SHA256)
for name, pin in PINS.items():
    filename = ('public_recurrence_source_study.py' if name == 'read_calibration'
                else 'public_finite_population_calibration.py')
    source = (ROOT / 'tools' / filename).read_text(encoding='utf-8')
    node = next(n for n in ast.parse(source).body if isinstance(n, ast.FunctionDef) and n.name == name)
    excerpt = ast.get_source_segment(source, node)
    if sha256(excerpt.encode()).hexdigest() != pin:
        raise RuntimeError('Source excerpt pin mismatch: ' + name)
    exec(compile(excerpt, filename, 'exec'), ns)

# Previously spent registered labels, only to preserve matrix shape; scores below are invented.
SEEDS = (1072253816, 1522112574, 2121314038, 1457109295, 973062450, 359277445, 1131317915, 708821017, 452391939, 1384888526, 836028098, 2015541384, 1911245672, 1951581818, 1496946409, 2121111753, 1188168372, 1362830718, 525503365, 262640675, 797802040, 1571561238, 159596161, 410124756, 1836396067, 972049588, 1713725123, 1104433074, 1191288243, 891213991, 28027201, 1531734429, 425630159, 1544140780, 328261761, 612450261, 1247262071, 362145971, 1072248669, 822463568, 748561272, 1732873003, 1857020132, 1517151506, 1077581663, 159546914, 641436859, 429052200, 1664360507, 476305406, 1638585192, 1325245039, 10885308, 38885466, 1376446056, 808009177, 1714699763, 448989519, 1566096302)
COHORTS = ('poisson_noise_null', 'fixed_20s_noise_hard_negative', 'momentum_noise_hard_negative', 'single_large_slice_hard_negative')
BINDING = dict(source_plan_sha256=PLAN_SHA256, execution_addendum_sha256=ADDENDUM_SHA256,
               code_commit='249a5ada396c2ee03289426886987b9e335f9f9a',
               state_model_sha256='1ed233d2170555853589cdb59a329d271b0d65b167b59709d1aea84bab7790f3',
               mark_model_sha256='4ff606ae3e1b79c86f716a1efc54445fd7563e36baed1de15eb6d93f28ff07f6')


def encoded(value):
    return (json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False) + '\n').encode()


def digest(value):
    return sha256(encoded(value)).hexdigest()


def generated(rows):
    return {**ns['calibrate_seed_block_maximum'](rows, seeds=SEEDS, cohorts=COHORTS, population_size=2147483549),
            **BINDING, 'calibration_outcomes_sha256': digest(rows)}


def reference(receipt, rows, receipt_pin, rows_pin):
    if digest(receipt) != receipt_pin or digest(rows) != rows_pin:
        raise ValueError('PIN_MISMATCH')
    expected = generated(rows)
    if encoded(receipt) != encoded(expected):
        raise ValueError('RECOMPUTATION_MISMATCH')
    return expected


class ReceiptBoundary(unittest.TestCase):
    def setUp(self):
        self.rows = [dict(seed=s, cohort=c, phase='calibration', status='SCORED', candidate_score=float(j + 1))
                     for s in SEEDS for j, c in enumerate(COHORTS)]
        self.r = generated(self.rows)

    def legacy(self, receipt):
        with TemporaryDirectory() as d:
            p = Path(d) / 'calibration.json'
            p.write_bytes(encoded(receipt))
            return ns['read_calibration'](p, digest(receipt))

    def strict(self, receipt, rows=None, pin=None, rows_pin=None):
        # Deliberately re-pin each constructed toy to isolate semantic validation.
        # In production the pins MUST come from separate immutable trusted receipts.
        rows = self.rows if rows is None else rows
        return reference(receipt, rows, digest(receipt) if pin is None else pin,
                         digest(rows) if rows_pin is None else rows_pin)

    def drift(self, mutate):
        r = copy.deepcopy(self.r)
        mutate(r)
        self.legacy(r)
        with self.assertRaisesRegex(ValueError, 'RECOMPUTATION_MISMATCH'):
            self.strict(r)

    def test_valid(self):
        self.assertEqual(len(self.rows), 236)
        self.assertEqual(self.r['threshold'], 4)
        self.assertEqual(self.strict(self.r), self.legacy(self.r))

    def test_receipt_pin(self):
        with self.assertRaisesRegex(ValueError, 'PIN_MISMATCH'):
            self.strict(self.r, pin='0' * 64)

    def test_rows_pin(self):
        with self.assertRaisesRegex(ValueError, 'PIN_MISMATCH'):
            self.strict(self.r, rows_pin='0' * 64)

    def test_code(self): self.drift(lambda r: r.update(code_commit='0' * 40))
    def test_model(self): self.drift(lambda r: r.update(state_model_sha256='0' * 64))
    def test_outcomes(self): self.drift(lambda r: r.update(calibration_outcomes_sha256='0' * 64))
    def test_missing_model(self): self.drift(lambda r: r.pop('mark_model_sha256'))
    def test_one_block(self): self.drift(lambda r: r.update(calibration_seed_blocks=1, block_maxima=r['block_maxima'][:1]))
    def test_repeated_block(self): self.drift(lambda r: r.update(block_maxima=[r['block_maxima'][0]] * 59))
    def test_empty_cohorts(self): self.drift(lambda r: r.update(negative_cohorts_per_seed=[]))
    def test_abstention_drift(self): self.drift(lambda r: r['block_maxima'][0].update(unscored_control_cohorts=[COHORTS[0]]))

    def test_missing_row(self):
        with self.assertRaisesRegex(Abstain, 'MATRIX_INCOMPLETE'):
            self.strict(self.r, self.rows[:-1])

    def test_wrong_role(self):
        self.rows[0]['phase'] = 'evaluation'
        with self.assertRaisesRegex(Abstain, 'ROLE_LEAK'):
            self.strict(self.r, self.rows)

    def test_valid_abstention(self):
        self.rows[0]['status'] = 'ABSTAIN'
        r = generated(self.rows)
        self.assertTrue(self.strict(r)['threshold_positive_infinity'])
        self.assertFalse(ns['apply_seed_block_calibration'](r, 100)['target_pattern_flagged'])

    def test_changed_score(self):
        self.rows[0]['candidate_score'] = 5.0
        with self.assertRaisesRegex(ValueError, 'RECOMPUTATION_MISMATCH'):
            self.strict(self.r, self.rows)


if __name__ == '__main__':
    unittest.main(verbosity=2)
