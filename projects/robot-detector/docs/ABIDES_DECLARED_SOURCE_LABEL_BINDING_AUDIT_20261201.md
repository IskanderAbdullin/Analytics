# ABIDES public declared-source label binding — independent source-free audit

2026-12-01; [issue #108](https://github.com/IskanderAbdullin/Analytics/issues/108), parent #97, related #103/#104. Original branch HEAD `dc9e138128cd361777c3e3e9140d3022f0754ab1`. No original-source simulations, new seeds, raw data, trade requests, or physical-owner claims. This is an engineering validity assessment, not an independent scientific release.

## Prior freeze and executed evidence

Before execution, the source-free counterexample and controls were registered in the authorized private run archive. Hypothesis: the same declared screen run can be represented by different case labels when the projected windows differ. The baseline positive control is the existing exact zero-count LL example (0.625, 0.75, 0.5 rates; delta -3/8). Negative controls: identical declared outer labels should fail, valid labels should score, different aliases of one screen run should fail. No choice of thresholds, new data, or seed selection.

Local Python 3.13.5, isolated five-file source reconstruction; all Git blob hashes verified with git hash-object against the immutable GitHub HEAD:

| Module | Original blob |
|---|---|
| public_abides_epoch_ns_clock.py | c8d169d9e7a5dc842ee192e60bded03ecb32ae25 |
| public_abides_sparse_l2_screen.py | e29df02d16c44ea7dd92b624819ead98e7271148 |
| public_abides_full_window_exposure.py | 9da9566fbe635aeafa955e62902d00853b300d48 |
| public_abides_m0_m1v4_ll.py | 300c90989cc8114a9e0c7ee3b213ecf1a377dfd2 |
| public_intensity_rescaling.py | 899ed4aa9795ccdee0e7f646c53c514e162d4b60 |

Direct git clone was unavailable due DNS in the isolated environment; fetched through GitHub connector, not a complete checkout. No external source was fetched. Local audit script SHA256 0e2b81872691780f28f7abc5c01e67aff4d81149b25e715305188e3b87fb655d.

Executed original code output:

```text
1 baseline distinct original declarations: SCORED; rates 0.625 0.75 0.5 zero_delta -0.375
2 duplicate outer label fit: ABSTAIN REPLAY_OR_DEPENDENT_ABIDES_ORIGINAL_TRAINING_SOURCE
3 duplicate outer label heldout: ABSTAIN TRAIN_EVALUATION_SOURCE_OR_REPLAY_OVERLAP
4 same screen run, different labels fit: SCORED train_labels ('alias-a', 'alias-b')
5 same screen run, different label zero heldout: SCORED clusters 0 delta -0.375 independent_worlds_verified False
6 same screen run as training, changed heldout label: SCORED delta -0.375
Confirmed two internal source-binding counterexamples; no genuine source runs.
```

The screen validates but discards source_run_id; the outer case label is independent of it, and the projection fingerprint changes with window content. No forged dataclass or external identifier is necessary. This does not establish that any historical study used such aliases, or that a matching declared label is authentic.

## Reproducible local candidate, not applied to the shared production files

These two changes produced local candidate blob hashes screen f98b5467f68f0f0b599809920d34a6b1f761510e and LL ea69dbe76f61ace9baa922b3e4f9aed22a2b962d. Apply only after checking current source compatibility. Do not remove the existing projected-fingerprint or capture-window checks.

```diff
--- a/projects/robot-detector/tools/public_abides_sparse_l2_screen.py
+++ b/projects/robot-detector/tools/public_abides_sparse_l2_screen.py
@@ -23,6 +23,7 @@
 @dataclass(frozen=True)
 class PublicABIDESSparseL2Eligibility:
     unit: str
+    source_run_id: str
     capture_start_ns: int
     capture_end_ns: int
     public_trade_times_ns: tuple
@@ -148,7 +149,7 @@
         raise Abstain("UNRECONCILED_ABIDES_PUBLIC_EXECUTION_ELIGIBILITY")
     distinct=len(set(trade_times))
     return PublicABIDESSparseL2Eligibility(
-        UNIT,window_start_ns,window_end_ns,trade_times,tuple(selected),tuple(grouped),
+        UNIT,source_run_id,window_start_ns,window_end_ns,trade_times,tuple(selected),tuple(grouped),
         {
             "status":"SOURCE_FREE_ABIDES_PUBLIC_ONLY_CAUSAL_SCREEN_NOT_MARKET_VALIDATION",
             "source_family":"ABIDES_SIMULATOR",
--- a/projects/robot-detector/tools/public_abides_m0_m1v4_ll.py
+++ b/projects/robot-detector/tools/public_abides_m0_m1v4_ll.py
@@ -62,6 +62,8 @@
         type(exposure) is not ABIDESPublicFullWindowExposure or
         screen.unit!=UNIT or exposure.unit!=UNIT):
         raise Abstain("MIXED_SOURCE_CLOCK_OR_SOURCE_FAMILY_EXPOSURE")
+    if type(screen.source_run_id) is not str or screen.source_run_id!=case.source_run_label:
+        raise Abstain("ABIDES_DECLARED_SOURCE_RUN_LABEL_MISMATCH")
     regenerated=qualify_abides_full_window_l2_exposure(
         screen,start_ns=case.start_ns,end_ns=case.end_ns,
     )
```

## Reproduction script

Run from projects/robot-detector with the five original modules, or run the independent candidate controls after applying the patch. Helpers recreate the public toy inputs; the second block is the exact structure of the executed candidate checks. Original behavior and candidate expectations are different intentionally.

```python
from dataclasses import replace
from datetime import date
from tools.public_abides_epoch_ns_clock import NS, ORIGIN
from tools.public_abides_sparse_l2_screen import screen_abides_public_execution_sparse_l2 as screen
from tools.public_abides_full_window_exposure import qualify_abides_full_window_l2_exposure as expose
from tools.public_abides_m0_m1v4_ll import (
    ABIDESPublicOriginalCase, fit_abides_public_m0_m1v4_train_only as fit,
    evaluate_abides_public_fixed_m0_m1v4 as evaluate, _source_fingerprint)
from tools.public_intensity_rescaling import Abstain

BASE=(date(2021,2,5)-ORIGIN).days*86400*NS
def tick(t): return BASE+int(t*NS)
def trade(t): return dict(epoch_ns=tick(t),price_cents=101,quantity=1,aggressor_side='BUY')
def book(t,ask=102): return dict(epoch_ns=tick(t),bid_cents=100,ask_cents=ask,depth_complete=True)
def build(run,label,start,end,trades,books):
    s,e=int(start*NS),int(end*NS)
    x=screen(trades,books,source_run_id=run,simulation_date='20210205',
             window_start_ns=s,window_end_ns=e,
             **(dict(zero_execution_window_asserted=True,
                     trade_capture_complete=True,book_capture_complete=True) if not trades else {}))
    y=expose(x,start_ns=s,end_ns=e)
    return ABIDESPublicOriginalCase(label,s,e,x,y)
def low(run,label):
    return build(run,label,34202,34206,(trade(34202.5),trade(34203.5),trade(34204.25)),
                 (book(34200),book(34203,104)))
def high(run,label):
    return build(run,label,34212,34216,(trade(34212.5),trade(34214.25)),
                 (book(34210,104),book(34213)))
def zero(run,label):
    return build(run,label,34222,34226,(),(book(34220),book(34222.5,104),book(34223)))
```

Original-only demonstration:

```python
a,b,z=low('same-source','alias-a'),high('same-source','alias-b'),zero('same-source','alias-zero')
assert len({_source_fingerprint(x) for x in (a,b,z)})==3
m=fit((a,b))
r=evaluate(m,z)
assert r['heldout_unique_exact_ns_exec_clusters']==0 and r['m1_minus_m0_LL']==-0.375
assert not r['independent_original_source_worlds_verified']
```

Candidate-only focused checks (run helpers plus this block):

```python
import unittest
class CandidateTests(unittest.TestCase):
    def setUp(self): self.m=fit((low('low','low'),high('high','high')))
    def test_original_baseline_and_zero(self):
        self.assertEqual((self.m.m0_rate_per_second,self.m.m1_low_rate_per_second,self.m.m1_high_rate_per_second),(.625,.75,.5))
        r=evaluate(self.m,zero('zero','zero'))
        self.assertEqual((r['heldout_unique_exact_ns_exec_clusters'],r['m1_minus_m0_LL']),(0,-.375))
        self.assertFalse(r['independent_original_source_worlds_verified'])
    def test_same_inner_different_outer_train(self):
        with self.assertRaisesRegex(Abstain,'DECLARED_SOURCE_RUN_LABEL_MISMATCH'):
            fit((low('same-source','alias-a'),high('same-source','alias-b')))
    def test_same_inner_different_outer_eval(self):
        with self.assertRaisesRegex(Abstain,'DECLARED_SOURCE_RUN_LABEL_MISMATCH'):
            evaluate(self.m,zero('low','alias-zero'))
    def test_same_run_two_train_windows(self):
        with self.assertRaisesRegex(Abstain,'REPLAY_OR_DEPENDENT'):
            fit((low('same-source','same-source'),high('same-source','same-source')))
    def test_same_run_zero_eval(self):
        with self.assertRaisesRegex(Abstain,'TRAIN_EVALUATION_SOURCE_OR_REPLAY_OVERLAP'):
            evaluate(self.m,zero('low','low'))
    def test_nonempty_alias_eval(self):
        with self.assertRaisesRegex(Abstain,'DECLARED_SOURCE_RUN_LABEL_MISMATCH'):
            evaluate(self.m,high('low','different'))
    def test_label_not_in_public_aggregate(self):
        case=zero('zero','zero')
        self.assertEqual(case.public_execution_quote_screen.source_run_id,'zero')
        self.assertNotIn('source_run_id',case.public_execution_quote_screen.safe_aggregate)
        self.assertNotIn('source_run_id',evaluate(self.m,case))
    def test_capture_window_extension_still_rejected(self):
        x=zero('zero','zero')
        with self.assertRaisesRegex(Abstain,'OUTSIDE_ORIGINAL_ABIDES_CAPTURE_WINDOW'):
            expose(x.public_execution_quote_screen,start_ns=x.start_ns-NS,end_ns=x.end_ns)
        with self.assertRaisesRegex(Abstain,'OUTSIDE_ORIGINAL_ABIDES_CAPTURE_WINDOW'):
            expose(x.public_execution_quote_screen,start_ns=x.start_ns,end_ns=x.end_ns+NS)
    def test_default_empty_missing_assertions_abstain(self):
        with self.assertRaises(Abstain):
            screen((),(book(34220),),source_run_id='zero',simulation_date='20210205',
                   window_start_ns=34222*NS,window_end_ns=34226*NS)
    def test_stale_zero_book_abstains(self):
        with self.assertRaisesRegex(Abstain,'STALE_FULL_WINDOW|NO_PREVIOUS'):
            build('zero','zero',34222,34226,(),(book(34210),))
    def test_all_zero_training_still_abstains(self):
        with self.assertRaises(Abstain): fit((zero('zero','zero'),))
    def test_exact_projection_replay_new_matching_label(self):
        with self.assertRaisesRegex(Abstain,'TRAIN_EVALUATION_SOURCE_OR_REPLAY_OVERLAP'):
            evaluate(self.m,low('different','different'))
unittest.main(verbosity=2)
```

Observed candidate result: 12 tests, 0 failures, 0.005 s, OK. These are not the full project 508 tests. No new CI or official pinned Lab Control record/validate was executed for this audit/candidate. Prior Lab validation/CI at original HEAD remains valid for the original code, not this candidate. No claim of a merged fix.

## Decision and handoff

1. Keep #104 open: the split/replay criterion is not fully met despite successful zero LL and prior full regression.
2. Complete #108 in the existing branch, review construction sites and date/revision/source allocation consistency, add regression tests to the canonical test suite, then execute the complete suite and official pinned Lab validation.
3. Preserve original 660-attempt study, 516 scored/144 abstained, infinity threshold, zero flags; no new data or independent-world claim.
4. Existing project identity was not confirmed as a formal stable project_id; do not invent it for a v3 task record. Issue #108 plus this evidence and canonical checkpoint preserve the task pending identity resolution.

Observed session start from launch metadata 17:38 UTC (minute precision), defect/candidate tests executed by 17:42 UTC, issue creation 17:42:50 UTC; clock sample 17:43:14 UTC. Active time not measured separately. Candidate changes are not committed to the production source.

## 2026-12-01 follow-up: exact-blob regression and candidate integration

At 18:02:53 UTC, using isolated Python 3.13.5, the five exact original modules and the existing 16-test module were reconstructed from immutable HEAD `5abd5c96fb8324573a403875f2dd1af5eb4be2ae` and verified with `git hash-object`. The environment could not resolve github.com for a complete clone. One manual transcription omitted the clock microsecond line; the blob check caught it and it was restored before any test execution.

Command from the isolated project root: `python -m unittest discover -s tests -p 'test_public_abides_m0_m1v4_ll.py'`.

| Source | Tests | Result |
|---|---:|---|
| Original production + original tests | 16 | 16 PASS |
| Original production + seven new regression tests | 23 | 18 PASS, 4 FAIL, 1 ERROR (missing retained source ID), exit 1 |
| Candidate production + same 23 tests | 23 | **23 PASS**, exit 0, 0.012 s |

The exact candidate blobs are screen `f98b5467f68f0f0b599809920d34a6b1f761510e`, LL `ea69dbe76f61ace9baa922b3e4f9aed22a2b962d`, regression suite `68d5c67f7b7dceb8f277e8aa8d85bde7981847cd`. Seven tests cover declared ID retention/non-export; nonempty split-source alias in train; nonempty and zero heldout mismatches; zero training alias; matching duplicate source IDs; and identical public projection under differing matching IDs. Existing exact zero LL (-0.375), exposure and no-owner/no-FDR controls passed. The prior original test failure is a software regression control, not a new market experiment. No changes to normalization, capture interval, feature or rate formula. Declared consistency does not authenticate source identity; different actual days or captures cannot be certified independent by caller labels alone.

The patch is carried with this report; verify actual branch readback and full source-free Python matrix CI on its commit, then complete official Lab Control record/validate using the pinned module and independent review. Full repository test suite, Windows verification, new Lab event, exhaustive construction-site audit, and final scientific acceptance were NOT run locally in this isolated session. #108 and #104 remain open until those checks and independent assessment; #72/#97 remain open. No new seeds, data acquisition, trades or frozen study changes.

### 2026-12-01 — #108 exact integrated CI and checkpoint integrity

- Commit `8ba570a26747b280ec03884c63f75bc8cfb4dadb`: [full source-free CI](https://github.com/IskanderAbdullin/Analytics/actions/runs/46710482694) passed 515/515 tests on Python 3.11 and 3.13; [public intensity workflow](https://github.com/IskanderAbdullin/Analytics/actions/runs/46710463787) also passed. Focused regression was 18 pass / 4 fail / 1 error before patch and 23/23 after.
- [Provenance audit](https://github.com/IskanderAbdullin/Analytics/actions/runs/46710482697) failed because `autonomy_state.json` exceeded the existing 30,000-byte cap: prior HEAD already had 30,134 UTF-8 bytes, and the integrated checkpoint had 31,085. The checkpoint is now 29,944 bytes after lossless formatting compaction and updating current evidence. Historical result and clock objects remain value-identical; no cap relaxation, frozen-method changes, or new source runs. New exact-head CI must verify the repair.
- Official pinned Lab record/validate and independent review remain pending: local direct Git clone failed DNS; no fabricated checkout identity or Lab event. Keep #108/#104/#97/#72 open and do not initiate new simulator seeds or market-source use.
