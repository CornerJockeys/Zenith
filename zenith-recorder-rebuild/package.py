#!/usr/bin/env python3
"""Package the standalone testing candidate; this is not AngelScript compilation."""
from pathlib import Path
import argparse
import hashlib
import re
import tomllib
import zipfile

ROOT = Path(__file__).resolve().parent
REQUIRED = {
    "RecorderBuild.as", "HttpAudit.as", "Main.as", "CaptureJournal.as", "RaceEvents.as",
    "GameplayCapture.as", "CheckpointSpeed.as", "ZenithApi.as", "Pairing.as",
    "RecordingDelivery.as", "RoomContext.as", "SessionDiscovery.as", "ReceiptTracking.as",
    "LocalRecordingManager.as", "RecordingFolders.as", "InstanceValidation.as", "RoomPresence.as",
}
TEST_PROFILE = {
    "Environment": "testing",
    "ApiBaseUrl": "https://zenith-api-test.zenithtrackmania.workers.dev",
    "DeviceFile": "recorder-rebuild-device-testing-v1.txt",
    "RecordingsRoot": "ZenithRecorderRebuild",
    "ExportsRoot": "ZenithRecorderRebuildExports",
}


def validate_profile(source: str) -> None:
    for field, expected in TEST_PROFILE.items():
        declarations = re.findall(rf'\bconst\s+string\s+{field}\s*=\s*"([^"]*)"\s*;', source)
        if declarations != [expected]:
            raise ValueError("unexpected rebuild testing profile field: " + field)
    if set(re.findall(r'https?://[^"\s]+', source)) != {TEST_PROFILE["ApiBaseUrl"]}:
        raise ValueError("unexpected URL in rebuild profile")


# Zenith's deliberately conservative manifest contract, not an official schema.
def read_manifest(path: Path) -> str:
    config = tomllib.loads(path.read_text(encoding="utf-8"))
    if set(config) != {"meta", "script"}:
        raise ValueError("unexpected manifest sections")
    meta, script = config["meta"], config["script"]
    if not isinstance(meta, dict) or not isinstance(script, dict):
        raise ValueError("manifest sections must be tables")
    if set(meta) != {"name", "author", "category", "version"}:
        raise ValueError("unexpected Zenith metadata fields")
    for field in ("name", "author", "category"):
        if not isinstance(meta[field], str) or not meta[field].strip():
            raise ValueError("invalid metadata field: " + field)
    version = meta["version"]
    if not isinstance(version, str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("missing or invalid recorder version")
    if script != {"dependencies": ["MLHook", "MLFeedRaceData"]}:
        raise ValueError("unexpected dependency contract")
    return version


def package(output: Path) -> Path:
    manifest = ROOT / "info.toml"
    version = read_manifest(manifest)
    paths = sorted((ROOT / "src").rglob("*.as"))
    if {p.relative_to(ROOT / "src").as_posix() for p in paths} != REQUIRED:
        raise ValueError("missing or unexpected recorder source")
    if any(p.is_symlink() or not p.resolve().is_relative_to(ROOT) for p in [manifest] + paths):
        raise ValueError("unsafe source path")
    instance = (ROOT / "src/InstanceValidation.as").read_text(encoding="utf-8")
    if re.findall(r'const string Version = "([^"]+)";', instance) != [version]:
        raise ValueError("instance version must match the manifest")
    profile = ROOT / "src/RecorderBuild.as"
    validate_profile(profile.read_text(encoding="utf-8"))
    for source in paths:
        if source != profile and re.search(r'https?://[^"\s]+', source.read_text(encoding="utf-8")):
            raise ValueError("direct URL outside RecorderBuild.as: " + source.name)
    output.mkdir(parents=True, exist_ok=True)
    target = output / ("ZenithRecorder-Rebuild-testing-" + version + ".op")
    entries = {p.relative_to(ROOT).as_posix(): p.read_bytes() for p in [manifest] + paths}
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name, body in entries.items():
            entry = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, body)
    with zipfile.ZipFile(target) as archive:
        if archive.testzip() is not None or archive.namelist() != list(entries):
            raise ValueError("package contents failed verification")
        for name, body in entries.items():
            if archive.read(name) != body:
                raise ValueError("package byte mismatch: " + name)
    sha = hashlib.sha256(target.read_bytes()).hexdigest()
    target.with_suffix(".op.sha256").write_text(sha + "  " + target.name + "\n", encoding="ascii")
    print(f"{target}: {sha} (source package; native runtime untested)")
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Package the isolated Recorder rebuild for testing.")
    parser.add_argument("--out", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    package(args.out)
