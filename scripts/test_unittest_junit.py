"""Unit tests for scripts/unittest_junit.py (JUnit XML output, subTest failures, cwd package discovery, empty runs)."""
from __future__ import annotations

import io
import os
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import unittest_junit  # noqa: E402


class UnittestJUnitTest(unittest.TestCase):
    def test_emits_valid_junit_xml_for_pass_fail_error_and_skip(self) -> None:
        with tempfile.TemporaryDirectory(prefix="exo-junit-") as tmp:
            sample = os.path.join(tmp, "test_sample.py")
            with open(sample, "w", encoding="utf-8") as handle:
                handle.write(
                    "import unittest\n"
                    "class Sample(unittest.TestCase):\n"
                    "    def test_ok(self): self.assertEqual(2 + 2, 4)\n"
                    "    def test_fail(self): self.assertEqual(1, 2)\n"
                    "    def test_err(self): raise RuntimeError('boom')\n"
                    "    @unittest.skip('not on this OS')\n"
                    "    def test_skip(self): pass\n"
                )
            xml_path = os.path.join(tmp, "out", "junit.xml")
            rc, records = unittest_junit.run_suite(
                junit_xml=xml_path,
                suite_name="sample-suite",
                start_dir=tmp,
                top_level=tmp,
                verbosity=0,
                stream=io.StringIO(),
            )
            self.assertEqual(rc, 1)
            self.assertEqual(len(records), 4)
            tree = ET.parse(xml_path)
            suite = tree.getroot().find("testsuite")
            self.assertIsNotNone(suite)
            assert suite is not None
            self.assertEqual(suite.attrib["name"], "sample-suite")
            self.assertEqual(suite.attrib["tests"], "4")
            self.assertEqual(suite.attrib["failures"], "1")
            self.assertEqual(suite.attrib["errors"], "1")
            self.assertEqual(suite.attrib["skipped"], "1")

    def test_returns_zero_when_all_tests_pass(self) -> None:
        with tempfile.TemporaryDirectory(prefix="exo-junit-ok-") as tmp:
            sample = os.path.join(tmp, "test_ok.py")
            with open(sample, "w", encoding="utf-8") as handle:
                handle.write(
                    "import unittest\n"
                    "class Ok(unittest.TestCase):\n"
                    "    def test_pass(self): self.assertTrue(True)\n"
                )
            xml_path = os.path.join(tmp, "junit.xml")
            rc, _ = unittest_junit.run_suite(
                junit_xml=xml_path,
                suite_name="ok-suite",
                start_dir=tmp,
                top_level=tmp,
                verbosity=0,
                stream=io.StringIO(),
            )
            self.assertEqual(rc, 0)
            suite = ET.parse(xml_path).getroot().find("testsuite")
            assert suite is not None
            self.assertEqual(suite.attrib["tests"], "1")
            self.assertEqual(suite.attrib["failures"], "0")

    def test_records_subtest_failure_in_junit_xml(self) -> None:
        with tempfile.TemporaryDirectory(prefix="exo-junit-sub-") as tmp:
            sample = os.path.join(tmp, "test_sub.py")
            with open(sample, "w", encoding="utf-8") as handle:
                handle.write(
                    "import unittest\n"
                    "class Sub(unittest.TestCase):\n"
                    "    def test_loop(self):\n"
                    "        for v in (1, 2):\n"
                    "            with self.subTest(v=v):\n"
                    "                self.assertEqual(v, 1)\n"
                )
            xml_path = os.path.join(tmp, "junit.xml")
            rc, _ = unittest_junit.run_suite(
                junit_xml=xml_path,
                suite_name="sub-suite",
                start_dir=tmp,
                top_level=tmp,
                verbosity=0,
                stream=io.StringIO(),
            )
            self.assertEqual(rc, 1)
            suite = ET.parse(xml_path).getroot().find("testsuite")
            assert suite is not None
            self.assertGreaterEqual(int(suite.attrib["failures"]), 1)

    def test_discovers_subdirectory_importing_package_from_cwd_without_top_level(self) -> None:
        with tempfile.TemporaryDirectory(prefix="exo-junit-cwd-") as tmp:
            pkg_dir = os.path.join(tmp, "demo_pkg_r5")
            tests_dir = os.path.join(tmp, "tests_sub")
            os.makedirs(pkg_dir)
            os.makedirs(tests_dir)
            with open(os.path.join(pkg_dir, "__init__.py"), "w", encoding="utf-8") as handle:
                handle.write("VALUE = 42\n")
            with open(os.path.join(tests_dir, "test_pkg.py"), "w", encoding="utf-8") as handle:
                handle.write(
                    "import unittest\n"
                    "import demo_pkg_r5\n"
                    "class PkgTest(unittest.TestCase):\n"
                    "    def test_val(self): self.assertEqual(demo_pkg_r5.VALUE, 42)\n"
                )
            prev = os.getcwd()
            # The loader state that an outer `discover -t scripts` leaves behind on Python 3.12.3 (CI job infra, run #36).
            outer_top = unittest.defaultTestLoader._top_level_dir
            unittest.defaultTestLoader._top_level_dir = os.path.dirname(os.path.abspath(__file__))
            try:
                os.chdir(tmp)
                xml_path = os.path.join(tmp, "junit.xml")
                rc, _ = unittest_junit.run_suite(
                    junit_xml=xml_path,
                    suite_name="cwd-suite",
                    start_dir="tests_sub",
                    top_level=None,
                    verbosity=0,
                    stream=io.StringIO(),
                )
                self.assertEqual(rc, 0)
            finally:
                unittest.defaultTestLoader._top_level_dir = outer_top
                os.chdir(prev)
                sys.modules.pop("demo_pkg_r5", None)

    def test_a_run_without_tests_is_not_green(self) -> None:
        with tempfile.TemporaryDirectory(prefix="exo-junit-empty-") as tmp:
            xml_path = os.path.join(tmp, "junit.xml")
            rc, records = unittest_junit.run_suite(
                junit_xml=xml_path, suite_name="empty", start_dir=tmp, top_level=tmp, verbosity=0, stream=io.StringIO()
            )
            self.assertEqual((rc, records), (unittest_junit.EXIT_NO_TESTS, []))

    def test_control_characters_in_a_failure_keep_the_report_readable(self) -> None:
        with tempfile.TemporaryDirectory(prefix="exo-junit-ctl-") as tmp:
            xml_path = os.path.join(tmp, "junit.xml")
            record = {
                "classname": "m.C", "name": "test_x", "time": 0.0, "status": "failure",
                "type": "AssertionError", "message": "\x1b[31mred\x1b[0m", "detail": "nul \x00 end",
            }
            unittest_junit.write_junit_xml(xml_path, "ctl", [record], 0.0)
            failure = ET.parse(xml_path).getroot().find("testsuite/testcase/failure")
            assert failure is not None
            self.assertIn("red", failure.attrib["message"])
            self.assertTrue((failure.text or "").endswith("end"))


if __name__ == "__main__":
    unittest.main()
