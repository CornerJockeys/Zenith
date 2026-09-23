# Zenith league configuration

This directory is the canonical league configuration boundary for Zenith.

The initial configuration contains Zenith's identity plus empty team and division registries. `platform.json` records the public production identities Zenith owns outside the repository, such as the Nadeo account, Nadeo Club, and Discord application. Secrets and credentials do not belong in this directory.

Competition structure, presentation assets, scrim policy, leaderboards, maps, and season-specific rules should be added here only after they are explicitly defined for Zenith.

Do not seed this directory from MLE data merely to satisfy a consumer. Modules that require data Zenith has not defined yet should remain outside the active Zenith profiles until that data exists.
