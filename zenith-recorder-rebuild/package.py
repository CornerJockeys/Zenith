from pathlib import Path
import argparse
import hashlib
import re
import tomllib
import zipfile

ROOT = Path(__file__).resolve().parent
PROFILES = {
    "testing": {
        "environment": "testing",
        "apiOrigin": "https://zenith-api-test.zenithtrackmania.workers.dev",
        "root": "ZenithRecorderRebuildTesting",
        "exports": "ZenithRecorderRebuildTestingExports",
    },
    "production": {
        "environment": "production",
        "apiOrigin": "https://zenith-api.zenithtrackmania.workers.dev",
        "root": "ZenithRecorderRebuildProduction",
        "exports": "ZenithRecorderRebuildProductionExports",
    },
}


def package(profile, output):
    manifest = ROOT / "info.toml"
    config = tomllib.loads(manifest.read_text())
    assert set(config) == {"meta", "script"}
    assert set(config["meta"]) == {"name", "author", "category", "version", "siteid"}
    assert config["meta"]["siteid"] == 1016
    assert config["script"] == {"dependencies": ["MLHook", "MLFeedRaceData"]}
    version = config["meta"]["version"]
    assert re.fullmatch(r"\d+\.\d+\.\d+", version)
    sources = sorted((ROOT / "src").glob("*.as"))
    assert len(sources) > 0
    assert {"Main.as", "Config.as", "ZenithAPI.as"}.issubset(p.name for p in sources)
    profile_source = (ROOT / "src" / "Config.as").read_text()
    assert f'const string version = "{version}";' in profile_source
    for key, original in PROFILES["testing"].items():
        old = f'const string {key} = "{original}";'
        assert profile_source.count(old) == 1
        profile_source = profile_source.replace(old, f'const string {key} = "{PROFILES[profile][key]}";')
    for source in sources:
        text = source.read_text()
        if source.name != "ZenithAPI.as":
            assert "Net::" not in text, source
        if source.name != "Config.as":
            assert "https://" not in text and "http://" not in text, source
    output.mkdir(parents=True, exist_ok=True)
    target = output / f"ZenithRecorder-Review-{profile}-{version}.op"
    entries = {"info.toml": manifest.read_bytes()}
    for source in sources:
        entries[source.relative_to(ROOT).as_posix()] = profile_source.encode() if source.name == "Config.as" else source.read_bytes()
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for filename, content in entries.items():
            entry = zipfile.ZipInfo(filename, (1980, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, content)
    with zipfile.ZipFile(target) as archive:
        assert archive.testzip() is None
        assert set(archive.namelist()) == set(entries)
        for filename, content in entries.items():
            assert archive.read(filename) == content
    print(target, hashlib.sha256(target.read_bytes()).hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--profile", choices=PROFILES, default="testing")
    parser.add_argument("--out", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    package(args.profile, args.out)
