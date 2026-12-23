#!/usr/bin/env python3
"""Test Zenith's conservative manifest contract without Openplanet."""
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[1]
read_manifest = runpy.run_path(str(ROOT / "scripts/package-zenith-recorder.py"))["read_manifest"]

# Test a synthetic known-good manifest rather than depending on the current version.
VALID = """[meta]
name = "Zenith Recorder"
author = "Zenith"
category = "Utilities"
version = "0.0.13"

[script]
dependencies = ["MLHook", "MLFeedRaceData"]
"""


class ManifestTests(unittest.TestCase):
    def parse(self, source):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "info.toml"
            path.write_text(source, encoding="utf-8")
            return read_manifest(path)

    def test_current_contract(self):
        self.assertEqual(self.parse(VALID), "0.0.13")

    def test_unverified_metadata_key(self):
        with self.assertRaises(ValueError):
            self.parse(VALID.replace("[script]", 'description = "unverified"\n\n[script]'))

    def test_unknown_section(self):
        with self.assertRaises(ValueError):
            self.parse(VALID + "\n[unknown]\nflag = true\n")

    def test_unexpected_dependency(self):
        with self.assertRaises(ValueError):
            self.parse(VALID.replace('"MLHook"', '"UnknownDependency"'))

    def test_invalid_version(self):
        with self.assertRaises(ValueError):
            self.parse(VALID.replace('"0.0.13"', '"not-a-version"'))

    def test_invalid_metadata_type(self):
        with self.assertRaises(ValueError):
            self.parse(VALID.replace('author = "Zenith"', 'author = 42'))


if __name__ == "__main__":
    unittest.main()
