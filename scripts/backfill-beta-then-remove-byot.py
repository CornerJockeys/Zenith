"""One-time operator-approved Beta registration backfill, then closed BYOT removal."""
import json, os, subprocess, sys

BASE = ['npx','--yes','wrangler@4.125.0']
def run(args):
    p = subprocess.run(BASE+args,capture_output=True,text=True,timeout=240)
    if p.returncode:
        raise RuntimeError('Wrangler operation failed; inspect production state before retrying')
    return p.stdout
def query(sql):
    return [r for item in json.loads(run(['d1','execute','zenith-prod','--remote','--json','--command',sql])) for r in item.get('results',[])]
def rows(sql):
    return query(sql)
def verify_before():
    seasons=rows("SELECT season_id,status,created_at FROM seasons WHERE league_id='Zenith' AND season_id IN ('BYOT','beta') ORDER BY season_id")
    if seasons != [{'season_id':'BYOT','status':'closed','created_at':1791787335},{'season_id':'beta','status':'active','created_at':1797648767}]:
        raise RuntimeError('Season scope changed')
    players=rows("SELECT p.tmid_number,p.membership_status,r.status AS registration FROM player_records p LEFT JOIN season_registrations r ON r.league_id=p.league_id AND r.tmid_number=p.tmid_number AND r.season_id='beta' WHERE p.league_id='Zenith' ORDER BY p.tmid_number")
    if [p['tmid_number'] for p in players] != list(range(1,25)):
        raise RuntimeError('Canonical TMID set changed')
    counts={}
    for p in players:
        key=(p['membership_status'],p['registration'])
        counts[key]=counts.get(key,0)+1
    if counts != {('active','active'):12,('active',None):4,('inactive',None):8}:
        raise RuntimeError('Membership or registration counts changed')
    return [p['tmid_number'] for p in players if p['registration'] is None]

missing=verify_before()
# Verify the deletion is still safe before modifying any registrations.
subprocess.run([sys.executable,'../../scripts/remove-closed-byot-season.py'],env={**os.environ,'APPLY':'false'},check=True)
print(json.dumps({'mode':os.environ.get('APPLY','false'),'missing_beta':len(missing),'canonical_tmids':24}))
if os.environ.get('APPLY') != 'true':
    raise SystemExit(0)
bookmark=run(['d1','time-travel','info','zenith-prod'])
if 'bookmark' not in bookmark.lower():
    raise RuntimeError('No D1 recovery bookmark')
with open(os.path.join(os.environ['RUNNER_TEMP'],'zenith-d1-recovery.txt'),'w') as out:
    out.write(bookmark)
print('D1 recovery bookmark saved for restricted operator recovery')
trigger='one_time_beta_registration_backfill_202701'
if query("SELECT name FROM sqlite_master WHERE type='trigger' AND name='"+trigger+"'"):
    raise RuntimeError('Backfill trigger already exists')
ids=','.join(str(n) for n in missing)
create="""CREATE TRIGGER one_time_beta_registration_backfill_202701
AFTER INSERT ON season_registrations
WHEN NEW.league_id='Zenith' AND NEW.season_id='beta'
BEGIN
  SELECT RAISE(ABORT,'unexpected backfill target') WHERE NEW.tmid_number NOT IN ("""+ids+""")
    OR NOT EXISTS (SELECT 1 FROM seasons WHERE league_id='Zenith' AND season_id='beta' AND status='active')
    OR NOT EXISTS (SELECT 1 FROM player_records WHERE league_id='Zenith' AND tmid_number=NEW.tmid_number AND membership_status IN ('active','inactive'));
  UPDATE player_records SET membership_status='active',updated_at=MAX(updated_at,NEW.updated_at)
    WHERE league_id='Zenith' AND tmid_number=NEW.tmid_number AND membership_status='inactive';
END"""
created=False
try:
    query(create)
    created=True
    query("""INSERT INTO season_registrations (league_id,season_id,tmid_number,status,registered_at,withdrawn_at,updated_at)
      SELECT league_id,'beta',tmid_number,'active',unixepoch(),NULL,unixepoch() FROM player_records
      WHERE league_id='Zenith' AND tmid_number IN ("""+ids+""") AND membership_status IN ('active','inactive')
      AND NOT EXISTS (SELECT 1 FROM season_registrations r WHERE r.league_id='Zenith' AND r.season_id='beta' AND r.tmid_number=player_records.tmid_number)""")
finally:
    if created:
        query('DROP TRIGGER '+trigger)
verified=query("""SELECT COUNT(*) AS n FROM season_registrations r JOIN player_records p
  ON p.league_id=r.league_id AND p.tmid_number=r.tmid_number
  WHERE r.league_id='Zenith' AND r.season_id='beta' AND r.status='active' AND p.membership_status='active' AND p.tmid_number BETWEEN 1 AND 24""")
if verified != [{'n':24}]:
    raise RuntimeError('Beta backfill verification failed; deletion not started')
print('Verified 24 active Beta registrations; starting approved BYOT removal')
subprocess.run([sys.executable,'../../scripts/remove-closed-byot-season.py'],env={**os.environ,'APPLY':'true'},check=True)
print('Backfill and BYOT removal completed')
