-- Staff decisions reference immutable machine verdicts; never replace them.
CREATE TABLE match_verification_staff_actions (
 action_id INTEGER PRIMARY KEY AUTOINCREMENT, league_id TEXT NOT NULL, match_id TEXT NOT NULL,
 case_id TEXT NOT NULL, case_revision INTEGER NOT NULL, input_revision INTEGER NOT NULL,
 action TEXT NOT NULL CHECK(action IN('claim','release','waiting','escalate','resolve','reopen','evidence_reopened')),
 actor_tmid_number INTEGER, note TEXT NOT NULL CHECK(length(note) BETWEEN 1 AND 500),
 recorded_at INTEGER NOT NULL, before_status TEXT NOT NULL, after_status TEXT NOT NULL,
 FOREIGN KEY(case_id,case_revision) REFERENCES match_verification_history(case_id,revision),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id)
);
CREATE INDEX idx_verification_staff_actions ON match_verification_staff_actions(league_id,match_id,action_id);
CREATE TRIGGER verification_staff_actions_no_update BEFORE UPDATE ON match_verification_staff_actions BEGIN SELECT RAISE(ABORT,'verification_staff_action_immutable'); END;
CREATE TRIGGER verification_staff_actions_no_delete BEFORE DELETE ON match_verification_staff_actions BEGIN SELECT RAISE(ABORT,'verification_staff_action_immutable'); END;
CREATE TRIGGER verification_history_no_update BEFORE UPDATE ON match_verification_history BEGIN SELECT RAISE(ABORT,'verification_history_immutable'); END;
CREATE TRIGGER verification_history_no_delete BEFORE DELETE ON match_verification_history BEGIN SELECT RAISE(ABORT,'verification_history_immutable'); END;
