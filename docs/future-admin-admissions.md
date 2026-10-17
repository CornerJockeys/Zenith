# Planned Admin → Admissions page (post-BYOT verifier)

Replace the ticket-style review interface for applications with an Admissions page in the Admin area. Keep applications as normal application records rather than tickets. Display a review queue/list of applicants, with each entry headed by the applicant's Discord display name and a section containing each configured question and their corresponding answer. Provide **Approve**, **Deny**, and **Defer** actions. Defer means leave the application pending for later decision, not reject or discard it.

Use current application authorization, audit logs, and existing admission status transitions where possible; do not invent a new approval path. Revisit when reorganizing the long Admin tab into subpages (Overview, League, Teams, Competition, Players, Admissions, Discord). Existing functionality should remain operational until the redesign ships.

Not implemented in this PR.
