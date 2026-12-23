# Zenith Recorder — v0.0.14 review candidate

A separate, targeted revision of the clean rebuild. The original `zenith-recorder` is unchanged. Prior rebuild: commit `ec35acca246c8cc776f928c6fbe977d15366a384`.

Build the sandbox package with `python3 package.py`. The .op contains only info.toml and the AngelScript sources. Install only one recorder version at a time, with MLHook and MLFeedRaceData. The testing profile retains the clean rebuild's isolated storage directory, so valid sandbox credentials and recordings from that rebuild remain available. Earlier recorder storage is not imported. The HTTP log is available in the plugin menu and on disk.

The production profile is a packaging option, not a release certification. No live backend requests, Openplanet compilation, in-game tests, or publishing were performed for this revision. Version 0.0.14 is listed in the backend source's compatible version set. Whether the deployed worker contains that source must be confirmed in testing.

See DESIGN.md for the system map, AUDIT.md for changes and remaining acceptance, and COPY_REVIEW.md for wording to review personally before packaging for publication.
