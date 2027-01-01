// Promote one pre-provisioned, dedicated Northflank service to an exact main SHA.
const env=process.env;
const project=env.NF_PROJECT_ID,service=env.NF_PILOT_SERVICE_ID,build=env.NF_BUILD_SERVICE_ID;
const sha=env.APPROVED_SHA,token=env.NORTHFLANK_API_TOKEN,commandToken=env.SCRIM_PILOT_COMMAND_TOKEN;
const slug=/^[a-zA-Z][a-zA-Z0-9-]{2,53}$/;
if(env.PILOT_DEPLOY_APPROVED!=='true'||!slug.test(project??'')||service!=='zenith-scrim-pilot-prod'||
 !slug.test(build??'')||!/^[a-f0-9]{40}$/.test(sha??'')||!token||!/^[a-f0-9]{64}$/.test(commandToken??''))
 throw Error('Explicit pilot deployment configuration required');
const origin=new URL(env.SCRIM_PILOT_BRIDGE_ORIGIN??'');
if(origin.protocol!=='https:'||origin.username||origin.password||origin.port||origin.pathname!=='/'||origin.search||origin.hash||
 origin.hostname==='localhost'||/^\d+\.\d+\.\d+\.\d+$/.test(origin.hostname)||!origin.hostname.includes('.'))
 throw Error('Invalid pilot origin');
const root='https://api.northflank.com/v1/projects/'+project+'/services/';
async function nf(method,body){
 const r=await fetch(root+(method==='PATCH'?'deployment/':'')+service,{method,redirect:'error',signal:AbortSignal.timeout(20000),
  headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 if(!r.ok)throw Error('Northflank request failed ('+r.status+')');
 const json=await r.json();return json.data??json;
}
const existing=await nf('GET');
if(existing.id!==service||(existing.internal?.nfObjectId??existing.internal?.id)!==build||existing.internal?.branch!=='main'||!/^https:\/\/github\.com\/CornerJockeys\/Zenith(?:\.git)?\/?$/i.test(existing.internal?.repository??''))
 throw Error('Northflank service is not the expected dedicated main-branch deployment');
const started=Date.now();
await nf('PATCH',{internal:{id:build,branch:'main',buildSHA:sha}});
for(let i=0;i<90;i++){
 await new Promise(r=>setTimeout(r,10000));
 const current=await nf('GET');
 if(current.id!==service||(current.internal?.nfObjectId??current.internal?.id)!==build||current.internal?.buildSHA!==sha)continue;
 const status=current.status?.deployment;
 if(status?.status==='FAILED')throw Error('Northflank deployment failed');
 if(status?.status!=='COMPLETED'||!Number.isFinite(Date.parse(status.lastTransitionTime))||Date.parse(status.lastTransitionTime)<started-10000)continue;
 try{
  const r=await fetch(new URL('/internal/v1/pilot-health',origin),{redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+commandToken}});
  const b=await r.json();
  if(r.ok&&b.schema==='zenith.scrim-pilot-health.v1'&&b.queueKey==='pilot'&&b.operationalState==='enabled'&&b.competitiveCreditAllowed===false){
   console.log('Northflank pilot rollout and authenticated readiness verified.');process.exit(0);
  }
 }catch{}
}
throw Error('Pilot readiness not confirmed; inspect Northflank before retrying');
