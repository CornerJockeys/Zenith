import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {carrySeasonRegistrations} from "../backend/api/src/season-registration-carry-forward.js";

function fixture() {
  const sql=new DatabaseSync(":memory:");
  sql.exec(`
    CREATE TABLE seasons(league_id TEXT,season_id TEXT,status TEXT,created_at INTEGER,
      PRIMARY KEY(league_id,season_id));
    CREATE TABLE player_records(league_id TEXT,tmid_number INTEGER,membership_status TEXT,
      PRIMARY KEY(league_id,tmid_number));
    CREATE TABLE season_registrations(league_id TEXT,season_id TEXT,tmid_number INTEGER,
      status TEXT,registered_at INTEGER,withdrawn_at INTEGER,updated_at INTEGER,
      PRIMARY KEY(league_id,season_id,tmid_number));
    INSERT INTO seasons VALUES ('L','older','closed',1),('L','prior','active',2),('L','next','planned',3),
      ('OTHER','prior','active',2),('OTHER','next','planned',3);
    INSERT INTO player_records VALUES ('L',1,'active'),('L',2,'active'),('L',3,'banned'),
      ('L',4,'active'),('L',5,'inactive'),('L',6,'active'),('OTHER',1,'active');
    INSERT INTO season_registrations VALUES
      ('L','older',6,'active',1,NULL,1),
      ('L','prior',1,'active',2,NULL,2),('L','prior',2,'withdrawn',2,2,2),
      ('L','prior',3,'active',2,NULL,2),('L','prior',4,'active',2,NULL,2),
      ('L','prior',5,'active',2,NULL,2),('L','next',4,'withdrawn',3,3,3),
      ('OTHER','prior',1,'active',2,NULL,2);
  `);
  const db={prepare(statement){return {bind(...args){return {run(){return sql.prepare(statement).run(...args);}};}};}};
  const carry=()=>carrySeasonRegistrations(db,"L","next",10).run();
  const rows=()=>sql.prepare("SELECT tmid_number,status,registered_at,withdrawn_at FROM season_registrations WHERE league_id='L' AND season_id='next' ORDER BY tmid_number").all().map(r=>({...r}));
  return {sql,db,carry,rows};
}
test("copies only active eligible registrations from the preceding season",()=>{
  const f=fixture();
  assert.equal(f.carry().changes,1);
  assert.deepEqual(f.rows(),[
    {tmid_number:1,status:"active",registered_at:10,withdrawn_at:null},
    {tmid_number:4,status:"withdrawn",registered_at:3,withdrawn_at:3},
  ]);
  assert.equal(f.carry().changes,0);
  f.sql.close();
});
test("does not copy into closed seasons or from a more recent season",()=>{
  const f=fixture();
  f.sql.exec("UPDATE seasons SET status='closed' WHERE league_id='L' AND season_id='next'");
  assert.equal(f.carry().changes,0);
  f.sql.exec("UPDATE seasons SET status='active' WHERE league_id='L' AND season_id='next'; UPDATE seasons SET created_at=20 WHERE league_id='L' AND season_id='prior'; UPDATE seasons SET created_at=30 WHERE league_id='L' AND season_id='older'");
  assert.equal(f.carry().changes,0);
  f.sql.close();
});
test("can fill a previously activated target without overwriting existing registrations",()=>{
  const f=fixture();
  f.sql.exec("UPDATE seasons SET status='closed' WHERE league_id='L' AND season_id='prior'; UPDATE seasons SET status='active' WHERE league_id='L' AND season_id='next'");
  assert.equal(f.carry().changes,1);
  assert.equal(f.rows()[1].status,"withdrawn");
  f.sql.close();
});
