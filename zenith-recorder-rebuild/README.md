# Zenith Recorder — clean rebuild

Separate implementation for source review and sandbox testing. The original Zenith Recorder is unchanged.

Build a testing package:

```sh
python3 package.py
```

The generated .op contains only the manifest and AngelScript sources. Install only one recorder version at a time. Install MLHook and MLFeedRaceData. The testing profile uses its own storage directory and requires fresh sandbox device pairing. HTTP log pages are written there and accessible through the HTTP log window. No old recording or credential data is imported.

The production profile is available as a source packaging option; it is not a release certification. Do not publish before the personal audit, Openplanet compilation and in-game testing are complete. The expected backend protocol version remains 0.0.13. The manifest has only name, author, category, version and dependencies.

The system map is in DESIGN.md. Consult AUDIT.md for static checks and unresolved runtime checks.
