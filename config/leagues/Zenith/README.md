# Zenith league configuration

This directory is the canonical league configuration boundary for Zenith.

The initial configuration contains Zenith's identity plus empty team and division registries. `platform.json` records the public production identities Zenith owns outside the repository, such as the Nadeo account, Nadeo Club, and Discord application. Secrets and credentials do not belong in this directory.

Competition structure, presentation assets, scrim policy, leaderboards, maps, and season-specific rules should be added here only after they are explicitly defined for Zenith.

Do not seed this directory from MLE data merely to satisfy a consumer. Modules that require data Zenith has not defined yet should remain outside the active Zenith profiles until that data exists.

## Confirmed competitive structure (2026-11-25)

Zenith's current official competition uses 2v2 only, with three rostered players per franchise per skill division. The normal competitive field is two players per franchise, four total. Roster size and active field size are separate. The third rostered player is not inherently a spectator or DNF. Skill divisions are distinct from the competition format; division keys and names remain to be configured. Generic reusable format support and synthetic 3v3 fixtures are not authorization for official Zenith 3v3 competition. Usage allowances, lineup selection/substitution rules, roster exceptions and playoff qualification are separate policy decisions; do not infer them from roster size. Runtime enforcement and season-effective configuration remain implementation work.
