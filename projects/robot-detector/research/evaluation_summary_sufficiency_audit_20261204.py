"""Source-free #118 audit of actual row verifier global-summary sufficiency.

Constructed labels only. No source acquisition, seeds, or release authority.
Place next to the exact pinned public_abides_evaluation_verification.py.
"""
from copy import deepcopy
from hashlib import sha1, sha256
from math import comb
from pathlib import Path
import json
import sys
import unittest
import public_abides_evaluation_verification as verifier

BLOB = 'b70bc11bfa09c07cf233bd1224467c4a9acacc24'
NEG = ('poisson', 'fixed20', 'momentum', 'single_slice')
POS = ('buy1200', 'sell1200', 'buy400')
COHORTS = NEG + POS
SEEDS = tuple(range(1, 61))  # constructed labels, not sampled seeds
M = 2147483549 - 59
PINS = dict(context_pin='a'*64, model_pin='b'*64, calibration_pin='c'*64)
CAL = dict(block_maxima=[dict(positive_infinity=False, score=5.0) for _ in range(59)],
           threshold_positive_infinity=False, threshold=5.0)
WORLDS = [dict(world_id=f'constructed-{s}-{c}', seed_block=s, cohort=c, role='evaluation')
          for s in SEEDS for c in COHORTS]
ARGS = dict(**PINS, allocation=dict(worlds=WORLDS), calibration=CAL)


def canonical(obj):
    return json.dumps(obj, sort_keys=True, separators=(',', ':'), ensure_ascii=True,
                      allow_nan=False).encode('ascii')


def baseline():
    return {(s,c): ('SCORED', 6 if c == POS[0] and s <= 48 else 5)
            for s in SEEDS for c in COHORTS}


def independent_decision(score):
    # Deliberately not using verifier._decision. All 59 maxima are exactly 5.
    numerator = 60 if score <= 5 else 1
    return dict(candidate_score=float(score), target_pattern_flagged=score > 5 and score > 0,
                upper_rank_numerator=numerator, upper_rank_denominator=60,
                upper_rank_value=numerator/60, decision_scope='REGISTERED_TARGET45S_SIMULATOR_ASSAY',
                rank_is_real_market_probability=False)


def artifact(matrix):
    rows = []
    for (seed,cohort),(status,score) in matrix.items():
        rows.append(dict(world_id=f'constructed-{seed}-{cohort}', phase='evaluation', seed=seed,
                         cohort=cohort, status=status, candidate_score=score,
                         decision=independent_decision(score) if status == 'SCORED' else None))
    return dict(schema='rd-seed-block-evaluation-outcomes-v1', context_sha256=PINS['context_pin'],
                model_sha256=PINS['model_pin'], calibration_sha256=PINS['calibration_pin'], rows=rows)


def check(obj):
    return verifier._verify_rows(canonical(obj), **ARGS)


def independent_gates(matrix):
    assert set(matrix) == {(s,c) for s in SEEDS for c in COHORTS}
    flags = {k for k,(status,score) in matrix.items() if status == 'SCORED' and score > 5}
    per_cohort = {c: sum((s,c) in flags for s in SEEDS) for c in COHORTS}
    coverage = {c: sum(matrix[s,c][0] == 'SCORED' for s in SEEDS) for c in COHORTS}
    joint = len({s for s,c in flags if c in NEG})
    primary = per_cohort[POS[0]]
    return dict(negative_joint=joint, primary=primary, flags_by_cohort=per_cohort,
                scored_by_cohort=coverage, numeric_gate=(joint == 0 and primary >= 48
                and min(coverage.values()) >= 57))


def cdf(k,x):
    return sum(comb(k,i)*comb(M-k,60-i) for i in range(max(0,60-(M-k)),min(x,60,k)+1))


