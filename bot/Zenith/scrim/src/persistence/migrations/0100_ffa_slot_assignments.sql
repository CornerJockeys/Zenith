-- Preserve legacy teams; only the explicit FFA policy permits four distinct slots.
ALTER TABLE scrim_side_assignments DROP CONSTRAINT scrim_side_assignments_side_check;
ALTER TABLE scrim_side_assignments ADD CONSTRAINT scrim_side_assignments_side_check
 CHECK ((policy_version='ffa-slot-order-v1' AND side IN ('A','B','C','D'))
 OR (policy_version<>'ffa-slot-order-v1' AND side IN ('A','B')));
CREATE UNIQUE INDEX scrim_side_assignments_ffa_slot_unique
 ON scrim_side_assignments(scrim_id,side) WHERE policy_version='ffa-slot-order-v1';
