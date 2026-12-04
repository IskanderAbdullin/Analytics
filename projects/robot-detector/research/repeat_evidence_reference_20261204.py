"""Source-free #118 reference, not production integration or execution attestation."""
import hashlib
import json
import math
import re
import unittest
from copy import deepcopy


def canonical(obj):
    return json.dumps(obj, sort_keys=True, separators=(',', ':'), ensure_ascii=True,
                      allow_nan=False).encode('ascii')


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def hex64(x):
    return type(x) is str and re.fullmatch(r'[0-9a-f]{64}', x) is not None


def load(raw, pin, schema, fields):
    require(type(raw) is bytes and hex64(pin) and digest(raw) == pin, 'PIN_MISMATCH')
    try:
        obj = json.loads(raw.decode('ascii'))
        require(type(obj) is dict and canonical(obj) == raw, 'NONCANONICAL')
    except (ValueError, UnicodeError, TypeError, OverflowError, RecursionError) as exc:
        raise ValueError('INVALID_CANONICAL_BYTES') from exc
    require(set(obj) == set(fields) | {'schema'} and obj['schema'] == schema, 'SCHEMA_MISMATCH')
    return obj


def label(x):
    return type(x) is str and re.fullmatch(r'[A-Za-z0-9_.-]{1,128}', x) is not None


def score_ok(status, score):
    return ((status == 'SCORED' and type(score) in (int, float) and 0 <= score <= 1e9
             and math.isfinite(score)) or (status in ('ABSTAIN', 'FAILED') and score is None))


ANCHORS = {'context_sha256', 'model_sha256', 'snapshot_sha256', 'spec_sha256',
           'calibration_outcome_sha256'}
DIGESTS = ('capture_sha256', 'configuration_sha256', 'public_score_sha256')
EVIDENCE_ROW = {'original_world_id', 'attempt_id', 'seed', 'cohort', 'status',
                'candidate_score', *DIGESTS}


def evidence_rows(obj, expected, seed, *, original=None):
    rows = obj['rows']
    require(type(rows) is list and len(rows) == len(expected), 'REPEAT_MATRIX_INCOMPLETE')
    found, attempts = {}, set()
    for row in rows:
        require(type(row) is dict and set(row) == EVIDENCE_ROW, 'EVIDENCE_ROW_SCHEMA')
        wid, aid, cohort = row['original_world_id'], row['attempt_id'], row['cohort']
        require(label(wid) and wid in expected and wid not in found and label(aid)
                and aid not in attempts and type(row['seed']) is int and row['seed'] == seed
                and type(cohort) is str and cohort == expected[wid]['cohort'], 'REPEAT_PAIR_MISMATCH')
        require(score_ok(row['status'], row['candidate_score']), 'INVALID_STATUS_SCORE')
        require(all(row[k] is None or hex64(row[k]) for k in DIGESTS), 'INVALID_EVIDENCE_DIGEST')
        if row['status'] == 'SCORED':
            require(all(hex64(row[k]) for k in DIGESTS), 'MISSING_SCORED_DIGEST')
        else:
            require(row['public_score_sha256'] is None, 'UNSCORED_HAS_SCORE_DIGEST')
        if original is None:
            require(canonical([row['status'], row['candidate_score']]) ==
                    canonical([expected[wid]['status'], expected[wid]['candidate_score']]),
                    'ORIGINAL_OUTCOME_MISMATCH')
        found[wid] = row
        attempts.add(aid)
    return found, attempts