class Audit(unittest.TestCase):
    def compare(self, a, b):
        a_summary, b_summary = check(artifact(a)), check(artifact(b))
        self.assertEqual(a_summary,b_summary)
        self.assertTrue(a_summary['evaluation_decisions_verified'])
        self.assertFalse(a_summary['evaluation_score_generation_verified'])
        self.assertFalse(a_summary['evaluation_study_gate_verified'])
        return a_summary, independent_gates(a), independent_gates(b)

    def test_exact_reference_blob(self):
        raw = Path(verifier.__file__).read_bytes()
        self.assertEqual(sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest(), BLOB)
        print('verifier SHA256', sha256(raw).hexdigest())

    def test_numeric_gate_reduction(self):
        # Exact finite population tails at acceptance boundaries. Monotonicity
        # in observed count makes the zero-alarm and 48-primary reductions valid.
        den = comb(M,60)
        k = M//20
        self.assertEqual(M%20,10)
        self.assertLess(20*cdf(k+1,0),den)
        self.assertGreaterEqual(20*cdf(k+1,1),den)
        # At 48 positives, the one-sided lower endpoint exceeds 0.65.
        k65 = (13*M+19)//20
        self.assertLess(20*(den-cdf(k65-1,47)),den)
        self.assertEqual((48*5,57*20),(60*4,60*19))

    def test_flag_relocation(self):
        a=baseline(); b=deepcopy(a)
        b[48,POS[0]]=('SCORED',5); b[48,NEG[0]]=('SCORED',6)
        summary,ga,gb=self.compare(a,b)
        self.assertEqual(summary['evaluation_flagged'],48)
        self.assertEqual((ga['negative_joint'],ga['primary'],gb['negative_joint'],gb['primary']),(0,48,1,47))
        self.assertTrue(ga['numeric_gate']); self.assertFalse(gb['numeric_gate'])
        print('flag relocation:',summary,ga,gb)

    def test_abstention_relocation(self):
        a=baseline(); b=baseline()
        for c in NEG: a[60,c]=('ABSTAIN',None)
        for s in (57,58,59,60): b[s,NEG[0]]=('ABSTAIN',None)
        summary,ga,gb=self.compare(a,b)
        self.assertEqual((summary['evaluation_scored'],summary['evaluation_abstained']),(416,4))
        self.assertEqual((min(ga['scored_by_cohort'].values()),min(gb['scored_by_cohort'].values())),(59,56))
        self.assertTrue(ga['numeric_gate']); self.assertFalse(gb['numeric_gate'])
        print('abstention relocation:',summary,ga,gb)

    def test_negative_block_relocation(self):
        a=baseline(); b=baseline()
        a[1,NEG[0]]=a[1,NEG[1]]=('SCORED',6)
        b[1,NEG[0]]=b[2,NEG[1]]=('SCORED',6)
        summary,ga,gb=self.compare(a,b)
        self.assertEqual(summary['evaluation_flagged'],50)
        self.assertEqual(ga['flags_by_cohort'],gb['flags_by_cohort'])
        self.assertEqual((ga['negative_joint'],gb['negative_joint']),(1,2))
        print('negative block relocation:',summary,ga,gb)

    def test_permutation_and_tie_controls(self):
        obj=artifact(baseline()); expected=check(obj)
        obj['rows'].reverse()
        self.assertEqual(check(obj),expected)
        zero=baseline(); zero[1,POS[0]]=('SCORED',0)
        self.assertEqual(check(artifact(zero))['evaluation_flagged'],47)
        self.assertFalse(independent_gates(zero)['numeric_gate'])

    def test_tampered_decision(self):
        obj=artifact(baseline()); obj['rows'][0]['decision']['target_pattern_flagged']=True
        with self.assertRaisesRegex(ValueError,'EVALUATION_DECISION_RECOMPUTATION_MISMATCH'):
            check(obj)

    def test_missing_row(self):
        obj=artifact(baseline()); obj['rows'].pop()
        with self.assertRaisesRegex(ValueError,'EVALUATION_OUTCOME_MATRIX_INCOMPLETE'):
            check(obj)

if __name__ == '__main__':
    print('Python',sys.version.split()[0]); unittest.main(verbosity=2)
