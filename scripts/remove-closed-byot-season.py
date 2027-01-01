"""Guarded one-time removal of the closed BYOT season. Defaults to read-only."""
import json
import os
import sqlite3
import subprocess

BASE = ['npx', '--yes', 'wrangler@4.125.0']
def run(args):
    p = subprocess.run(BASE + args, capture_output=True, text=True, timeout=240)
    if p.returncode:
        raise RuntimeError('Wrangler operation failed; inspect D1 state before retrying')
    return p.stdout

def query(sql):
    return [r for item in json.loads(run(['d1','execute','zenith-prod','--remote','--json','--command',sql])) for r in item.get('results',[])]

def ident(s):
    return '"' + s.replace('"','""') + '"'

def literal(s):
    return "'" + s.replace("'","''") + "'"

schema = query("SELECT name,sql FROM sqlite_master WHERE type='table' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'")
columns, foreign = {}, {}
for row in schema:
    db = sqlite3.connect(':memory:')
    try:
        db.execute(row['sql'])
        name = row['name']
        columns[name] = list(db.execute('PRAGMA table_info('+ident(name)+')'))
        foreign[name] = list(db.execute('PRAGMA foreign_key_list('+ident(name)+')'))
    finally:
        db.close()

names = {name: {c[1] for c in cols} for name,cols in columns.items()}
allowed = {'seasons', 'season_registrations', 'season_roster_memberships'}
for name in allowed:
    if not {'league_id','season_id'} <= names.get(name,set()):
        raise RuntimeError('Unexpected target schema')

# All season-scoped tables and all incoming foreign keys to the three
# target tables must be clear of other references. Check again in the
# deletion statement's trigger to protect against concurrent writes.
checks = []
for name, cols in names.items():
    if 'season_id' in cols and name not in allowed:
        where = "season_id='BYOT'" + (" AND league_id='Zenith'" if 'league_id' in cols else "")
        checks.append(('season_scope:'+name, 'SELECT 1 FROM '+ident(name)+' WHERE '+where))
    groups = {}
    for fk in foreign[name]:
        groups.setdefault(fk[0],[]).append(fk)
    for group in groups.values():
        group.sort(key=lambda f:f[1])
        parent = group[0][2]
        if parent not in allowed or (parent == 'seasons' and name in allowed - {'seasons'}):
            continue
        pk = [c[1] for c in sorted(columns[parent],key=lambda c:c[5]) if c[5]]
        pairs = []
        for fk in group:
            dest = fk[4] or (pk[fk[1]] if fk[1]<len(pk) else None)
            if not dest:
                raise RuntimeError('Unresolved foreign key')
            pairs.append('c.'+ident(fk[3])+'=p.'+ident(dest))
        sql = 'SELECT 1 FROM '+ident(name)+' c JOIN '+ident(parent)+' p ON '+' AND '.join(pairs)+" WHERE p.league_id='Zenith' AND p.season_id='BYOT'"
        checks.append(('foreign_key:'+name+':'+parent,sql))

def scalar(sql):
    rows = query(sql)
    return next(iter(rows[0].values())) if rows else None

season = query("SELECT season_id,status,created_at FROM seasons WHERE league_id='Zenith' AND season_id IN ('BYOT','beta') ORDER BY season_id")
expected = [{'season_id':'BYOT','status':'closed','created_at':1791787335},{'season_id':'beta','status':'active','created_at':1797648767}]
if season != expected:
    raise RuntimeError('Season identity or status changed; stopping')
roster = scalar("SELECT COUNT(*) FROM season_roster_memberships WHERE league_id='Zenith' AND season_id='BYOT'")
registrations = query("SELECT status,COUNT(*) AS n FROM season_registrations WHERE league_id='Zenith' AND season_id='BYOT' GROUP BY status")
if roster != 5 or registrations != [{'status':'withdrawn','n':1}]:
    raise RuntimeError('Target record counts changed; stopping')
for start in range(0,len(checks),20):
    group = checks[start:start+20]
    sql = 'SELECT '+','.join('(SELECT COUNT(*) FROM ('+q+')) AS '+ident(str(i)) for i,(_,q) in enumerate(group))
    counts = query(sql)[0]
    unexpected = [group[int(i)][0] for i,n in counts.items() if n]
    if unexpected:
        raise RuntimeError('Unexpected dependencies: '+','.join(unexpected))

print(json.dumps({'mode':'apply' if os.environ.get('APPLY')=='true' else 'preflight','target':'Zenith/BYOT','season_rows':1,'roster_rows':roster,'withdrawn_registration_rows':1,'dependency_checks':len(checks)}))
if os.environ.get('APPLY') != 'true':
    raise SystemExit(0)

bookmark = run(['d1','time-travel','info','zenith-prod'])
if 'bookmark' not in bookmark.lower():
    raise RuntimeError('No recovery bookmark')
print('D1 recovery bookmark captured in workflow logs')
with open(os.path.join(os.environ['RUNNER_TEMP'],'zenith-d1-pre-byot-removal.txt'),'w') as out:
    out.write(bookmark)
print('D1 recovery bookmark saved for restricted operator recovery')
trigger = 'one_time_remove_closed_byot_202701'
if query("SELECT name FROM sqlite_master WHERE type='trigger' AND name="+literal(trigger)):
    raise RuntimeError('Removal trigger already exists')
guards = [
    "SELECT RAISE(ABORT,'wrong target') WHERE OLD.league_id<>'Zenith' OR OLD.season_id<>'BYOT' OR OLD.status<>'closed' OR OLD.created_at<>1791787335",
    "SELECT RAISE(ABORT,'active beta missing') WHERE NOT EXISTS (SELECT 1 FROM seasons WHERE league_id='Zenith' AND season_id='beta' AND status='active')",
    "SELECT RAISE(ABORT,'roster changed') WHERE (SELECT COUNT(*) FROM season_roster_memberships WHERE league_id='Zenith' AND season_id='BYOT')<>5",
    "SELECT RAISE(ABORT,'registration changed') WHERE (SELECT COUNT(*) FROM season_registrations WHERE league_id='Zenith' AND season_id='BYOT')<>1 OR NOT EXISTS (SELECT 1 FROM season_registrations WHERE league_id='Zenith' AND season_id='BYOT' AND status='withdrawn')"
]
guards.extend("SELECT RAISE(ABORT,'unexpected dependency') WHERE EXISTS ("+q+")" for _,q in checks)
body = '; '.join(guards)+ "; DELETE FROM season_roster_memberships WHERE league_id='Zenith' AND season_id='BYOT'; DELETE FROM season_registrations WHERE league_id='Zenith' AND season_id='BYOT';"
create = 'CREATE TRIGGER '+ident(trigger)+" BEFORE DELETE ON seasons WHEN OLD.league_id='Zenith' AND OLD.season_id='BYOT' BEGIN "+body+' END'
created = False
try:
    query(create)
    created = True
    query("DELETE FROM seasons WHERE league_id='Zenith' AND season_id='BYOT' AND status='closed' AND created_at=1791787335")
finally:
    if created:
        query('DROP TRIGGER '+ident(trigger))
remaining = query("SELECT season_id,status FROM seasons WHERE league_id='Zenith' AND season_id IN ('BYOT','beta')")
if remaining != [{'season_id':'beta','status':'active'}]:
    raise RuntimeError('Post-delete season verification failed')
print('Closed BYOT removed; active beta season verified')
