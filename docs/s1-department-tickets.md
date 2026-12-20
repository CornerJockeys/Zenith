# S1 department ticket routing

Disabled unless the production Worker environment has ZENITH_DEPARTMENT_TICKETS_ENABLED=true. Apply migration 0124 before enabling. No new channel IDs or Discord roles are invented. The existing Admissions panel remains unchanged with the flag off. Enable only after confirming the Worker is the sole ticket component owner (do not run a second OPS ticket handler).

New tickets default to General Staff; Dev, Moderation, Mapping, Media, Numbers and Events may be selected. League-scoped active staff assignments (Member/Lead/Head) control admission to the relevant private thread and inbox; General includes all such staff. League administrators retain oversight. Department aliases are explicit. Existing Admissions tickets remain accessible. Staff use the inbox to claim or transfer and the private thread close button to save a transcript, not the generic Resolve action.

Transfer changes the existing thread and inbox, not ticket number or transcript history. It revokes old-only memberships before adding destination members, persists a pending destination on failure, and requires retry to that same department. The source staff retain the minimal inbox item during recovery; they may no longer be thread members. A stale revision, invalid category, empty destination or incomplete membership inventory fails closed. Archived threads must be reopened by authorized Discord staff before transfer can finish. A Worker termination can leave a lease outstanding for up to 30 minutes. Re-enable the flag to finish pending transfers if disabled. A destination with more than 90 staff requires a future pagination/scale review.

Before commissioning:
- Confirm actual D1 department keys and league-scoped assignments for staff.
- Verify bot can create private threads, list/add/remove members and archive them.
- Verify Discord parent permissions: ordinary members may see the parent but not other private threads; Discord Manage Threads and Administrator permissions can bypass private thread membership. Restrict these roles appropriately.
- Verify existing transcript destination privacy for all department categories. This change does not create new transcript channels or department notification channels; staff inbox and private thread remain primary. Do not enable until transcript readers are approved.
- In a sandbox, open General and each department, claim as ordinary staff, deny outsiders, transfer to a different department, verify old access revoked and new access granted, retry simulated failure, close and confirm one transcript. Test legacy Admissions with the flag off.

No main merge, Discord command overwrite, live channel change or deployment from this PR.
