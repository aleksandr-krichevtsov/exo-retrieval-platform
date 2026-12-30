"""Run Python unittest suites and write a standard JUnit XML report (stdlib only).

Used by GitHub Actions CI (`python`, `assistant`, `ml` jobs) under `coverage run` so every
Python unittest suite emits machine-readable JUnit XML alongside coverage on both pass and fail.

Usage:
    python -m coverage run ../../scripts/unittest_junit.py --junit-xml junit.xml --suite inference -v
    python -m coverage run ../../scripts/unittest_junit.py --junit-xml junit.xml --suite assistant -s tests -t .
"""
from __future__ import annotations

import argparse
import os
import sys
import time
import unittest
import xml.etree.ElementTree as ET
from typing import Dict, List, Optional, Tuple


class _JUnitResult(unittest.TextTestResult):
    def __init__(self, stream, descriptions, verbosity):
        super().__init__(stream, descriptions, verbosity)
        self._starts: Dict[str, float] = {}
        self.records: List[Dict[str, object]] = []

    def _key(self, test: unittest.TestCase) -> str:
        return test.id()

    def startTest(self, test: unittest.TestCase) -> None:
        self._starts[self._key(test)] = time.perf_counter()
        super().startTest(test)

    def _elapsed(self, test: unittest.TestCase) -> float:
        start = self._starts.pop(self._key(test), None)
        return round(time.perf_counter() - start, 6) if start is not None else 0.0

    def _record(
        self,
        test: unittest.TestCase,
        status: str,
        message: str = "",
        detail: str = "",
        exc_type: str = "",
    ) -> None:
        cls = f"{test.__class__.__module__}.{test.__class__.__qualname__}"
        name = getattr(test, "_testMethodName", test.id())
        self.records.append(
            {
                "classname": cls,
                "name": name,
                "time": self._elapsed(test),
                "status": status,
                "type": exc_type,
                "message": message,
                "detail": detail,
            }
        )

    def addSuccess(self, test: unittest.TestCase) -> None:
        super().addSuccess(test)
        self._record(test, "passed")

    def addFailure(self, test: unittest.TestCase, err) -> None:
        super().addFailure(test, err)
        self._record(
            test,
            "failure",
            message=str(err[1]),
            detail=self._exc_info_to_string(err, test),
            exc_type=err[0].__name__,
        )

    def addError(self, test: unittest.TestCase, err) -> None:
        super().addError(test, err)
        self._record(
            test,
            "error",
            message=str(err[1]),
            detail=self._exc_info_to_string(err, test),
            exc_type=err[0].__name__,
        )

    def addSkip(self, test: unittest.TestCase, reason: str) -> None:
        super().addSkip(test, reason)
        self._record(test, "skipped", message=reason)

    def addExpectedFailure(self, test: unittest.TestCase, err) -> None:
        super().addExpectedFailure(test, err)
        self._record(test, "skipped", message=f"expected failure: {err[1]}")

    def addUnexpectedSuccess(self, test: unittest.TestCase) -> None:
        super().addUnexpectedSuccess(test)
        self._record(test, "failure", message="unexpected success", exc_type="UnexpectedSuccess")

    def addSubTest(self, test: unittest.TestCase, subtest: unittest.TestCase, err) -> None:
        super().addSubTest(test, subtest, err)
        if err is not None:
            is_fail = issubclass(err[0], test.failureException)
            self._record(
                subtest,
                "failure" if is_fail else "error",
                message=str(err[1]),
                detail=self._exc_info_to_string(err, subtest),
                exc_type=err[0].__name__,
            )


def write_junit_xml(path: str, suite_name: str, records: List[Dict[str, object]], duration_s: float) -> None:
    failures = sum(1 for r in records if r["status"] == "failure")
    errors = sum(1 for r in records if r["status"] == "error")
    skipped = sum(1 for r in records if r["status"] == "skipped")

    root = ET.Element("testsuites")
    suite = ET.SubElement(
        root,
        "testsuite",
        {
            "name": suite_name,
            "tests": str(len(records)),
            "failures": str(failures),
            "errors": str(errors),
            "skipped": str(skipped),
            "time": f"{duration_s:.6f}",
        },
    )
    for rec in records:
        tc = ET.SubElement(
            suite,
            "testcase",
            {
                "classname": str(rec["classname"]),
                "name": str(rec["name"]),
                "time": f"{float(rec['time']):.6f}",
            },
        )
        status = rec["status"]
        if status in ("failure", "error"):
            node = ET.SubElement(
                tc,
                str(status),
                {"type": str(rec["type"] or status), "message": str(rec["message"])},
            )
            node.text = str(rec["detail"])
        elif status == "skipped":
            ET.SubElement(tc, "skipped", {"message": str(rec["message"])})

    out_dir = os.path.dirname(os.path.abspath(path))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    tree = ET.ElementTree(root)
    ET.indent(tree, space="  ")
    tree.write(path, encoding="utf-8", xml_declaration=True)


def run_suite(
    junit_xml: str,
    suite_name: str,
    start_dir: str = ".",
    top_level: Optional[str] = None,
    pattern: str = "test*.py",
    verbosity: int = 1,
    stream=None,
) -> Tuple[int, List[Dict[str, object]]]:
    cwd_abs = os.path.abspath(".")
    if cwd_abs not in sys.path:
        sys.path.insert(0, cwd_abs)
    top_abs = os.path.abspath(top_level or start_dir)
    if top_abs not in sys.path:
        sys.path.insert(0, top_abs)
    loader = unittest.defaultTestLoader
    suite = loader.discover(start_dir=start_dir, pattern=pattern, top_level_dir=top_level)
    runner = unittest.TextTestRunner(stream=stream, verbosity=verbosity, resultclass=_JUnitResult)
    started = time.perf_counter()
    result = runner.run(suite)
    duration = time.perf_counter() - started
    assert isinstance(result, _JUnitResult)
    write_junit_xml(junit_xml, suite_name, result.records, duration)
    return (0 if result.wasSuccessful() else 1), result.records


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Run unittest discovery and emit JUnit XML.")
    parser.add_argument("--junit-xml", required=True, help="Output JUnit XML path.")
    parser.add_argument("--suite", default="unittest", help="Testsuite name recorded in XML.")
    parser.add_argument("-s", "--start-dir", default=".", help="Directory to start discovery.")
    parser.add_argument("-t", "--top-level", default=None, help="Top level directory of project.")
    parser.add_argument("-p", "--pattern", default="test*.py", help="Pattern to match test files.")
    parser.add_argument("-v", "--verbose", action="store_true", help="Verbose output.")
    args = parser.parse_args(argv)
    rc, _ = run_suite(
        junit_xml=args.junit_xml,
        suite_name=args.suite,
        start_dir=args.start_dir,
        top_level=args.top_level,
        pattern=args.pattern,
        verbosity=2 if args.verbose else 1,
    )
    return rc


if __name__ == "__main__":
    sys.exit(main())