def compare_repeats(spec_raw, cal_raw, original_raw, repeat_raw, *, pins):
    """All pins must be supplied by a trusted caller; this does not create that trust.

    The v1 calibration outcome has no capture/configuration/full-score digest fields.
    Bind separately pinned prospective evidence to exact canonical outcome rows.
    A fresh attempt ID is only a declared label, not proof that a rerun happened.
    """
    require(type(pins) is dict and set(pins) == ANCHORS | {'original_evidence_sha256',
            'repeat_evidence_sha256'} and all(hex64(v) for v in pins.values()), 'INVALID_PINS')
    spec = load(spec_raw, pins['spec_sha256'], 'rd-seed-block-calibration-spec-v1',
                {'population_size', 'seeds', 'negative_cohorts', 'alpha', 'delta'})
    seeds, cohorts = spec['seeds'], spec['negative_cohorts']
    require(type(seeds) is list and len(seeds) == 59 and all(type(s) is int and 0 < s < 2**31 for s in seeds)
            and len(set(seeds)) == 59 and type(cohorts) is list and len(cohorts) == 4
            and all(label(c) for c in cohorts) and len(set(cohorts)) == 4, 'REGISTERED_MATRIX_MISMATCH')
    cal = load(cal_raw, pins['calibration_outcome_sha256'], 'rd-seed-block-calibration-outcomes-v1',
               {'context_sha256', 'model_sha256', 'rows'})
    require(all(cal[k] == pins[k] for k in ('context_sha256', 'model_sha256')), 'CALIBRATION_IDENTITY_MISMATCH')
    rows = cal['rows']
    require(type(rows) is list and len(rows) == 236, 'CALIBRATION_MATRIX_INCOMPLETE')
    seen, ids, expected = set(), set(), {}
    for row in rows:
        require(type(row) is dict and set(row) == {'world_id','phase','seed','cohort','status','candidate_score'},
                'CALIBRATION_ROW_SCHEMA')
        wid, s, c = row['world_id'], row['seed'], row['cohort']
        require(label(wid) and wid not in ids and type(s) is int and s in seeds and type(c) is str and c in cohorts
                and (s,c) not in seen and row['phase'] == 'calibration'
                and score_ok(row['status'], row['candidate_score']), 'CALIBRATION_ROW_MISMATCH')
        seen.add((s,c)); ids.add(wid)
        if s == seeds[0]:
            expected[wid] = row
    require(len(expected) == 4, 'FIRST_REGISTERED_SEED_MISSING')
    orig = load(original_raw, pins['original_evidence_sha256'], 'rd-repeat-original-evidence-reference-v1', ANCHORS | {'rows'})
    repeat = load(repeat_raw, pins['repeat_evidence_sha256'], 'rd-repeat-dependent-evidence-reference-v1',
                  ANCHORS | {'original_evidence_sha256','rows'})
    require(all(obj[k] == pins[k] for obj in (orig,repeat) for k in ANCHORS)
            and repeat['original_evidence_sha256'] == pins['original_evidence_sha256'], 'EVIDENCE_ANCHOR_MISMATCH')
    a, ai = evidence_rows(orig, expected, seeds[0]); b, bi = evidence_rows(repeat, expected, seeds[0], original=a)
    require(not ai & bi, 'ATTEMPT_LABEL_REUSED')
    results = []
    for wid in sorted(expected):
        x,y = a[wid],b[wid]
        checks = {k: x[k] is not None and x[k] == y[k] for k in DIGESTS}
        checks['both_scored'] = x['status'] == y['status'] == 'SCORED'
        checks['candidate_score_equal'] = canonical(x['candidate_score']) == canonical(y['candidate_score'])
        results.append({'original_world_id':wid, 'cohort':x['cohort'], 'checks':checks,
                        'strict_pass':all(checks.values())})
    return {'pairs':results, 'strict_declared_repeat_gate_passed':all(r['strict_pass'] for r in results),
            'additional_independent_trials':0, 'actual_repeat_execution_attested':False,
            'capture_configuration_score_generation_attested':False, 'external_authority_attested':False,
            'evaluation_study_gate_verified':False, 'execution_authorized':False}


