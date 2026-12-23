#!/usr/bin/env python3
"""Test Zenith's conservative manifest contract without Openplanet."""
from pathlib import Path
import runpy
import hashlib
import zipfile
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[1]
packager = runpy.run_path(str(ROOT / "scripts/package-zenith-recorder.py"))
read_manifest = packager["read_manifest"]
profile_source = packager["profile_source"]
package = packager["package"]
PROFILES = packager["PROFILES"]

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


class ProfileTests(unittest.TestCase):
    def setUp(self):
        self.base = (ROOT / "zenith-recorder/src/RecorderBuild.as").read_text(encoding="utf-8")

    def test_distinct_profiles(self):
        for field, value in PROFILES["testing"].items():
            self.assertNotEqual(value, PROFILES["production"][field])
        self.assertEqual(profile_source(self.base, "testing"), self.base)
        production = profile_source(self.base, "production")
        for field, value in PROFILES["production"].items():
            self.assertIn(f'const string {field} = "{value}";', production)
        for field, value in PROFILES["testing"].items():
            self.assertNotIn(f'const string {field} = "{value}";', production)

    def test_unknown_profile(self):
        with self.assertRaises(ValueError):
            profile_source(self.base, "other")

    def test_changed_or_duplicate_base_field(self):
        with self.assertRaises(ValueError):
            profile_source(self.base.replace('"testing";', '"other";'), "production")
        with self.assertRaises(ValueError):
            profile_source(self.base + '\nconst string Environment = "testing";', "production")

    def test_packaged_profiles_and_reproducibility(self):
        with TemporaryDirectory() as directory:
            testing = package(Path(directory), "testing")
            production = package(Path(directory), "production")
            self.assertNotEqual(testing, production)
            with zipfile.ZipFile(testing) as test, zipfile.ZipFile(production) as prod:
                self.assertEqual(test.namelist(), prod.namelist())
                for name in test.namelist():
                    if name == "src/RecorderBuild.as":
                        self.assertNotEqual(test.read(name), prod.read(name))
                    else:
                        self.assertEqual(test.read(name), prod.read(name))
            digest = hashlib.sha256(testing.read_bytes()).hexdigest()
            self.assertEqual(hashlib.sha256(package(Path(directory), "testing").read_bytes()).hexdigest(), digest)


if __name__ == "__main__":
    unittest.main()
