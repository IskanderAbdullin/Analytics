"""Constructed role-boundary controls; no engines, real sources or seed runs."""
from copy import deepcopy
from dataclasses import replace
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from tools.public_abides_world_allocation import (
    ALLOCATION_SCHEMA, BINDING_SCHEMA, NS, ROLES, AllocationError,
    manifest_sha256, build_abides_cases,
)
from tools.public_abides_role_projection import preflight_role_grants, project_role_cases


def declarations():
    roles = ("evaluation", "train", "calibration", "train")
    a = {"schema": ALLOCATION_SCHEMA, "worlds": [
        dict(world_id=f"toy-{i}", seed_block=i+1, cohort="constructed",
             role=role, simulation_date="20210205", capture_start_ns=34200*NS,
             capture_end_ns=34228*NS, window_start_ns=34202*NS,
             window_end_ns=34206*NS) for i, role in enumerate(roles)]}
    b = {"schema": BINDING_SCHEMA, "allocation_sha256": manifest_sha256(a),
         "parents": {f"toy-{i}": str(i+1)*64 for i in range(len(roles))}}
    return a, b


def pins(a, b):
    return dict(expected_allocation_sha256=manifest_sha256(a),
                expected_bindings_sha256=manifest_sha256(b))


class RoleBoundaryTests(unittest.TestCase):
    def setUp(self):
        self.a, self.b = declarations()
        self.paths = {wid: wid for wid in self.b["parents"]}
        self.captures = {wid: SimpleNamespace(simulation_date="20210205", executions=(), books=(),
                         public_rows_sha256=str(i+5)*64)
                         for i, wid in enumerate(self.paths)}
        self.read = Mock(side_effect=self.read_parent)
        self.adapter = Mock(side_effect=lambda c, **kw: kw["source_run_label"])
        self.abstain = type("Abstain", (ValueError,), {})
        modules = {}
        for name, attrs in (
            ("public_abides_capture", {"read_capture": self.read, "midnight_ns": lambda d: 0}),
            ("public_abides_capture_quality", {"as_intensity_case": self.adapter}),
            ("public_intensity_rescaling", {"Abstain": self.abstain}),
        ):
            m = ModuleType("tools." + name)
            m.__dict__.update(attrs)
            modules[m.__name__] = m
        p = patch.dict(sys.modules, modules)
        p.start()
        self.addCleanup(p.stop)

    def read_parent(self, path, *, expected_sha256):
        if self.b["parents"][path] != expected_sha256:
            raise ValueError("digest")
        return self.captures[path]

    def preflight(self):
        return preflight_role_grants(self.a, self.b, self.paths, **pins(self.a, self.b))

    def train(self):
        grant = self.preflight()["train"]
        self.read.reset_mock()
        return grant, {"toy-1": "toy-1", "toy-3": "toy-3"}

    def project(self, grant, paths, *, role="train", pin=None):
        return project_role_cases(grant, paths, expected_role=role,
                                  expected_grant_sha256=manifest_sha256(grant) if pin is None else pin)

    def test_controller_no_projection_and_role_subset(self):
        grants = self.preflight()
        self.assertEqual(self.read.call_count, 4)
        self.adapter.assert_not_called()
        self.assertEqual(tuple(grants), ROLES)
        self.assertEqual([w["world_id"] for w in grants["train"]["worlds"]], ["toy-1", "toy-3"])
        self.assertEqual([w["world_id"] for w in grants["evaluation"]["worlds"]], ["toy-0"])
        self.assertNotIn("toy-0", str(grants["train"]))

    def test_controller_duplicate_rows_and_bad_date(self):
        self.captures["toy-2"].public_rows_sha256 = self.captures["toy-0"].public_rows_sha256
        with self.assertRaisesRegex(AllocationError, "REPEATED_PARENT_PUBLIC_ROWS"):
            self.preflight()
        self.captures["toy-2"].public_rows_sha256 = "7"*64
        self.captures["toy-2"].simulation_date = "20210206"
        with self.assertRaisesRegex(AllocationError, "DATE_MISMATCH"):
            self.preflight()
        self.adapter.assert_not_called()

    def test_controller_rejects_outside_rows(self):
        self.captures["toy-0"].books = (SimpleNamespace(epoch_ns=34228*NS),)
        with self.assertRaisesRegex(AllocationError, "ROWS_OUTSIDE"):
            self.preflight()
        self.adapter.assert_not_called()

    def test_rejects_wrong_role_pin_and_extra_missing_path_before_reads(self):
        grant, paths = self.train()
        for kwargs, supplied in (({"role": "evaluation"}, paths), ({"pin": "0"*64}, paths),
                                ({}, {**paths, "toy-0": "toy-0"}), ({}, {"toy-1": "toy-1"})):
            with self.subTest(kwargs=kwargs, supplied=supplied), self.assertRaises(AllocationError):
                self.project(grant, supplied, **kwargs)
        self.read.assert_not_called()
        self.adapter.assert_not_called()

    def test_rejects_mixed_role_even_if_re_pinned(self):
        grant, paths = self.train()
        altered = deepcopy(grant)
        altered["worlds"][0]["role"] = "evaluation"
        with self.assertRaisesRegex(AllocationError, "INVALID_ROLE_GRANT_WORLD"):
            self.project(altered, paths)
        self.read.assert_not_called()

    def test_worker_only_reads_and_projects_own_paths(self):
        grant, paths = self.train()
        out = self.project(grant, paths)
        self.assertEqual([c.args[0] for c in self.read.call_args_list], ["toy-1", "toy-3"])
        self.assertEqual([c.kwargs["source_run_label"] for c in self.adapter.call_args_list], ["toy-1", "toy-3"])
        self.assertEqual([(x.world_id, x.status, x.case) for x in out],
                         [("toy-1", "ELIGIBLE", "toy-1"), ("toy-3", "ELIGIBLE", "toy-3")])

    def test_abstention_retains_every_world(self):
        grant, paths = self.train()
        self.adapter.side_effect = [self.abstain("NO_EXECUTION_SAMPLE"), "eligible"]
        out = self.project(grant, paths)
        self.assertEqual([(x.world_id, x.status) for x in out], [("toy-1", "ABSTAIN"), ("toy-3", "ELIGIBLE")])
        self.assertIsNone(out[0].case)
        self.assertEqual(out[0].reason, "NO_EXECUTION_SAMPLE")
        self.assertEqual(out[1].case, "eligible")

    def test_changed_parent_or_row_digest_blocks_all_projection(self):
        grant, paths = self.train()
        self.b["parents"]["toy-3"] = "0"*64
        with self.assertRaisesRegex(AllocationError, "PARENT_CAPTURE_NOT_VERIFIED"):
            self.project(grant, paths)
        self.b["parents"]["toy-3"] = "4"*64
        self.captures["toy-3"].public_rows_sha256 = "0"*64
        with self.assertRaisesRegex(AllocationError, "ROLE_PARENT_ROWS_MISMATCH"):
            self.project(grant, paths)
        self.adapter.assert_not_called()


