"""Constructed source-free controls for the two-manifest boundary (#118)."""
from copy import deepcopy
from dataclasses import replace
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from tools.public_abides_world_allocation import (
    ALLOCATION_SCHEMA, BINDING_SCHEMA, NS, ROLES, AllocationError,
    manifest_sha256, validate_world_allocation, build_abides_cases,
)


def declarations():
    a = {"schema": ALLOCATION_SCHEMA, "worlds": [
        dict(world_id=f"toy-{i}", seed_block=i+1, cohort="constructed",
             role=role, simulation_date="20210205", capture_start_ns=34200*NS,
             capture_end_ns=34228*NS, window_start_ns=34202*NS,
             window_end_ns=34206*NS) for i, role in enumerate(ROLES)]}
    b = {"schema": BINDING_SCHEMA, "allocation_sha256": manifest_sha256(a),
         "parents": {f"toy-{i}": str(i+1)*64 for i in range(3)}}
    return a, b


def pins(a, b):
    return dict(expected_allocation_sha256=manifest_sha256(a),
                expected_bindings_sha256=manifest_sha256(b))


def rebind(a, b):
    b["allocation_sha256"] = manifest_sha256(a)
    return pins(a, b)


class WorldManifestTests(unittest.TestCase):
    def test_valid_allocation_and_coincident_windows(self):
        a, b = declarations()
        records = validate_world_allocation(a, b, **pins(a, b))
        self.assertEqual(tuple(r.role for r in records), ROLES)
        self.assertEqual(len({r.window_start_ns for r in records}), 1)

    def test_mutated_role_or_window_rejected_by_original_pin(self):
        for field, value in (("role", "evaluation"), ("window_end_ns", 34207*NS)):
            a, b = declarations()
            p = pins(a, b)
            a["worlds"][0][field] = value
            with self.subTest(field=field), self.assertRaisesRegex(AllocationError, "PIN_MISMATCH"):
                validate_world_allocation(a, b, **p)

    def test_cross_role_seed_even_different_cohort(self):
        a, b = declarations()
        a["worlds"][1].update(seed_block=1, cohort="different")
        with self.assertRaisesRegex(AllocationError, "SEED_BLOCK_CROSSES_ROLES"):
            validate_world_allocation(a, b, **rebind(a, b))

    def test_same_world_alias_overlapping_and_disjoint(self):
        for start, end in ((34203, 34207), (34212, 34216)):
            a, b = declarations()
            alias = deepcopy(a["worlds"][0])
            alias.update(world_id="alias", window_start_ns=start*NS, window_end_ns=end*NS)
            a["worlds"].append(alias)
            b["parents"]["alias"] = "4"*64
            with self.subTest(start=start), self.assertRaisesRegex(AllocationError, "REPEATED_WORLD"):
                validate_world_allocation(a, b, **rebind(a, b))

    def test_duplicate_parent_across_declared_worlds(self):
        a, b = declarations()
        b["parents"]["toy-2"] = b["parents"]["toy-0"]
        with self.assertRaisesRegex(AllocationError, "REUSED_PARENT_DIGEST"):
            validate_world_allocation(a, b, **pins(a, b))

    def test_missing_extra_or_unpinned_binding(self):
        for change in ("missing", "extra", "wrong_allocation", "untrusted_pin"):
            a, b = declarations()
            if change == "missing":
                del b["parents"]["toy-1"]
            elif change == "extra":
                b["parents"]["extra"] = "4"*64
            elif change == "wrong_allocation":
                b["allocation_sha256"] = "0"*64
            p = pins(a, b)
            if change == "untrusted_pin":
                p["expected_bindings_sha256"] = None
            with self.subTest(change=change), self.assertRaises(AllocationError):
                validate_world_allocation(a, b, **p)

    def test_invalid_bounds_types_unknown_fields_and_roles(self):
        for field, value in (("window_start_ns", 34199*NS), ("window_end_ns", 34229*NS),
                             ("seed_block", True), ("simulation_date", "20210230"),
                             ("owner_id", "forbidden"), ("role", "development")):
            a, b = declarations()
            a["worlds"][0][field] = value
            with self.subTest(field=field), self.assertRaises(AllocationError):
                validate_world_allocation(a, b, **rebind(a, b))

    def test_same_block_distinct_cohorts_in_one_role_allowed(self):
        a, b = declarations()
        extra = deepcopy(a["worlds"][0])
        extra.update(world_id="other-cohort", cohort="second")
        a["worlds"].append(extra)
        b["parents"]["other-cohort"] = "4"*64
        self.assertEqual(len(validate_world_allocation(a, b, **rebind(a, b))), 4)


