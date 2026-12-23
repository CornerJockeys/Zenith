#!/usr/bin/env python3
"""Package a fixed Recorder profile. This is NOT an AngelScript compilation."""
from pathlib import Path
import argparse
import hashlib
import json
import re
import tomllib
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ROOT / "zenith-recorder"
REQUIRED = {
    "RecorderBuild.as", "HttpAudit.as", "Main.as", "CaptureJournal.as", "RaceEvents.as", "GameplayCapture.as",
    "CheckpointSpeed.as", "ZenithApi.as", "Pairing.as", "RecordingDelivery.as", "RoomContext.as", "SessionDiscovery.as", "ReceiptTracking.as", "LocalRecordingManager.as", "RecordingFolders.as", "InstanceValidation.as", "RoomPresence.as",
}
# Production origin is pinned to config/leagues/Zenith/platform.json.
# A profile change must not share credentials or evidence storage with testing.
PROFILES = {
    "testing": {
        "Environment": "testing",
        "ApiBaseUrl": "https://zenith-api-test.zenithtrackmania.workers.dev",
        "DeviceFile": "recorder-device-testing-v1.txt",
        "RecordingsRoot": "ZenithRecorder",
        "ExportsRoot": "ZenithRecorderExports",
    },
    "production": {
        "Environment": "production",
        "ApiBaseUrl": "https://zenith-api.zenithtrackmania.workers.dev",
        "DeviceFile": "recorder-device-production-v1.txt",
        "RecordingsRoot": "ZenithRecorderProduction",
        "ExportsRoot": "ZenithRecorderProductionExports",
    },
}


def profile_source(source: str, profile: str) -> str:
    if profile not in PROFILES:
        raise ValueError("unknown recorder build profile")
    for field, expected in PROFILES["testing"].items():
        original = f'const string {field} = "{expected}";'
        replacement = f'const string {field} = "{PROFILES[profile][field]}";'
        # Refuse to build a silently modified or duplicated profile declaration.
        if source.count(original) != 1 or len(re.findall(
            rf"\bconst\s+string\s+{field}\s*=", source
        )) != 1:
            raise ValueError("unexpected base profile field: " + field)
        source = source.replace(original, replacement, 1)
    return source


# This is Zenith's intentionally small manifest contract, not a complete
# Openplanet manifest schema. Review new fields against authoritative sources
# before extending it.
def read_manifest(path: Path) -> str:
    config = tomllib.loads(path.read_text(encoding="utf-8"))
    if set(config) != {"meta", "script"}:
        raise ValueError("unexpected manifest sections")
    meta = config["meta"]
    script = config["script"]
    if not isinstance(meta, dict) or not isinstance(script, dict):
        raise ValueError("manifest sections must be tables")
    if set(meta) != {"name", "author", "category", "version"}:
        raise ValueError("unexpected Zenith metadata fields; verify the manifest contract")
    for field in ("name", "author", "category"):
        if not isinstance(meta[field], str) or not meta[field].strip():
            raise ValueError("invalid metadata field: " + field)
    version = meta["version"]
    if not isinstance(version, str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("missing or invalid recorder version")
    if script != {"dependencies": ["MLHook", "MLFeedRaceData"]}:
        raise ValueError("unexpected dependency contract")
    return version


def package(output: Path, profile: str = "testing") -> Path:
    platform = json.loads((ROOT / "config/leagues/Zenith/platform.json").read_text(encoding="utf-8"))
    if platform["backend"]["apiBaseUrl"] != PROFILES["production"]["ApiBaseUrl"]:
        raise ValueError("production Recorder origin differs from the league platform configuration")
    manifest = PLUGIN / "info.toml"
    version = read_manifest(manifest)
    instance = (PLUGIN / "src/InstanceValidation.as").read_text(encoding="utf-8")
    if re.findall(r'const string Version = "([^"]+)";', instance) != [version]:
        raise ValueError("instance version must match the manifest")
    paths = sorted((PLUGIN / "src").rglob("*.as"))
    if not REQUIRED.issubset({p.name for p in paths}):
        raise ValueError("missing recorder source")
    if manifest.is_symlink() or any(p.is_symlink() or not p.resolve().is_relative_to(PLUGIN.resolve()) for p in paths):
        raise ValueError("unsafe source path")
    source_profile = PLUGIN / "src" / "RecorderBuild.as"
    profile_bytes = profile_source(source_profile.read_text(encoding="utf-8"), profile).encode("utf-8")
    # Endpoint literals may exist only in the build profile. All network
    # requests must use the same source-owned origin, never a player setting.
    for source in paths:
        if source != source_profile and re.search(r'https?://[^"\s]+', source.read_text(encoding="utf-8")):
            raise ValueError("direct URL outside RecorderBuild.as: " + source.name)
    output.mkdir(parents=True, exist_ok=True)
    target = output / ("ZenithRecorder-" + profile + "-" + version + ".op")
    entries = [manifest] + paths
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for source in entries:
            name = source.relative_to(PLUGIN).as_posix()
            entry = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, profile_bytes if source == source_profile else source.read_bytes())
    with zipfile.ZipFile(target) as archive:
        assert archive.testzip() is None
        assert archive.namelist() == [p.relative_to(PLUGIN).as_posix() for p in entries]
        assert archive.read("info.toml") == manifest.read_bytes()
        assert archive.read("src/RecorderBuild.as") == profile_bytes
    sha = hashlib.sha256(target.read_bytes()).hexdigest()
    target.with_suffix(".op.sha256").write_text(sha + "  " + target.name + "\n", encoding="ascii")
    print(f"{target}: {sha} (source package; runtime untested)")
    return target

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--profile", choices=tuple(PROFILES), default="testing")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    package(args.out or ROOT / "dist" / ("recorder-" + args.profile), args.profile)