class Vectors(unittest.TestCase):
    def setUp(self):
        # Synthetic labels only. The first registered seed is intentionally not the minimum.
        seeds = [59] + list(range(1,59)); cohorts = ['poisson','fixed20','momentum','single_slice']
        self.spec = dict(schema='rd-seed-block-calibration-spec-v1', population_size=2147483549,
                         seeds=seeds, negative_cohorts=cohorts, alpha={'numerator':1,'denominator':20},
                         delta={'numerator':1,'denominator':20})
        self.cal = dict(schema='rd-seed-block-calibration-outcomes-v1', context_sha256='a'*64,
                        model_sha256='b'*64, rows=[dict(world_id=f'w{s}-{c}', phase='calibration',
                        seed=s, cohort=c, status='SCORED', candidate_score=5.0) for s in seeds for c in cohorts])
        self.anchors = dict(context_sha256='a'*64, model_sha256='b'*64, snapshot_sha256='c'*64,
                            spec_sha256=digest(canonical(self.spec)), calibration_outcome_sha256=digest(canonical(self.cal)))
        rows = [dict(original_world_id=f'w59-{c}', attempt_id=f'original-{c}', seed=59, cohort=c,
                     status='SCORED', candidate_score=5.0, capture_sha256=digest(c.encode()),
                     configuration_sha256='d'*64, public_score_sha256='e'*64) for c in cohorts]
        self.orig = dict(schema='rd-repeat-original-evidence-reference-v1', **self.anchors, rows=rows)
        self.repeat = dict(schema='rd-repeat-dependent-evidence-reference-v1', **self.anchors,
                           original_evidence_sha256=digest(canonical(self.orig)), rows=deepcopy(rows))
        for r in self.repeat['rows']: r['attempt_id'] = 'repeat-' + r['cohort']

    def bind(self):
        # Only toy fixture construction; a real verifier must NEVER mint its own trusted pins.
        self.anchors.update(spec_sha256=digest(canonical(self.spec)), calibration_outcome_sha256=digest(canonical(self.cal)))
        self.orig.update(self.anchors); self.repeat.update(self.anchors)
        self.repeat['original_evidence_sha256'] = digest(canonical(self.orig))
        return {**self.anchors, 'original_evidence_sha256':digest(canonical(self.orig)),
                'repeat_evidence_sha256':digest(canonical(self.repeat))}

    def verify(self, pins=None):
        if pins is None: pins = self.bind()
        return compare_repeats(canonical(self.spec),canonical(self.cal),canonical(self.orig),canonical(self.repeat),pins=pins)

    def test_valid_and_no_authority(self):
        out=self.verify(); self.assertTrue(out['strict_declared_repeat_gate_passed'])
        self.assertEqual(out['additional_independent_trials'],0)
        for k in ('actual_repeat_execution_attested','capture_configuration_score_generation_attested',
                  'external_authority_attested','evaluation_study_gate_verified','execution_authorized'):
            self.assertIs(out[k],False)

    def test_permutation(self):
        a=self.verify(); self.orig['rows'].reverse(); self.repeat['rows'].reverse(); self.cal['rows'].reverse()
        self.assertEqual(a,self.verify())

    def test_abstain_same_capture_is_not_pass(self):
        self.cal['rows'][1].update(status='ABSTAIN',candidate_score=None)
        for obj in (self.orig,self.repeat): obj['rows'][1].update(status='ABSTAIN',candidate_score=None,public_score_sha256=None)
        out=self.verify(); self.assertFalse(out['strict_declared_repeat_gate_passed'])
        self.assertEqual(sum(r['strict_pass'] for r in out['pairs']),3)

    def test_missing_repeat(self):
        self.repeat['rows'].pop()
        with self.assertRaisesRegex(ValueError,'REPEAT_MATRIX_INCOMPLETE'): self.verify()

    def test_duplicated_repeat(self):
        self.repeat['rows'][1]=deepcopy(self.repeat['rows'][0])
        with self.assertRaisesRegex(ValueError,'REPEAT_PAIR_MISMATCH'): self.verify()

    def test_swapped_cohort(self):
        self.repeat['rows'][0]['cohort']='fixed20'
        with self.assertRaisesRegex(ValueError,'REPEAT_PAIR_MISMATCH'): self.verify()

    def test_wrong_seed_not_minimum(self):
        self.repeat['rows'][0]['seed']=1
        with self.assertRaisesRegex(ValueError,'REPEAT_PAIR_MISMATCH'): self.verify()

    def test_wrong_original_outcome(self):
        self.orig['rows'][0]['candidate_score']=6.0
        with self.assertRaisesRegex(ValueError,'ORIGINAL_OUTCOME_MISMATCH'): self.verify()

    def test_reused_attempt_label(self):
        self.repeat['rows'][0]['attempt_id']=self.orig['rows'][0]['attempt_id']
        with self.assertRaisesRegex(ValueError,'ATTEMPT_LABEL_REUSED'): self.verify()

    def test_wrong_digest_values_are_negative(self):
        for key in DIGESTS:
            with self.subTest(key=key):
                old=self.repeat['rows'][0][key]; self.repeat['rows'][0][key]='f'*64
                self.assertFalse(self.verify()['strict_declared_repeat_gate_passed']); self.repeat['rows'][0][key]=old

    def test_score_inconsistent_with_matching_digest(self):
        self.repeat['rows'][0]['candidate_score']=6.0
        self.assertFalse(self.verify()['strict_declared_repeat_gate_passed'])

    def test_null_scored_digest_refused(self):
        self.repeat['rows'][0]['capture_sha256']=None
        with self.assertRaisesRegex(ValueError,'MISSING_SCORED_DIGEST'): self.verify()

    def test_non_hex_digest_refused(self):
        self.repeat['rows'][0]['capture_sha256']='z'*64
        with self.assertRaisesRegex(ValueError,'INVALID_EVIDENCE_DIGEST'): self.verify()

    def test_external_pin_mismatch(self):
        pins=self.bind(); self.repeat['rows'][0]['attempt_id']='altered'
        with self.assertRaisesRegex(ValueError,'PIN_MISMATCH'): self.verify(pins)

    def test_re_pinned_wrong_context(self):
        pins=self.bind(); self.repeat['context_sha256']='f'*64; pins['repeat_evidence_sha256']=digest(canonical(self.repeat))
        with self.assertRaisesRegex(ValueError,'EVIDENCE_ANCHOR_MISMATCH'): self.verify(pins)

    def test_re_pinned_wrong_original_anchor(self):
        pins=self.bind(); self.repeat['original_evidence_sha256']='f'*64; pins['repeat_evidence_sha256']=digest(canonical(self.repeat))
        with self.assertRaisesRegex(ValueError,'EVIDENCE_ANCHOR_MISMATCH'): self.verify(pins)

    def test_missing_calibration_row(self):
        self.cal['rows'].pop()
        with self.assertRaisesRegex(ValueError,'CALIBRATION_MATRIX_INCOMPLETE'): self.verify()


if __name__ == '__main__':
    unittest.main(verbosity=2)
