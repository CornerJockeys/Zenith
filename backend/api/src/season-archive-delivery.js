import {readSeasonClosingArchive,seasonArchiveHash} from './season-closing-record.js';
const encode=new TextEncoder();
const fail=x=>{throw Error(x)};
const b64=v=>{let s='';const b=encode.encode(v);for(let i=0;i<b.length;i+=0x8000)s+=String.fromCharCode(...b.subarray(i,i+0x8000));return btoa(s);};
const shaOk=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const segment=x=>encodeURIComponent(x);
export function seasonArchiveRepositoryConfiguration(env){
 if(env?.ZENITH_COMPETITION_ENVIRONMENT!=='production'||env?.SEASON_ARCHIVE_DELIVERY_ENABLED!=='true')fail('season_archive_delivery_disabled');
 const owner=env.SEASON_ARCHIVE_GITHUB_OWNER,repo=env.SEASON_ARCHIVE_GITHUB_REPO,branch=env.SEASON_ARCHIVE_GITHUB_BRANCH,token=env.SEASON_ARCHIVE_GITHUB_TOKEN;
 if(!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(owner??'')||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(repo??'')||
 typeof branch!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(branch)||branch.includes('..')||branch.endsWith('/')||branch.includes('//')||typeof token!=='string'||!token.trim())fail('season_archive_repository_unconfigured');
 return {owner,repo,branch,token};
}
async function verifyR2(bucket,key,expected,hash){
 const object=await bucket.get(key);if(!object)return false;
 const bytes=await object.arrayBuffer();
 if(bytes.byteLength!==encode.encode(expected).length||await seasonArchiveHash(bytes)!==hash)fail('season_archive_r2_conflict');
 return true;
}
async function putR2(bucket,key,body,hash){
 if(await verifyR2(bucket,key,body,hash))return;
 await bucket.put(key,encode.encode(body),{onlyIf:new Headers({'If-None-Match':'*'}),httpMetadata:{contentType:key.endsWith('.json')?'application/json':'text/csv'},customMetadata:{sha256:hash}});
 if(!await verifyR2(bucket,key,body,hash))fail('season_archive_r2_write_unconfirmed');
}
async function verifyGitHub(fetcher,url,headers,branch,body,hash){
 const r=await fetcher(url+'?ref='+encodeURIComponent(branch),{headers,redirect:'error'});
 if(r.status===404)return false;
 if(!r.ok)fail('season_archive_github_read_failed');
 const j=await r.json();
 if(j.type!=='file'||j.encoding!=='base64'||typeof j.content!=='string'||j.size!==encode.encode(body).length)fail('season_archive_github_conflict');
 let bytes;try{bytes=Uint8Array.from(atob(j.content.replace(/\s/g,'')),x=>x.charCodeAt(0));}catch{fail('season_archive_github_conflict');}
 if(bytes.length!==j.size||await seasonArchiveHash(bytes)!==hash)fail('season_archive_github_conflict');
 return true;
}
export async function putArchiveGitHubFile(fetcher,config,path,body,hash,message='Archive finalized Zenith rating data'){
 const {owner,repo,branch,token}=config,url='https://api.github.com/repos/'+owner+'/'+repo+'/contents/'+path.split('/').map(segment).join('/');
 const headers={Accept:'application/vnd.github+json',Authorization:'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28','User-Agent':'zenith-season-archive'};
 if(await verifyGitHub(fetcher,url,headers,branch,body,hash))return;
 // No existing blob SHA: create only, never overwrite. A racing identical
 // creator is accepted only after reading and verifying the stored bytes.
 let response;
 try{response=await fetcher(url,{method:'PUT',headers:{...headers,'Content-Type':'application/json'},redirect:'error',body:JSON.stringify({message,branch,content:b64(body)})});}
 catch{if(await verifyGitHub(fetcher,url,headers,branch,body,hash))return;fail('season_archive_github_write_unconfirmed');}
 if(!await verifyGitHub(fetcher,url,headers,branch,body,hash))fail(response.ok?'season_archive_github_write_unconfirmed':'season_archive_github_write_failed');
}
async function receipt(db,a,destination,location,manifestSha256,now){
 const args=[a.leagueId,a.seasonId,a.revision,destination];
 const read=()=>db.prepare('SELECT location,manifest_sha256 FROM season_archive_deliveries WHERE league_id=? AND season_id=? AND revision=? AND destination=?').bind(...args).first();
 const exact=r=>r?.location===location&&r?.manifest_sha256===manifestSha256;
 const before=await read();
 if(before){if(!exact(before))fail('season_archive_receipt_conflict');return;}
 try{await db.prepare('INSERT INTO season_archive_deliveries(league_id,season_id,revision,destination,location,manifest_sha256,delivered_at) VALUES(?,?,?,?,?,?,?)').bind(...args,location,manifestSha256,now).run();}
 catch(e){if(!exact(await read()))throw e;}
 if(!exact(await read()))fail('season_archive_receipt_conflict');
}
// Internal staged function. No scheduled trigger, admin mutation route or
// live secrets configured. All bytes come from a stored immutable closing row.
export async function deliverSeasonRatingArchive(db,bucket,env,a,{fetcher=fetch,clock=()=>Math.floor(Date.now()/1000)}={}){
 const config=seasonArchiveRepositoryConfiguration(env);
 if(!bucket)fail('season_archive_bucket_unavailable');
 const archive=await readSeasonClosingArchive(db,a),{manifest,files,manifestSha256}=archive;
 if(!shaOk(manifest.settlementSha256))fail('season_closing_record_corrupt');
 const suffix='r'+manifest.revision+'-'+manifest.settlementSha256;
 const folder=['data','archives',manifest.leagueId,manifest.seasonId,suffix].join('/');
 const location='leagues/'+segment(manifest.leagueId)+'/seasons/'+segment(manifest.seasonId)+'/archives/'+suffix;
 const entries=manifest.files;
 const assertCurrent=async()=>{const next=await readSeasonClosingArchive(db,a);if(next.manifestSha256!==manifestSha256)fail('season_archive_context_changed');};
 // Reject a changed destination before writing any new objects, even if a
 // previous identical delivery had already succeeded.
 const known=(await db.prepare('SELECT destination,location,manifest_sha256 FROM season_archive_deliveries WHERE league_id=? AND season_id=? AND revision=?').bind(a.leagueId,a.seasonId,a.revision).all()).results??[];
 const githubLocation=config.owner+'/'+config.repo+'@'+config.branch+':'+folder;
 if(known.some(r=>r.manifest_sha256!==manifestSha256||r.location!==(r.destination==='r2'?location:githubLocation)))fail('season_archive_receipt_conflict');
 for(const f of entries)await putR2(bucket,location+'/'+f.name,files[f.name],f.sha256);
 await assertCurrent();
 await putR2(bucket,location+'/manifest.json',files['manifest.json'],manifestSha256);
 await assertCurrent();await receipt(db,a,'r2',location,manifestSha256,clock());
 for(const f of entries)await putArchiveGitHubFile(fetcher,config,folder+'/'+f.name,files[f.name],f.sha256);
 await assertCurrent();
 await putArchiveGitHubFile(fetcher,config,folder+'/manifest.json',files['manifest.json'],manifestSha256);
 await assertCurrent();await receipt(db,a,'github',githubLocation,manifestSha256,clock());
 return {schema:'zenith.season-archive-delivery.v1',leagueId:a.leagueId,seasonId:a.seasonId,revision:a.revision,manifestSha256,scope:manifest.scope,r2:'verified',github:'verified',salaryChanged:false};
}
