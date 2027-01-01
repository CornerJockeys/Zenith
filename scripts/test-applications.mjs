import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getMyApplication,
  getApplicationForReview,
  reviewApplication,
  submitApplication,
} from '../backend/api/src/applications.js';
import { registerPlayer } from '../backend/api/src/player-records.js';
import { listStaffInbox } from '../backend/api/src/staff-inbox.js';
import { handleActivityApi } from '../backend/api/src/activity-http.js';
import { processSeasonRegistrationNotices } from '../backend/api/src/season-registration-notices.js';
import { DISCORD_APPLICATION_ID, STAFF_GUILD_ID, LEAGUE_GUILD_ID, PLAYER_REGISTRATION_CONFIG, SEASON_REGISTRATION_NOTICE_CONFIG } from '../backend/api/src/discord-platform.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(repoRoot, 'backend', 'api', 'migrations');
const migrations = await Promise.all(
  ['0001_ops_control.sql', '0002_player_registry.sql', '0003_ticketing.sql', '0004_beta_operations.sql', '0106_season_registration_applications.sql', '0107_season_registration_approval.sql', '0111_season_registration_notices.sql', '0112_application_review_audit.sql', '0115_season_registration_approval_notices.sql', '0123_registration_sheet_export.sql']
    .map((name) => readFile(path.join(migrationsDir, name), 'utf8')),
);

const sqlite = new DatabaseSync(':memory:');
for (const migration of migrations) sqlite.exec(migration);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function createD1Adapter(db) {
  const adapter = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async run() {
              if (/\bRETURNING\b/i.test(sql)) {
                const before = db.prepare('SELECT total_changes() AS n').get().n;
                const results = db.prepare(sql).all(...values);
                const changes = db.prepare('SELECT total_changes() AS n').get().n - before;
                return { success: true, results, meta: { changes } };
              }
              const result = db.prepare(sql).run(...values);
              return { success: true, meta: { changes: Number(result.changes ?? 0) } };
            },
            async first() {
              return db.prepare(sql).get(...values) ?? null;
            },
            async all() {
              return { results: db.prepare(sql).all(...values) };
            },
          };
        },
      };
    },
    async batch(statements) {
      const results = [];
      for (const statement of statements) {
        results.push(await statement.run());
      }
      return results;
    },
  };
  return adapter;
}

const now = Math.floor(Date.now() / 1000);
const reviewerAccountId = '11111111-1111-4111-8111-111111111111';
const applicantAccountId = '22222222-2222-4222-8222-222222222222';
const reviewerDiscordId = '100000000000000001';
const applicantDiscordId = '100000000000000002';

sqlite.prepare(
  `INSERT INTO player_records (
    league_id, tmid_number, discord_user_id, discord_name, tm_name,
    tmio_url, tm_account_id, created_by_discord_user_id,
    membership_status, created_at, updated_at
  ) VALUES (?, 1, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
).run(
  'Zenith',
  reviewerDiscordId,
  'Reviewer',
  'ReviewerTM',
  `https://trackmania.io/#/player/${reviewerAccountId}`,
  reviewerAccountId,
  reviewerDiscordId,
  now,
  now,
);

sqlite.prepare(
  `INSERT INTO player_tmid_sequences (league_id, next_tmid_number)
   VALUES ('Zenith', 2)`,
).run();

const db = createD1Adapter(sqlite);
const env = {
  OPS_CONTROL_DB: db,
  TMIO_USER_AGENT: 'Zenith-Test',
  DISCORD_BOT_TOKEN: 'synthetic-test-token',
};

const makeRegistrationRequest = (discordId, discordName, accountId) => new Request(
  'https://zenith.internal/v1/players',
  { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({discordId, discordName, tmioLink: `https://trackmania.io/#/player/${accountId}`}) },
);

const originalFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const value = String(url);
  if (value.includes('/guilds/') && value.includes('/members/')) return Response.json({roles: ['1551675104575098940'], pending: false});
  if (value.includes(applicantAccountId) || value.includes(reviewerAccountId)) {
    const accountId = value.includes(applicantAccountId) ? applicantAccountId : reviewerAccountId;
    return new Response(
      JSON.stringify({
        accountid: accountId,
        displayname: accountId === applicantAccountId ? 'ApplicantTM' : 'ReviewerTM',
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  }

  throw new Error(`unexpected fetch: ${value}`);
};

try {
  const premature = await registerPlayer(makeRegistrationRequest(
    applicantDiscordId, 'Applicant Discord', applicantAccountId,
  ), env, 'Zenith', applicantDiscordId);
  assert(premature.status === 403 && (await premature.json()).error === 'season_registration_review_required',
    'unadmitted applicant was allowed to register');
  assert(sqlite.prepare('SELECT COUNT(*) AS count FROM player_records').get().count === 1,
    'pre-admission registration allocated a TMID');

  const applicationRequest = new Request(
    'https://zenith.test/api/activity/application',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        age: 18,
        tmioLink: `https://trackmania.io/#/player/${applicantAccountId}`,
        answers: {
          question_1: 'Answer one',
          question_2: 'Answer two',
          question_3: 'Answer three',
        },
      }),
    },
  );

  const submitted = await submitApplication(
    applicationRequest,
    db,
    'Zenith',
    applicantDiscordId,
    'Applicant Discord',
    env,
  );
  assert(submitted.ok, 'application submission failed');
  const submittedBody = await submitted.json();
  assert(
    submittedBody.application?.status === 'submitted',
    'eligible application did not enter submitted state',
  );

  const applicationId = submittedBody.application?.applicationId;
  assert(applicationId, 'application id missing after submission');

  const inbox = sqlite.prepare(
    `SELECT owner_department, status, title, summary
     FROM staff_inbox_items
     WHERE item_id = ?`,
  ).get(`application:${applicationId}`);
  assert(
    inbox?.owner_department === 'administration',
    'application was not routed to stable Administration department key',
  );
  assert(inbox?.status === 'open', 'application Staff Inbox item was not opened');
  assert(inbox?.title === 'Application: Applicant Discord', 'application title did not use applicant name');
  assert(inbox?.summary?.includes('Applicant Discord'), 'applicant name missing from inbox summary');
  assert(!inbox?.summary?.includes(applicantDiscordId), 'applicant Discord ID leaked into inbox summary');
  // An application submitted before this fix may still contain a legacy ID
  // in its stored summary. Staff reads must project the persisted name instead.
  sqlite.prepare(`UPDATE staff_inbox_items SET title = ?, summary = ? WHERE item_id = ?`)
    .run(`Application ${applicationId}`, `Submitted by Discord user ${applicantDiscordId}`,
      `application:${applicationId}`);
  sqlite.prepare(`INSERT INTO league_admins
    (league_id, tmid_number, status, granted_by_tmid_number, granted_at, updated_at)
    VALUES ('Zenith', 1, 'active', 1, ?, ?)`).run(now, now);
  const staffInbox = await listStaffInbox(db, 'Zenith', reviewerDiscordId,
    new URL('https://zenith.test/api/activity/staff/inbox'));
  assert(staffInbox.ok, 'staff inbox could not be listed');
  const staffItem = (await staffInbox.json()).items.find(item =>
    item.itemId === `application:${applicationId}`);
  assert(staffItem?.title === 'Application: Applicant Discord',
    'legacy inbox title was not shown with applicant name');
  assert(staffItem?.summary?.includes('Applicant Discord') &&
      !staffItem.summary.includes(applicantDiscordId),
    'legacy inbox summary exposed raw Discord ID');


  const reviewRequest = new Request(
    'https://zenith.test/api/activity/staff/applications/review',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'accept',
        note: 'Welcome to Zenith.',
      }),
    },
  );

  const accepted = await reviewApplication(
    reviewRequest,
    env,
    db,
    'Zenith',
    reviewerDiscordId,
    1,
    applicationId,
  );
  assert(accepted.ok, 'application acceptance failed');
  const acceptedBody = await accepted.json();
  assert(
    acceptedBody.application?.status === 'accepted',
    'application was not marked accepted',
  );
  assert(acceptedBody.application?.acceptedTmid === null,
    'admission allocated a TMID before registration');
  assert(sqlite.prepare('SELECT COUNT(*) AS count FROM player_records').get().count === 1,
    'admission prematurely created a player record');

  const reviewPayload = await getApplicationForReview(db, 'Zenith', applicationId);
  const reviewBody = await reviewPayload.json();
  assert(reviewBody.application?.discordName === 'Applicant Discord', 'review lost applicant name');
  assert(reviewBody.application.ageEligibility === '16_plus' && !Object.hasOwn(reviewBody.application,'age'),
    'staff review must expose age category only');
  assert(!Object.hasOwn(reviewBody.application, 'discordUserId'),
    'review response exposed unnecessary raw Discord ID');

  const directAfterLegacy = await registerPlayer(makeRegistrationRequest(
    applicantDiscordId, 'Applicant Discord', applicantAccountId,
  ), env, 'Zenith', applicantDiscordId);
  assert(directAfterLegacy.status === 403 &&
    (await directAfterLegacy.json()).error === 'season_registration_review_required',
    'historical admission bypassed season approval');
  assert(sqlite.prepare('SELECT COUNT(*) AS count FROM player_records').get().count === 1,
    'historical admission allowed identity allocation');
  const historical = await getMyApplication(db, 'Zenith', applicantDiscordId);
  assert((await historical.json()).application?.acceptedTmid === null,
    'historical admission unexpectedly acquired a TMID');

  sqlite.prepare(`INSERT INTO applications
    (application_id, league_id, discord_user_id, discord_name, tm_account_id, status, created_at, updated_at)
    VALUES (?, 'Zenith', ?, 'Reviewer', ?, 'accepted', ?, ?)`
  ).run('legacy-reviewer-admission', reviewerDiscordId, reviewerAccountId, now, now);
  const legacy = await registerPlayer(makeRegistrationRequest(
    reviewerDiscordId, 'Reviewer', reviewerAccountId,
  ), env, 'Zenith', reviewerDiscordId);
  const legacyBody = await legacy.json();
  assert(legacy.ok && !legacyBody.created && legacyBody.player?.tmid === 'TM1',
    'registration failed to preserve existing TM1');
  assert(sqlite.prepare('SELECT next_tmid_number FROM player_tmid_sequences WHERE league_id=?').get('Zenith').next_tmid_number === 2,
    'registration changed the TMID sequence unexpectedly');

  const resolvedInbox = sqlite.prepare(
    `SELECT status, resolved_by_tmid_number
     FROM staff_inbox_items
     WHERE item_id = ?`,
  ).get(`application:${applicationId}`);
  assert(resolvedInbox?.status === 'resolved', 'application inbox item was not resolved');
  assert(
    resolvedInbox?.resolved_by_tmid_number === 1,
    'application review was not attributed to reviewer TMID',
  );

  // Seasonal approval owns allocation; subsequent seasons preserve identity and scope writes.
  sqlite.prepare(`INSERT INTO seasons
    (league_id,season_id,name,status,created_by_tmid_number,created_at,updated_at)
    VALUES ('Zenith',? ,? ,? ,1,?,?)`).run('s1','Season 1','active',now,now);
  sqlite.prepare(`INSERT INTO seasons
    (league_id,season_id,name,status,created_by_tmid_number,created_at,updated_at)
    VALUES ('Zenith',? ,? ,? ,1,?,?)`).run('s2','Season 2','registration',now,now);
  const submitSeason = async (seasonId, discordId, accountId, age=18) => {
    const request = new Request('https://zenith.test/api/activity/application', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({age,tmioLink:`https://trackmania.io/#/player/${accountId}`,
        answers:{question_1:'Answer one',question_2:'Answer two',question_3:'Answer three'}})
    });
    const response = await submitApplication(request,db,'Zenith',discordId,'Season Player',env,seasonId);
    assert(response.ok,'season submission failed');
    return (await response.json()).application.applicationId;
  };
  const approveSeason = (id) => reviewApplication(new Request('https://zenith.test/review',{
    method:'POST',body:JSON.stringify({action:'accept'})
  }),env,db,'Zenith',reviewerDiscordId,1,id);
  const first = await submitSeason('s1',applicantDiscordId,applicantAccountId);
  const second = await submitSeason('s2',applicantDiscordId,applicantAccountId);
  assert(first !== second,'season drafts collided');
  let duplicateBlocked=false;
  try {
    sqlite.prepare("INSERT INTO applications(application_id,league_id,discord_user_id,season_id,status,created_at,updated_at) VALUES('duplicate-test','Zenith',?,'s1','draft',?,?)")
      .run(applicantDiscordId,now,now);
  } catch(error) { duplicateBlocked=String(error.message).includes('UNIQUE constraint failed'); }
  assert(duplicateBlocked,'database permitted a second open application for the same Discord account and season');
  const approval = await approveSeason(first);
  assert(approval.ok && (await approval.json()).application.acceptedTmid === 'TM2','first season approval did not allocate TM2');
  const seasonalInbox = sqlite.prepare("SELECT status,resolved_by_tmid_number,resolution_note FROM staff_inbox_items WHERE item_id=?").get("application:"+first);
  assert(seasonalInbox?.status === 'resolved' && seasonalInbox.resolved_by_tmid_number === 1 &&
    seasonalInbox.resolution_note === 'Season registration approved as TM2', 'season approval did not resolve the inbox');
  const repeatedApproval = await approveSeason(first);
  assert(repeatedApproval.status === 409 && (await repeatedApproval.json()).error === 'application_not_reviewable',
    'repeat approval must not allocate another identity');
  const player = sqlite.prepare(
    `SELECT tmid_number, discord_user_id, tm_account_id, tm_name,
            membership_status
     FROM player_records
     WHERE league_id = 'Zenith' AND tmid_number = 2`,
  ).get();

  assert(player?.tmid_number === 2, 'TM2 player record missing');
  assert(
    player?.discord_user_id === applicantDiscordId,
    'accepted TMID lost Discord identity link',
  );
  assert(
    player?.tm_account_id === applicantAccountId,
    'accepted TMID lost Trackmania account identity link',
  );
  assert(player?.tm_name === 'ApplicantTM', 'accepted TMID lost Trackmania name');
  assert(
    player?.membership_status === 'active',
    'application acceptance did not activate League Membership',
  );

  const latest = await getMyApplication(db, 'Zenith', applicantDiscordId, 's1');
  assert((await latest.json()).application?.acceptedTmid === 'TM2',
    'season applicant status did not expose accepted TMID');
  const wrongAccount = await registerPlayer(makeRegistrationRequest(
    applicantDiscordId, 'Applicant Discord', reviewerAccountId,
  ), env, 'Zenith', applicantDiscordId);
  assert(wrongAccount.status === 409 && (await wrongAccount.json()).error === 'admission_account_mismatch',
    'existing identity accepted a mismatched Trackmania account');
  const registration = await registerPlayer(makeRegistrationRequest(
    applicantDiscordId, 'Applicant Discord', applicantAccountId,
  ), env, 'Zenith', applicantDiscordId);
  const registeredBody = await registration.json();
  assert(registration.ok && !registeredBody.created && registeredBody.player?.tmid === 'TM2',
    'matching identity refresh did not preserve TM2');
  assert(sqlite.prepare("SELECT status FROM season_registrations WHERE league_id='Zenith' AND season_id='s1' AND tmid_number=2").get()?.status === 'active','season registration missing');
  assert(!sqlite.prepare("SELECT 1 FROM season_registrations WHERE league_id='Zenith' AND season_id='s2' AND tmid_number=2").get(),'approval leaked into other season');
  assert((await approveSeason(first)).status === 409,'duplicate approval was not rejected');
  assert((await approveSeason(second)).ok,'upcoming season approval failed');
  assert(sqlite.prepare("SELECT next_tmid_number FROM player_tmid_sequences WHERE league_id='Zenith'").get().next_tmid_number === 3,'existing TMID approval advanced sequence');

  const newDiscordId = '100000000000000003';
  const newAccountId = '33333333-3333-4333-8333-333333333333';
  const tmioMock = globalThis.fetch;
  globalThis.fetch = async (url, init) => String(url).includes(newAccountId)
    ? Response.json({accountid:newAccountId,displayname:'New Season Player'})
    : tmioMock(url,init);
  const fresh = await submitSeason('s1',newDiscordId,newAccountId);
  const freshApproval = await approveSeason(fresh);
  assert(freshApproval.ok && (await freshApproval.json()).application.acceptedTmid === 'TM3','first season approval failed to allocate TMID');
  assert(sqlite.prepare("SELECT status FROM season_registrations WHERE league_id='Zenith' AND season_id='s1' AND tmid_number=3").get()?.status === 'active','new player registration missing');
  const conflicting = await submitSeason('s2',newDiscordId,applicantAccountId);
  assert((await approveSeason(conflicting)).status === 409,'conflicting account approved');
  assert(sqlite.prepare("SELECT status FROM applications WHERE application_id=?").get(conflicting).status === 'submitted','failed approval did not roll back');
  assert(sqlite.prepare("SELECT next_tmid_number FROM player_tmid_sequences WHERE league_id='Zenith'").get().next_tmid_number === 4,'failed approval changed sequence');

  // Private notification outbox follows actual seasonal submission transitions,
  // not legacy admissions, underage applications, or duplicate updates.
  const noticeRows=id=>sqlite.prepare("SELECT * FROM season_registration_notices WHERE application_id=? ORDER BY notice_id").all(id);
  assert(noticeRows(applicationId).length===0,'legacy admission queued notice');
  const underage=await submitSeason('s1','100000000000000004',applicantAccountId,15);
  assert(noticeRows(underage).length===0,'underage application queued notice');
  const underAgeReview=await (await getApplicationForReview(db,'Zenith',underage)).json();
  assert(underAgeReview.application.ageEligibility==='under_16'&&!Object.hasOwn(underAgeReview.application,'age'),'underage review exposed raw age');
  const exportState=sqlite.prepare("SELECT * FROM registration_sheet_exports WHERE application_id=?").get(underage);
  assert(exportState?.snapshot_json && !exportState.needs_capture,'submitted underage export missing redacted snapshot');
  assert(!exportState.snapshot_json.includes(applicantAccountId),'export contains account identifier');
  assert(noticeRows(conflicting).length===1,'season submission did not queue exactly one notice');
  sqlite.prepare("UPDATE applications SET status='submitted' WHERE application_id=?").run(conflicting);
  assert(noticeRows(conflicting).length===1,'same-state update duplicated notice');
  const changes=await reviewApplication(new Request('https://zenith.test/review',{
    method:'POST',body:JSON.stringify({action:'request_changes',note:'Please review profile.'})
  }),env,db,'Zenith',reviewerDiscordId,1,conflicting);
  assert(changes.ok,'request changes failed');
  assert(await submitSeason('s2',newDiscordId,applicantAccountId)===conflicting,'resubmission changed application id');
  assert(noticeRows(conflicting).length===2,'resubmission did not queue a new notice');
  // Exercise actual Activity authorization, not just the domain review function.
  sqlite.prepare("INSERT INTO staff_departments(league_id,department_key,display_name,status,created_by_tmid_number,created_at,updated_at) VALUES('Zenith','ops','Operations','active',1,?,?)").run(now,now);
  sqlite.prepare("INSERT INTO staff_assignments(assignment_id,league_id,tmid_number,department,position,starts_at,status,granted_by_tmid_number,created_at,updated_at) VALUES('review-ops','Zenith',2,'ops','member',?,'active',1,?,?)").run(now-60,now,now);
  const previousFetch=globalThis.fetch;
  const actors={'staff-ops':applicantDiscordId,'ordinary-player':newDiscordId,'unlinked-player':'100000000000000099'};
  globalThis.fetch=async (url,init={})=>{
    if(String(url).endsWith('/users/@me')){
      const token=new Headers(init.headers).get('authorization')?.replace('Bearer ','');
      if(actors[token])return Response.json({id:actors[token],username:token});
      return new Response(null,{status:401});
    }
    return previousFetch(url,init);
  };
  const activity=(token,path,body)=>{
    const url=new URL('https://zenith.test/api/activity/'+path);
    return handleActivityApi(new Request(url,{method:body?'POST':'GET',headers:{
      Authorization:'Bearer '+token,'X-Zenith-Guild-Id':STAFF_GUILD_ID,'Content-Type':'application/json'
    },...(body?{body:JSON.stringify(body)}:{})}),url,env,'Zenith');
  };
  try{
    const queue=await activity('staff-ops','staff/inbox');
    assert(queue.ok&&(await queue.json()).items.some(i=>i.entityId===conflicting&&i.ownerDepartment==='all_staff'),'non-Administration staff cannot see seasonal registration');
    const detail=await activity('staff-ops','staff/applications/'+conflicting);
    assert(detail.ok&&(await detail.json()).application.applicationId===conflicting,'non-Administration staff cannot review seasonal application');
    assert((await activity('staff-ops','staff/applications/'+applicationId)).status===403,'legacy Administration review broadened');
    for(const token of ['ordinary-player','unlinked-player']){
      assert((await activity(token,'staff/inbox')).status===403,'non-staff inbox accessible');
      assert((await activity(token,'staff/applications/'+conflicting)).status===403,'non-staff application details accessible');
      assert((await activity(token,'staff/applications/'+conflicting,{action:'decline',note:'Unauthorized'})).status===403,'non-staff review accepted');
    }
    const requested=await activity('staff-ops','staff/applications/'+conflicting,{action:'request_changes',note:'Review test'});
    assert(requested.ok,'non-Administration staff review action denied');
    assert(sqlite.prepare("SELECT reviewed_by_tmid_number FROM applications WHERE application_id=?").get(conflicting).reviewed_by_tmid_number===2,'reviewer attribution incorrect');
    assert(await submitSeason('s2',newDiscordId,applicantAccountId)===conflicting,'resubmission after staff review failed');
    sqlite.prepare("UPDATE staff_assignments SET status='revoked' WHERE assignment_id='review-ops'").run();
    assert((await activity('staff-ops','staff/applications/'+conflicting)).status===403,'revoked staff retained review access');
  }finally{globalThis.fetch=previousFetch;}
  const staffRoleIds=['100000000000000011','100000000000000012','100000000000000013'];
  for(const [i,rank] of ['member','lead','head'].entries())sqlite.prepare(
    "INSERT INTO league_settings(league_id,setting_key,setting_json,updated_at) VALUES('Zenith',?,?,?)"
  ).run('discord.role.staff.'+rank,JSON.stringify(staffRoleIds[i]),now);
  const noticeEnv={...env,DISCORD_APPLICATION_ID,ZENITH_COMPETITION_ENVIRONMENT:'production',SEASON_REGISTRATION_NOTICES_ENABLED:'true'};
  const channelId=SEASON_REGISTRATION_NOTICE_CONFIG.channelId;
  const botId='100000000000000019';
  let privateChannel=false,extraGrant=false,wrongGuild=false,botCanSend=true,rankCanView=true,postStatus=200,loseResponse=false,posts=0,lastBody=null;
  const noticeFetch=async (url,init={})=>{
    assert(init.redirect==='manual','Discord notice requests must reject redirects without following');
    const endpoint=new URL(url).pathname.replace('/api/v10','');
    if(endpoint==='/oauth2/applications/@me')return Response.json({id:DISCORD_APPLICATION_ID});
    if(endpoint==='/users/@me')return Response.json({id:botId,bot:true});
    if(endpoint==='/channels/'+channelId&&init.method!=='POST')return Response.json({
      id:channelId,guild_id:wrongGuild?'100000000000000090':STAFF_GUILD_ID,type:0,name:'registration-notices',
      permission_overwrites:[
        {id:STAFF_GUILD_ID,type:0,allow:'0',deny:privateChannel?'1024':'0'},
        ...staffRoleIds.map((id,i)=>({id,type:0,allow:!rankCanView&&i===2?'0':'1024',deny:'0'})),
        {id:botId,type:1,allow:botCanSend?'19456':'1024',deny:'0'},
        ...(extraGrant?[{id:'100000000000000018',type:0,allow:'1024',deny:'0'}]:[])
      ]
    });
    if(endpoint==='/guilds/'+STAFF_GUILD_ID+'/members/'+botId)return Response.json({user:{id:botId},roles:[]});
    if(endpoint==='/guilds/'+STAFF_GUILD_ID+'/roles')return Response.json(
      [STAFF_GUILD_ID,...staffRoleIds,'100000000000000018'].map(id=>({id,permissions:'0'})));
    if(endpoint==='/channels/'+channelId+'/messages'&&init.method==='POST'){
      posts++;lastBody=JSON.parse(init.body);
      if(loseResponse)throw Error('synthetic lost acknowledgement');
      if(postStatus===429)return new Response(null,{status:429,headers:{'Retry-After':'2'}});
      return Response.json({id:'100000000000000020',channel_id:channelId},{status:postStatus});
    }
    throw Error('unexpected notice fetch: '+endpoint);
  };
  let clock=Math.floor(Date.now()/1000)+60;
  const run=(override={})=>processSeasonRegistrationNotices(noticeEnv,db,'Zenith',{fetchImpl:noticeFetch,now:clock,limit:3,...override});
  const locked=await processSeasonRegistrationNotices({...noticeEnv,SEASON_REGISTRATION_NOTICES_ENABLED:'false'},db,'Zenith',{fetchImpl:noticeFetch,now:clock});
  const sandbox=await processSeasonRegistrationNotices({...noticeEnv,ZENITH_COMPETITION_ENVIRONMENT:'testing'},db,'Zenith',{fetchImpl:noticeFetch,now:clock});
  assert(locked.disabled&&sandbox.disabled&&posts===0,'disabled or testing environment sent notice');
  await run();await run(); // clear accepted/superseded events, defer public channel
  assert(posts===0&&noticeRows(conflicting).at(-1).state==='retry','public channel did not fail closed');
  privateChannel=true;extraGrant=true;clock+=901;await run();
  assert(posts===0,'unapproved role grant was accepted');
  extraGrant=false;wrongGuild=true;clock+=901;await run();
  assert(posts===0,'wrong guild was accepted');
  wrongGuild=false;botCanSend=false;clock+=901;await run();
  assert(posts===0,'missing bot permission was accepted');
  botCanSend=true;rankCanView=false;clock+=901;await run();
  assert(posts===0,'channel inaccessible to a staff rank was accepted');
  // User-controlled display names cannot inject formatting or mention pings.
  sqlite.prepare("UPDATE applications SET discord_name=? WHERE application_id=?").run('Season *Player* @everyone',conflicting);
  rankCanView=true;postStatus=429;clock+=901;await run();
  assert(posts===1&&noticeRows(conflicting).at(-1).state==='retry','rate limit not recorded for retry');
  const nonce=lastBody.nonce;await run();
  assert(posts===1,'rate-limited notice retried too early');
  postStatus=200;clock+=301;await run();await run();
  assert(posts===2&&noticeRows(conflicting).at(-1).state==='sent','notice did not send exactly once after retry');
  assert(lastBody.nonce===nonce&&lastBody.enforce_nonce===true,'delivery nonce changed on retry');
  assert(JSON.stringify(lastBody.embeds)===JSON.stringify([{title:'New Season Registration',
    description:'A new seasonal registration is awaiting staff review.',fields:[
      {name:'Discord',value:'Season \\*Player\\* @\u200beveryone'},
      {name:'Trackmania',value:'ApplicantTM'},
      {name:'Status',value:'Pending review'}],
    footer:{text:'Open the Zenith Activity Staff Inbox.'}}])&&lastBody.allowed_mentions.parse.length===0,
    'notice omitted approved display names or included unexpected data/mentions');
  const uncertainId=await submitSeason('s1','100000000000000005',applicantAccountId);
  loseResponse=true;await run();clock+=3601;await run();
  assert(posts===3&&noticeRows(uncertainId).at(-1).state==='uncertain','ambiguous delivery was replayed or not recorded');
  loseResponse=false;
  const crashId=await submitSeason('s1','100000000000000006',applicantAccountId);
  sqlite.prepare("UPDATE season_registration_notices SET state='sending',attempted_at=?,attempt_token='lost' WHERE application_id=?").run(clock-121,crashId);
  await run();
  assert(posts===3&&noticeRows(crashId).at(-1).state==='uncertain','expired send claim was replayed');
  console.log('- private seasonal notice queue, privacy, deduplication, retry and ambiguous delivery: verified');
  // The approved-registration log is independently enabled, never sends
  // pending applicant data and uses only the league's exact configured route.
  const approvalRows=id=>noticeRows(id).filter(r=>r.kind==='approval');
  assert(approvalRows(first).length===1&&approvalRows(second).length===1&&approvalRows(fresh).length===1,'missing or duplicate approval events');
  assert(approvalRows(conflicting).length===0&&approvalRows(underage).length===0,'unsuccessful approval queued league log');
  const approvalChannel=PLAYER_REGISTRATION_CONFIG.logChannelId;
  const approvalEnv={...noticeEnv,SEASON_REGISTRATION_NOTICES_ENABLED:'false',SEASON_REGISTRATION_APPROVAL_NOTICES_ENABLED:'true'};
  let approvalPosts=[],approvalWrongGuild=true;
  const approvalFetch=async(url,init={})=>{
    assert(init.redirect==='manual','Discord approval requests must reject redirects without following');
    const endpoint=new URL(url).pathname.replace('/api/v10','');
    if(endpoint==='/channels/'+approvalChannel&&init.method!=='POST')return Response.json({
      id:approvalChannel,guild_id:approvalWrongGuild?STAFF_GUILD_ID:LEAGUE_GUILD_ID,type:0,name:'registration-log',permission_overwrites:[
        {id:botId,type:1,allow:'19456',deny:'0'}
      ]
    });
    if(endpoint==='/guilds/'+LEAGUE_GUILD_ID+'/members/'+botId)return Response.json({user:{id:botId},roles:[]});
    if(endpoint.startsWith('/guilds/'+LEAGUE_GUILD_ID+'/members/')&&init.method!=='POST')
      return Response.json({roles:[PLAYER_REGISTRATION_CONFIG.registeredRoleId]});
    if(endpoint==='/guilds/'+LEAGUE_GUILD_ID+'/roles')return Response.json([{id:LEAGUE_GUILD_ID,permissions:'1024'}]);
    if(endpoint==='/channels/'+approvalChannel+'/messages'&&init.method==='POST'){
      approvalPosts.push(JSON.parse(init.body));
      return Response.json({id:'100000000000000021',channel_id:approvalChannel});
    }
    if(endpoint==='/oauth2/applications/@me'||endpoint==='/users/@me')return noticeFetch(url,init);
    throw Error('unexpected approval route '+endpoint);
  };
  const runApproval=()=>processSeasonRegistrationNotices(approvalEnv,db,'Zenith',{fetchImpl:approvalFetch,now:clock,limit:3});
  const approvalLocked=await processSeasonRegistrationNotices({...approvalEnv,SEASON_REGISTRATION_APPROVAL_NOTICES_ENABLED:'false'},db,'Zenith',{fetchImpl:approvalFetch,now:clock});
  assert(approvalLocked.disabled&&approvalPosts.length===0,'approval log not gated');
  await runApproval();
  assert(approvalPosts.length===0&&approvalRows(first)[0].state==='retry','wrong guild approval log did not fail closed');
  approvalWrongGuild=false;clock+=901;await runApproval();await runApproval();
  assert(approvalPosts.length===3&&approvalRows(first)[0].state==='sent','approval logs not delivered once');
  assert(approvalPosts.every(body=>body.content.startsWith('**Player Registered**\nPlayer: <@')&&
    /TMID: \*\*TM\d+\*\*/.test(body.content)&&/Trackmania: \*\*.+\*\*/.test(body.content)&&
    /TMIO: https:\/\/trackmania\.io\/#\/player\/[0-9a-f-]{36}/i.test(body.content)&&
    /TM Account ID: .[0-9a-f-]{36}./i.test(body.content)&&
    body.content.includes('Registered by: <@')&&body.content.endsWith('Registration role assigned.')&&
    body.allowed_mentions.parse.length===0&&body.allowed_mentions.users.length===1&&body.enforce_nonce===true),
    'approval log format or mention scope was incorrect');
  console.log('- separate league approval notice queue, exact guild, minimal public payload and independent flag: verified');


  const reviews=sqlite.prepare("SELECT event_type,actor_tmid_number,request_json,result_json FROM ops_audit_events WHERE event_type LIKE 'application.review.%'").all();
  const forApplication=id=>reviews.filter(r=>JSON.parse(r.request_json).applicationId===id);
  const history=forApplication(conflicting);
  assert(history.filter(r=>r.event_type==='application.review.request_changes').length===2,'review history lost earlier change request or logged unsuccessful action');
  assert(history.some(r=>r.actor_tmid_number===2&&r.event_type==='application.review.request_changes'),'non-Administration reviewer missing from audit');
  assert(!history.some(r=>r.event_type==='application.review.accept'||r.event_type==='application.review.decline'),'failed or unauthorized review logged as successful');
  assert(forApplication(first).filter(r=>r.event_type==='application.review.accept').length===1,'successful approval not logged exactly once');
  assert(forApplication(applicationId).some(r=>r.event_type==='application.review.accept'),'legacy decision not logged');
  assert(history.every(r=>!Object.hasOwn(JSON.parse(r.request_json),'answers')&&!Object.hasOwn(JSON.parse(r.result_json),'age')),'sensitive application payload copied into audit');
  assert(history.some(r=>r.actor_tmid_number===2&&JSON.parse(r.result_json).reviewerDiscordName==='Applicant Discord'),'reviewer Discord name missing from audit');
  console.log('- append-only review decision attribution: verified');

  console.log('Application workflow contract checks passed.');
  console.log('- configurable questionnaire submission: verified');
  console.log('- TMIO identity verification: verified');
  console.log('- denied pre-admission registration: verified');
  console.log('- historical admission cannot allocate TMID: verified');
  console.log('- approved Trackmania account required: verified');
  console.log('- seasonal approval creates TMID and activates membership: verified');
  console.log('- preserves existing TMID: verified');
  console.log('- staff inbox uses name without raw Discord ID: verified');
} finally {
  globalThis.fetch = originalFetch;
}
