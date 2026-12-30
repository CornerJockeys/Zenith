import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {handlePracticeAvailability,normalizePracticeSlots} from '../backend/api/src/scheduling/practice-availability.js';

const db=new DatabaseSync(':memory:');
db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE player_records(league_id TEXT,tmid_number INTEGER,discord_user_id TEXT,discord_name TEXT,tm_name TEXT,tm_account_id TEXT,tmio_url TEXT,membership_status TEXT,created_at INTEGER,updated_at INTEGER,PRIMARY KEY(league_id,tmid_number));
 INSERT INTO player_records VALUES('Zenith',7,'123456789012345678','test','test',NULL,NULL,'active',1,1);
 INSERT INTO player_records VALUES('Zenith',8,'123456789012345679','other','other',NULL,NULL,'inactive',1,1);`);
db.exec(await readFile(new URL('../backend/api/migrations/0139_player_practice_availability.sql',import.meta.url),'utf8'));
const binding={prepare(sql){return {bind(...args){return {
 async first(){return db.prepare(sql).get(...args)??null;},
 async all(){return {results:db.prepare(sql).all(...args)};},
 async run(){return {meta:{changes:Number(db.prepare(sql).run(...args).changes)}};}
};}};}};
const url=new URL('https://example.test/api/activity/practice-availability/mine');
const call=(method,user='123456789012345678',body)=>handlePracticeAvailability(new Request(url,{method,...(body?{body:JSON.stringify(body)}:{})}),url,binding,'Zenith',user);
assert.deepEqual(normalizePracticeSlots([{slot:335,state:2},{slot:0,state:1}]),[{slot:0,state:1},{slot:335,state:2}]);
for(const slots of [[{slot:336,state:1}],[{slot:1,state:3}],[{slot:1,state:1},{slot:1,state:2}]])assert.throws(()=>normalizePracticeSlots(slots));
assert.equal((await call('GET','123456789012345679')).status,403);
assert.deepEqual(await (await call('GET')).json(),{revision:0,slots:[]});
const saved=await call('PUT',undefined,{expectedRevision:0,slots:[{slot:0,state:1},{slot:335,state:2}]});
assert.equal(saved.status,200);assert.equal((await saved.json()).revision,1);
assert.equal((await call('PUT',undefined,{expectedRevision:0,slots:[]})).status,409);
assert.equal((await call('PUT',undefined,{expectedRevision:1,slots:[{slot:-1,state:1}]})).status,400);
assert.equal((await (await call('GET')).json()).slots.length,2);
assert.equal((await call('PUT',undefined,{expectedRevision:1,slots:[]})).status,200);
db.close();
console.log('Standalone practice availability contract verified.');
