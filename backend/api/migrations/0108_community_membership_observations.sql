-- Community admission is owned by the external Discord rules bot.
-- No foreign key to player_records: admitted members need not have a TMID.
CREATE TABLE community_membership_observations (
 league_id TEXT NOT NULL, discord_user_id TEXT NOT NULL,
 member_role_id TEXT NOT NULL,
 observation_source TEXT NOT NULL CHECK(observation_source IN('verification','reconciliation')),
 is_member INTEGER NOT NULL CHECK(is_member IN(0,1)),
 first_member_observed_at INTEGER NOT NULL,
 last_verified_at INTEGER NOT NULL,
 last_changed_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,discord_user_id),
 CHECK(first_member_observed_at<=last_verified_at),
 CHECK(last_changed_at<=last_verified_at)
);
CREATE TABLE community_membership_events (
 event_id INTEGER PRIMARY KEY AUTOINCREMENT,
 league_id TEXT NOT NULL, discord_user_id TEXT NOT NULL,
 member_role_id TEXT NOT NULL,
 event_type TEXT NOT NULL CHECK(event_type IN('first_observed','member_lost','member_restored')),
 observed_at INTEGER NOT NULL,
 source TEXT NOT NULL CHECK(source IN('verification','reconciliation')),
 FOREIGN KEY(league_id,discord_user_id) REFERENCES community_membership_observations(league_id,discord_user_id)
);
CREATE INDEX community_membership_history ON community_membership_events(league_id,discord_user_id,event_id);
CREATE TRIGGER community_membership_event_no_update BEFORE UPDATE ON community_membership_events
 BEGIN SELECT RAISE(ABORT,'community_membership_event_immutable'); END;
CREATE TRIGGER community_membership_first_observation AFTER INSERT ON community_membership_observations
 BEGIN INSERT INTO community_membership_events(league_id,discord_user_id,member_role_id,event_type,observed_at,source)
 VALUES(NEW.league_id,NEW.discord_user_id,NEW.member_role_id,'first_observed',NEW.first_member_observed_at,NEW.observation_source); END;
CREATE TRIGGER community_membership_transition AFTER UPDATE OF is_member ON community_membership_observations
 WHEN OLD.is_member<>NEW.is_member
 BEGIN INSERT INTO community_membership_events(league_id,discord_user_id,member_role_id,event_type,observed_at,source)
 VALUES(NEW.league_id,NEW.discord_user_id,NEW.member_role_id,CASE WHEN NEW.is_member=1 THEN 'member_restored' ELSE 'member_lost' END,NEW.last_changed_at,NEW.observation_source); END;