class ParentProjectionTests(unittest.TestCase):
    def setUp(self):
        from tools.public_abides_capture import write_capture
        from test_public_abides_capture_allocation import fixture
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.a, self.b = declarations()
        self.parents = {}
        self.captures = []
        for i in range(3):
            c = fixture()
            c = replace(c, executions=tuple(replace(t, quantity=i+1) for t in c.executions))
            self.captures.append(c)
            path = Path(self.tmp.name) / f"parent-{i}.json"
            self.parents[f"toy-{i}"] = path
            self.b["parents"][f"toy-{i}"] = write_capture(path, c)

    def build(self):
        return build_abides_cases(self.a, self.b, self.parents, **pins(self.a, self.b))

    def test_actual_adapter_distinct_parent_rows_same_clock(self):
        out = self.build()
        cases = out["cases_by_role"]
        self.assertEqual([len(cases[r]) for r in ROLES], [1, 1, 1])
        clocks = [cases[r][0].public_execution_quote_screen.public_trade_times_ns for r in ROLES]
        self.assertEqual(clocks[0], clocks[2])
        for i, role in enumerate(ROLES):
            self.assertEqual(cases[role][0].full_public_capture_sha256, self.captures[i].content_sha256)
        summary = out["safe_aggregate"]
        self.assertFalse(summary["independent_original_source_worlds_verified"])
        self.assertFalse(summary["source_experiment_authorized"])
        for digest in self.b["parents"].values():
            self.assertNotIn(digest, json.dumps(summary))

    def test_reject_crop_even_with_distinct_digest(self):
        from tools.public_abides_capture import write_capture
        c = replace(self.captures[0], executions=self.captures[0].executions[1:4])
        path = Path(self.tmp.name) / "crop.json"
        write_capture(path, c)
        self.parents["toy-0"] = path
        with self.assertRaisesRegex(AllocationError, "PARENT_CAPTURE_NOT_VERIFIED"):
            self.build()

    def test_reject_depth_only_alias(self):
        from tools.public_abides_capture import write_capture
        c = replace(self.captures[0], requested_depth=6)
        path = Path(self.tmp.name) / "depth.json"
        self.b["parents"]["toy-2"] = write_capture(path, c)
        self.parents["toy-2"] = path
        with self.assertRaisesRegex(AllocationError, "REPEATED_PARENT_PUBLIC_ROWS"):
            self.build()

    def test_date_and_capture_bounds_and_missing_path(self):
        self.a["worlds"][0]["simulation_date"] = "20210206"
        rebind(self.a, self.b)
        with self.assertRaisesRegex(AllocationError, "DATE_MISMATCH"):
            self.build()
        self.a["worlds"][0].update(simulation_date="20210205", capture_end_ns=34207*NS)
        rebind(self.a, self.b)
        with self.assertRaisesRegex(AllocationError, "ROWS_OUTSIDE"):
            self.build()
        self.a["worlds"][0]["capture_end_ns"] = 34228*NS
        rebind(self.a, self.b)
        del self.parents["toy-1"]
        with self.assertRaisesRegex(AllocationError, "PATHS_DO_NOT_MATCH"):
            self.build()

    def test_zero_window_preserves_adapter_abstention(self):
        from tools.public_intensity_rescaling import Abstain
        self.a["worlds"][0].update(window_start_ns=34224*NS, window_end_ns=34226*NS)
        rebind(self.a, self.b)
        with self.assertRaisesRegex(Abstain, "NO_EXECUTION_SAMPLE"):
            self.build()


if __name__ == "__main__":
    unittest.main()
