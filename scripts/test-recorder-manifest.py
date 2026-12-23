#!/usr/bin/env python3
"""Test Zenith's conservative manifest contract without Openplanet."""
from pathlib import Path
import runpy
import re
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


class HttpAuditContractTests(unittest.TestCase):
    def test_all_recorder_http_routes_use_one_send_path(self):
        source_dir = ROOT / "zenith-recorder/src"
        sources = {p.name: p.read_text(encoding="utf-8") for p in source_dir.glob("*.as")}
        starts = [(name, len(re.findall(r"\.Start\(\)", source))) for name, source in sources.items()
                  if re.search(r"\.Start\(\)", source)]
        self.assertEqual(starts, [("ZenithApi.as", 1)])
        expected = {
            "POST /v1/recorder/pairings",
            "POST /v1/recorder/pairings/{pairingId}/redeem",
            "POST /v1/recorder/devices/{deviceId}/renew",
            "POST /v1/recorder/devices/{deviceId}/revoke",
            "GET /v1/recorder/instance",
            "GET /v1/recorder/whitelist",
            "POST /v1/recorder/presence",
            "GET /v1/recorder/sessions",
            "GET /v1/recorder/matches/{sessionId}/context",
            "GET /v1/recorder/scrims/{sessionId}/context",
            "GET /v1/recorder/matches/{matchId}/attribution",
            "GET /v1/recorder/matches/{sessionId}/receipts/{receiptId}",
            "GET /v1/recorder/scrims/{sessionId}/receipts/{receiptId}",
            "POST /v1/recorder/matches/{sessionId}/recordings",
            "POST /v1/recorder/scrims/{sessionId}/recordings",
        }
        templates = set()
        for source in sources.values():
            for line in source.splitlines():
                if "return Execute(" in line:
                    templates.update(re.findall(r'"((?:GET|POST) /v1/recorder/[^"]+)"', line))
        self.assertEqual(templates, expected)


    def test_transport_and_capability_mutation_are_isolated(self):
        root = ROOT / "zenith-recorder/src"
        sources = {p.name: p.read_text(encoding="utf-8") for p in root.glob("*.as")}
        api = sources.pop("ZenithApi.as")
        for name, source in sources.items():
            for prohibited in ("Net::HttpRequest", "Net::HttpMethod", ".Headers[", ".ResponseCode(", "/v1/recorder/", "Json::Parse(reply.body"):
                self.assertNotIn(prohibited, source, name)
            self.assertNotRegex(source, r"ZenithApi::(?:capability|expiresAt)\s*=(?!=)")
        self.assertEqual(api.count("request.Start()"), 1)
        self.assertEqual(api.count("Json::Parse(reply.body)"), 1)
        self.assertEqual(api.count("Reply@ Execute("), 1)
        self.assertNotIn("NadeoServices::", api)

    def test_fixed_endpoint_functions_have_consumers(self):
        root = ROOT / "zenith-recorder/src"
        api = (root / "ZenithApi.as").read_text(encoding="utf-8")
        consumers = "\n".join(p.read_text(encoding="utf-8") for p in root.glob("*.as") if p.name != "ZenithApi.as")
        endpoints = set(re.findall(r"^    Reply@ (\w+)\(", api, re.M)) - {"Execute"}
        self.assertEqual(len(endpoints), 15)
        for endpoint in endpoints:
            self.assertEqual(consumers.count("ZenithApi::" + endpoint + "("), 1, endpoint)

    def test_audit_has_no_request_access(self):
        source = (ROOT / "zenith-recorder/src/HttpAudit.as").read_text(encoding="utf-8")
        self.assertIn("bool enabled = false;", source)
        self.assertIn("const uint MaxEntries = 200;", source)
        self.assertNotIn("Net::HttpRequest", source)
        self.assertNotIn("IO::File(", source)
        self.assertNotIn("RecorderPairing::", source)



class CrossFileSourceChecks(unittest.TestCase):
    def setUp(self):
        self.sources = {
            p.name: re.sub(r'//[^\n]*|"(?:[^"\\]|\\.)*"', " ", p.read_text(encoding="utf-8"))
            for p in (ROOT / "zenith-recorder/src").glob("*.as")
        }

    def test_internal_namespace_references_resolve_lexically(self):
        # Detect stale cross-file identifiers after renaming. This is not an
        # AngelScript type, visibility, overload or native signature check.
        namespaces = {}
        for source in self.sources.values():
            match = re.search(r"^namespace (\w+)\s*\{", source, re.M)
            if match:
                namespaces[match[1]] = set(re.findall(
                    r"^    (?:const )?[\w:<>@]+\s+(\w+)\s*(?=[=(;,{])",
                    source, re.M,
                ))
        for name, source in self.sources.items():
            for namespace, symbol in re.findall(r"\b(\w+)::(\w+)", source):
                if namespace in namespaces:
                    self.assertIn(symbol, namespaces[namespace], f"{name}: {namespace}::{symbol}")


    def test_top_level_functions_have_lexical_path_from_callbacks(self):
        # A conservative name-reference graph, including startnew callbacks;
        # not a compiler, and does not prove an actual runtime path.
        functions = {}
        for source in self.sources.values():
            match = re.search(r"^namespace (\w+)", source, re.M)
            namespace = match[1] if match else ""
            indentation = "    " if namespace else ""
            pattern = r"^" + indentation + r"[\w:<>@]+\s+(\w+)\([^;{}]*\)\s*\{"
            for function in re.finditer(pattern, source, re.M):
                depth = 1
                for end in range(function.end(), len(source)):
                    depth += (source[end] == "{") - (source[end] == "}")
                    if depth == 0:
                        break
                functions[(namespace, function[1])] = source[function.end():end]
        pending = [("", name) for name in ("Main", "RenderMenu", "RenderInterface", "OnDestroyed")]
        visited = set()
        while pending:
            key = pending.pop()
            if key in visited or key not in functions:
                continue
            visited.add(key)
            body = functions[key]
            pending.extend(re.findall(r"\b(\w+)::(\w+)\b", body))
            identifiers = re.findall(r"(?<![:\w])(\w+)\b", body)
            pending.extend((key[0], name) for name in identifiers)
            pending.extend(("", name) for name in identifiers)
        self.assertEqual(set(functions) - visited, set())

    def test_no_unreviewed_retention_or_room_debug_probe(self):
        deletion_sites = [
            name for name, source in self.sources.items() if re.search(r"\bIO::Delete\s*\(", source)
        ]
        self.assertEqual(deletion_sites, ["CaptureJournal.as"])
        self.assertIn("bool RetirePrevious(", self.sources["CaptureJournal.as"])
        self.assertFalse(any("Dbg_DumpDeclareForVariables" in source for source in self.sources.values()))

if __name__ == "__main__":
    unittest.main()
