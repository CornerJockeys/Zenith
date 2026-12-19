#!/usr/bin/env python3
"""Package the sandbox recorder source. This is NOT an AngelScript compilation."""
from pathlib import Path
import argparse
import hashlib
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ROOT / "zenith-recorder"
REQUIRED = {
    "Main.as", "CaptureJournal.as", "RaceEvents.as", "GameplayCapture.as",
    "CheckpointSpeed.as", "Pairing.as", "RecordingDelivery.as", "RoomContext.as", "SessionDiscovery.as", "ReceiptTracking.as", "LocalRecordingManager.as", "RecordingFolders.as", "InstanceValidation.as", "RoomPresence.as",
}
SANDBOX_URL = "https://zenith-api-test.zenithtrackmania.workers.dev"

def package(output: Path) -> Path:
    manifest = PLUGIN / "info.toml"
    config = manifest.read_text(encoding="utf-8")
    version_match = re.search(r'^version\s*=\s*"([0-9]+\.[0-9]+\.[0-9]+)"\s*$', config, re.M)
    if not version_match:
        raise ValueError("missing recorder version")
    if not re.search(r'^dependencies\s*=\s*\["MLHook", "MLFeedRaceData"\]\s*$', config, re.M):
        raise ValueError("unexpected dependency contract")
    paths = sorted((PLUGIN / "src").rglob("*.as"))
    if not REQUIRED.issubset({p.name for p in paths}):
        raise ValueError("missing recorder source")
    if manifest.is_symlink() or any(p.is_symlink() or not p.resolve().is_relative_to(PLUGIN.resolve()) for p in paths):
        raise ValueError("unsafe source path")
    pairing = (PLUGIN / "src" / "Pairing.as").read_text(encoding="utf-8")
    if not re.search(r'const string baseUrl\s*=\s*"' + re.escape(SANDBOX_URL) + r'"\s*;', pairing):
        raise ValueError("recorder is not pinned to the sandbox endpoint")
    output.mkdir(parents=True, exist_ok=True)
    target = output / ("ZenithRecorder-testing-" + version_match.group(1) + ".op")
    entries = [manifest] + paths
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for source in entries:
            name = source.relative_to(PLUGIN).as_posix()
            entry = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, source.read_bytes())
    with zipfile.ZipFile(target) as archive:
        assert archive.testzip() is None
        assert archive.namelist() == [p.relative_to(PLUGIN).as_posix() for p in entries]
        assert archive.read("info.toml") == manifest.read_bytes()
    sha = hashlib.sha256(target.read_bytes()).hexdigest()
    target.with_suffix(".op.sha256").write_text(sha + "  " + target.name + "\n", encoding="ascii")
    print(f"{target}: {sha} (source package; runtime untested)")
    return target

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=ROOT / "dist" / "recorder-testing")
    package(parser.parse_args().out)
