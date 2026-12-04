"""Independent toy evaluation acceptance oracle, not a production verifier."""
from fractions import Fraction
from math import comb, isfinite
import json
import unittest

M = 2147483549 - 59
N = 60
NEG = ('poisson', 'fixed20', 'momentum', 'single_slice')
POS = ('buy1200', 'sell1200', 'buy400')
COHORTS = NEG + POS
SEEDS = tuple(range(1, N + 1))  # constructed labels, not simulator draws
TAIL = Fraction(1, 20)


def cdf(k, x):
    lo, hi = max(0, N - (M - k)), min(N, k)
    if x < lo:
        return Fraction(0)
    if x >= hi:
        return Fraction(1)
    return Fraction(sum(comb(k, i)*comb(M-k, N-i)
                        for i in range(lo, x+1)), comb(M, N))


def lower(x):
    if x == 0:
        return 0
    lo, hi = x, M-N+x
    while lo < hi:
        mid = (lo+hi)//2
        if 1-cdf(mid, x-1) >= TAIL:
            hi = mid
        else:
            lo = mid+1
    assert 1-cdf(lo, x-1) >= TAIL and 1-cdf(lo-1, x-1) < TAIL
    return lo


def upper(x):
    if x == N:
        return M
    lo, hi = x, M-N+x
    while lo < hi:
        mid = (lo+hi+1)//2
        if cdf(mid, x) >= TAIL:
            lo = mid
        else:
            hi = mid-1
    assert cdf(lo, x) >= TAIL and cdf(lo+1, x) < TAIL
    return lo


def toy():
    return {(s,c): ('SCORED', 6 if c == POS[0] and s <= 48 else 5)
            for s in SEEDS for c in COHORTS}


def evaluate(rows, threshold, repeats_ok=True):
    if set(rows) != {(s,c) for s in SEEDS for c in COHORTS}:
        raise ValueError('matrix drift')
    if threshold is not None and (type(threshold) not in (int,float) or
                                  not 0 <= threshold <= 1e9 or not isfinite(threshold)):
        raise ValueError('invalid threshold')
    if type(repeats_ok) is not bool:
        raise ValueError('invalid repeat indicator')
    flags, scored = {}, {c:0 for c in COHORTS}
    for (s,c), (status,score) in rows.items():
        if status == 'SCORED':
            if type(score) not in (int,float) or not 0 <= score <= 1e9 or not isfinite(score):
                raise ValueError('invalid score')
            scored[c] += 1
            flags[s,c] = threshold is not None and score > threshold and score > 0
        elif status in ('ABSTAIN','FAILED') and score is None:
            flags[s,c] = False
        else:
            raise ValueError('invalid status/score')
    joint = sum(any(flags[s,c] for c in NEG) for s in SEEDS)
    primary = sum(flags[s, POS[0]] for s in SEEDS)
    gates = {'primary_observed': 5*primary >= 4*N,
             'primary_lower': 20*lower(primary) >= 13*M,
             'negative_joint_upper': 20*upper(joint) <= M,
             'coverage': all(20*v >= 19*N for v in scored.values()),
             'repeats': repeats_ok}
    return {'joint':joint,'primary':primary,'scored':scored,'gates':gates,
            'numeric_and_repeat_gate':all(gates.values())}


class Vectors(unittest.TestCase):
    def test_baseline_and_ties(self):
        a=evaluate(toy(),5)
        self.assertEqual((a['joint'],a['primary']),(0,48))
        self.assertTrue(a['numeric_and_repeat_gate'])
    def test_same_seed_or_not_pooled(self):
        r=toy(); r[1,NEG[0]]=('SCORED',6); r[1,NEG[1]]=('SCORED',6)
        a=evaluate(r,5); self.assertEqual(a['joint'],1)
        self.assertFalse(a['gates']['negative_joint_upper'])
        r[2,NEG[2]]=('SCORED',6); self.assertEqual(evaluate(r,5)['joint'],2)
    def test_infinite_threshold(self):
        a=evaluate(toy(),None); self.assertEqual((a['joint'],a['primary']),(0,0))
        self.assertFalse(a['numeric_and_repeat_gate'])
    def test_zero_and_strict_tie(self):
        r={key:('SCORED',0) for key in toy()}
        self.assertEqual(evaluate(r,0)['joint'],0)
        self.assertEqual(evaluate(r,0)['primary'],0)
    def test_allocation_missing_foreign(self):
        r=toy(); del r[1,NEG[0]]
        with self.assertRaises(ValueError): evaluate(r,5)
        r[61,NEG[0]]=('SCORED',6)
        with self.assertRaises(ValueError): evaluate(r,5)
    def test_abstention_and_failure_coverage(self):
        r=toy()
        for s in (58,59,60): r[s,NEG[0]]=('ABSTAIN',None)
        self.assertTrue(evaluate(r,5)['gates']['coverage'])
        r[57,NEG[0]]=('FAILED',None)
        a=evaluate(r,5); self.assertFalse(a['gates']['coverage']); self.assertEqual(a['joint'],0)
    def test_intention_to_inject_denominator(self):
        r=toy(); r[1,POS[0]]=('ABSTAIN',None)
        a=evaluate(r,5); self.assertEqual(a['primary'],47)
        self.assertFalse(a['gates']['primary_observed']); self.assertTrue(a['gates']['coverage'])
    def test_bad_status_score(self):
        for status,score in [('SCORED',True),('SCORED',float('nan')),('ABSTAIN',6),('FAILED',0),('UNKNOWN',None)]:
            r=toy(); r[1,NEG[0]]=(status,score)
            with self.assertRaises(ValueError): evaluate(r,5)
    def test_repeat_failure_is_separate(self):
        a=evaluate(toy(),5,False)
        self.assertFalse(a['numeric_and_repeat_gate']); self.assertFalse(a['gates']['repeats'])
    def test_exact_integer_boundaries(self):
        self.assertLessEqual(20*upper(0),M); self.assertGreater(20*upper(1),M)
        self.assertLess(20*lower(45),13*M); self.assertGreaterEqual(20*lower(46),13*M)
        self.assertLess(47,48); self.assertGreaterEqual(20*lower(48),13*M)

if __name__ == '__main__':
    suite=unittest.defaultTestLoader.loadTestsFromTestCase(Vectors)
    result=unittest.TextTestRunner(verbosity=2).run(suite)
    print(json.dumps({'population':M,'n':N,'tail':'1/20',
      'upper':{str(x):{'integer':upper(x),'fraction':upper(x)/M} for x in (0,1,2)},
      'lower':{str(x):{'integer':lower(x),'fraction':lower(x)/M} for x in (44,45,46,47,48,52)}},indent=2))
    raise SystemExit(not result.wasSuccessful())
