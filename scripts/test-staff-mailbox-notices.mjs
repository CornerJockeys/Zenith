import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {processStaffMailboxNotices,STAFF_MAILBOX_CHANNEL_ID,STAFF_MAILBOX_GUILD_ID} from "../backend/api/src/staff-mailbox-notices.js";
import {DISCORD_APPLICATION_ID} from "../backend/api/src/discord-platform.js";

function fixture() {
  const sql=new DatabaseSync(":memory:");
  sql.exec("CREATE TABLE staff_inbox_items(item_id TEXT PRIMARY KEY,league_id TEXT,status TEXT,created_at INTEGER,updated_at INTEGER)");
  sql.exec(readFileSync(new URL("../backend/api/migrations/0141_staff_mailbox_notices.sql",import.meta.url),"utf8"));
  const db={prepare(statement){return {bind(...args){return {
    async run(){return {meta:{changes:Number(sql.prepare(statement).run(...args).changes)}};},
    async all(){return {results:sql.prepare(statement).all(...args)};}
  };}};}};
  const insert=(id,league="Zenith")=>sql.prepare("INSERT INTO staff_inbox_items VALUES (?,?,'open',100,100)").run(id,league);
  const rows=()=>sql.prepare("SELECT * FROM staff_mailbox_notices ORDER BY notice_id").all();
  return {sql,db,insert,rows};
}
const env={ZENITH_COMPETITION_ENVIRONMENT:"production",DISCORD_APPLICATION_ID,DISCORD_BOT_TOKEN:"test-token"};
function discord(posts,postResult=null){
  return async(url,options)=>{
    if(url.endsWith("/oauth2/applications/@me"))return Response.json({id:DISCORD_APPLICATION_ID,bot:{id:"100000000000000001"}});
    if(url.endsWith("/users/@me"))return Response.json({id:"100000000000000001",bot:true});
    if(url.endsWith("/channels/"+STAFF_MAILBOX_CHANNEL_ID))return Response.json({id:STAFF_MAILBOX_CHANNEL_ID,guild_id:STAFF_MAILBOX_GUILD_ID,type:0});
    assert.equal(url,"https://discord.com/api/v10/channels/"+STAFF_MAILBOX_CHANNEL_ID+"/messages");
    assert.equal(options.method,"POST");
    posts.push(JSON.parse(options.body));
    if(postResult)return postResult();
    return Response.json({id:"100000000000000002",channel_id:STAFF_MAILBOX_CHANNEL_ID});
  };
}
test("queues new and reopened mail once, without historical backfill or other leagues",()=>{
  const f=fixture();f.insert("a");f.insert("other","Other");
  f.sql.exec("UPDATE staff_inbox_items SET status='claimed' WHERE item_id='a'; UPDATE staff_inbox_items SET status='waiting' WHERE item_id='a'; UPDATE staff_inbox_items SET status='open',updated_at=200 WHERE item_id='a'; UPDATE staff_inbox_items SET updated_at=201 WHERE item_id='a'");
  assert.equal(f.rows().length,2);f.sql.close();
});
test("sends only generic notices with all mentions disabled",async()=>{
  const f=fixture();f.insert("private-item");const posts=[];
  const result=await processStaffMailboxNotices(env,f.db,"Zenith",{fetchImpl:discord(posts),now:300});
  assert.equal(result.sent,1);assert.equal(posts.length,1);
  assert.deepEqual(posts[0].allowed_mentions,{parse:[],users:[],roles:[],replied_user:false});
  assert.ok(!JSON.stringify(posts[0]).includes("private-item"));
  assert.equal(f.rows()[0].state,"sent");
  assert.equal((await processStaffMailboxNotices(env,f.db,"Zenith",{fetchImpl:discord(posts),now:301})).sent,0);
  f.sql.close();
});
test("sandbox and unverified destinations never send; ambiguous sends are held",async()=>{
  const f=fixture();f.insert("a");const posts=[];
  assert.equal((await processStaffMailboxNotices({...env,ZENITH_COMPETITION_ENVIRONMENT:"testing"},f.db,"Zenith",{fetchImpl:discord(posts),now:300})).disabled,true);
  assert.equal((await processStaffMailboxNotices({...env,DISCORD_BOT_TOKEN:""},f.db,"Zenith",{fetchImpl:discord(posts),now:300})).retry,1);
  assert.equal(posts.length,0);
  const result=await processStaffMailboxNotices(env,f.db,"Zenith",{fetchImpl:discord(posts,()=>{throw Error("lost response");}),now:600});
  assert.equal(result.uncertain,1);assert.equal(f.rows()[0].state,"uncertain");
  await processStaffMailboxNotices(env,f.db,"Zenith",{fetchImpl:discord(posts),now:900});
  assert.equal(posts.length,1);f.sql.close();
});
test("rate limits retry without creating duplicate mail",async()=>{
  const f=fixture();f.insert("a");const posts=[];
  const result=await processStaffMailboxNotices(env,f.db,"Zenith",{fetchImpl:discord(posts,()=>new Response("",{status:429,headers:{"Retry-After":"500"}})),now:300});
  assert.equal(result.retry,1);assert.equal(f.rows()[0].next_attempt_at,800);
  await processStaffMailboxNotices(env,f.db,"Zenith",{fetchImpl:discord(posts),now:799});
  assert.equal(posts.length,1);f.sql.close();
});
