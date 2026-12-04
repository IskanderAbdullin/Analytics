# Independent #110 published-head verification — 2026-12-01

Scope: independent engineering verification of the ordered public-row equality guard, not authentication of source worlds or scientific release. Existing #110 remains the work item; no new ticket or branch.

## Actual execution
- Clean shallow clone of `agent/robot-detector-l2-binphase-20261121`, HEAD `a3f9eca683e8df070e27e643abefbaf20b2e3f38`; executable repair `ba06d33fb9d682ead8376973581869e71b90fc74`. No production modifications.
- Windows 11, Python 3.13.17. `py -3.13 -m unittest discover -s tests -p 'test_public_abides_capture*allocation.py' -v`: **13/13 PASS**, 0.037 s, exit 0. Includes original #109 controls and all six #110 tests, canonical artifact preservation, paired malformed provenance, exact projection replay, and non-export.
- `py -3.13 -m unittest discover -s tests -p 'test_*.py'`: **528/528 PASS**, 8.023 s, exit 0, UTC 18:29:53.915–18:30:04.246. Fake-engine failure messages are expected fixtures, not genuine engine executions. Git working tree clean after tests.
- Read back prior [CI 46714833720](https://github.com/IskanderAbdullin/Analytics/actions/runs/46714833720): completed/success, exact code `ba06d33f`. This is prior CI; local tests above are independent on the later checkpoint commit, not new CI.
- Local cloud environment could not resolve github.com; an isolated authorized Windows checkout succeeded. No private market input or personal browser used.

## Assessment
The narrow guard is verified in actual execution. Tests cover requested-depth changes with identical ordered rows and distinct rows retaining the frozen toy LL, but differing digests do not establish genuine independence or prove source authenticity. A partially overlapping or modified tape is outside the identity guarantee. The original 660-attempt negative source study is unchanged; 516 scored, 144 abstentions, infinity threshold, zero flags; usefulness FAIL. No new simulations, seeds, market data, broker access or orders. The formal ticket/independent scientific acceptance and reconciliation of #108/#109/#104 remain separate; #72/#97 stay open.

## Next
Record and validate using exact pinned Lab Control Robots revision `41479a1114a3a55670017dad33ff5bc6e72f2434`. Confirm public commit readback; do not start new source runs before all input-integrity gates are resolved.

## Official Lab Control outcome
Initial Python 3.13 record failed before writing an event because jsonschema was absent. Confirmed no event, switched to existing pinned Lab venv (Python 3.9.7 with jsonschema); record and validate passed at 18:31:17.342 UTC, 18 events. Event: reports/osengine-lab/events/20261201T183116289295Z-99badad6-3f34-4e13-86a7-55d60d5314a7.json. No global dependency changes. Root gitignore excludes new reports; publish the exact official event explicitly.