class ActualAdapterTests(unittest.TestCase):
    def setUp(self):
        from tools.public_abides_capture import write_capture
        from test_public_abides_capture_allocation import fixture
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.a, self.b = declarations()
        self.paths = {}
        for i, wid in enumerate(self.b["parents"]):
            c = fixture()
            c = replace(c, executions=tuple(replace(t, quantity=i+1) for t in c.executions))
            path = Path(self.tmp.name) / (wid + ".json")
            self.b["parents"][wid] = write_capture(path, c)
            self.paths[wid] = path

    def grants(self):
        return preflight_role_grants(self.a, self.b, self.paths, **pins(self.a, self.b))

    def role(self, grants, role):
        grant = grants[role]
        return project_role_cases(grant, {w["world_id"]: self.paths[w["world_id"]] for w in grant["worlds"]},
                                  expected_role=role, expected_grant_sha256=manifest_sha256(grant))

    def test_same_eligible_projection_as_legacy(self):
        legacy = build_abides_cases(self.a, self.b, self.paths, **pins(self.a, self.b))["cases_by_role"]
        grants = self.grants()
        for role in ROLES:
            actual = self.role(grants, role)
            self.assertTrue(all(x.status == "ELIGIBLE" for x in actual))
            self.assertEqual(tuple(x.case for x in actual), legacy[role])

    def test_later_empty_window_does_not_erase_train(self):
        self.a["worlds"][0].update(window_start_ns=34224*NS, window_end_ns=34226*NS)
        self.b["allocation_sha256"] = manifest_sha256(self.a)
        grants = self.grants()
        self.assertTrue(all(x.status == "ELIGIBLE" for x in self.role(grants, "train")))
        self.assertEqual([x.status for x in self.role(grants, "evaluation")], ["ABSTAIN"])


if __name__ == "__main__":
    unittest.main()
