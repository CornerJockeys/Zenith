import type {ActivityApi} from './admin';
type List={schema:string;sessionId:string;truncated:boolean;receipts:{receiptId:string;receivedAt:number}[]};
type Detail={schema:string;sessionType:string;sessionId:string;receipt:{receiptId:string;source:string;receivedAt:number;archiveState:string;sha256:string|null;byteLength:number|null;bodyReverified:false;processingState:string;claimedFranchiseKey:string|null;creditedFranchiseKey:string|null;timingStatus:string|null};progress:{receiptScope:string;verificationState:string;officialResult:null|{status:string;sourceKind:string;resultRevision:number;adjudicated:boolean}}};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const label=(x:string|null)=>x===null?'Unavailable':x.replaceAll('_',' ');
const date=(t:number)=>new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(t*1000);
const button=(text:string,fn:()=>void)=>{const b=el('button',text);b.type='button';b.className='action secondary';b.onclick=fn;return b;};
export function mountMatchReceipts(section:HTMLElement,api:ActivityApi,matchId:string){
 const status=el('p'),controls=el('div'),content=el('div');
 status.setAttribute('role','status');controls.className='actions';
 section.replaceChildren(el('h4','My match recordings'),status,controls,content);
 const path='/api/activity/matches/'+encodeURIComponent(matchId)+'/receipts';
 let sequence=0;
 const begin=()=>{const id=++sequence;status.textContent='Loading…';controls.replaceChildren();content.replaceChildren();return id;};
 const current=(id:number)=>id===sequence&&section.isConnected;
 const fail=(id:number)=>{if(!current(id))return;status.textContent='Owned recording status unavailable.';content.replaceChildren();controls.replaceChildren(button('Load my recordings',()=>void load()));};
 const detail=async(receiptId:string)=>{
  const id=begin();
  try{
   const v=await api<Detail>(path+'/'+encodeURIComponent(receiptId));if(!current(id))return;
   if(v.schema!=='zenith.owned-receipt-status.v1'||v.sessionType!=='matches'||v.sessionId!==matchId||v.receipt.receiptId!==receiptId||v.receipt.bodyReverified!==false)throw Error();
   const r=v.receipt,p=v.progress;status.textContent='Updated.';controls.append(button('Back to recordings',()=>void load()),button('Refresh receipt',()=>void detail(receiptId)));
   content.append(el('p',r.receiptId),el('p','Received: '+date(r.receivedAt)+' · Source: '+label(r.source)),el('p','Archive: '+label(r.archiveState)+' · Processing: '+label(r.processingState)),el('p','Claimed team: '+(r.claimedFranchiseKey??'Uncredited')+' · Recorded credit: '+(r.creditedFranchiseKey??'Uncredited')),el('p','Timing: '+label(r.timingStatus)+' · Receipt scope: '+label(p.receiptScope)),el('p','Verification: '+label(p.verificationState)));
   if(r.sha256!==null&&r.byteLength!==null)content.append(el('p','SHA-256: '+r.sha256),el('p','Bytes: '+r.byteLength));
   content.append(el('p',p.officialResult?.status==='resolved'?'Official result recorded — revision '+p.officialResult.resultRevision+(p.officialResult.adjudicated?' (administrative correction)':'')+'. See Match-day status and result.':p.officialResult?'Official result state: '+label(p.officialResult.status):'No official result recorded.'),el('p','Archive metadata only; raw body not reverified. Receipt counts do not establish independent quorum. Keep the original recording.'));
  }catch{fail(id);}
 };
 const load=async()=>{
  const id=begin();
  try{
   const v=await api<List>(path);if(!current(id))return;
   if(v.schema!=='zenith.activity-match-receipts.v1'||v.sessionId!==matchId||!Array.isArray(v.receipts)||v.receipts.length>10||typeof v.truncated!=='boolean')throw Error();
   status.textContent='Updated.';controls.append(button('Refresh recordings',()=>void load()));
   if(!v.receipts.length)content.append(el('p','No owned receipts found. Other players may have submitted evidence.'));
   for(const r of v.receipts)content.append(button(date(r.receivedAt)+' · '+r.receiptId.slice(0,12)+'…',()=>void detail(r.receiptId)));
   if(v.truncated)content.append(el('p','Showing latest ten receipts. Older receipts can be looked up by ID.'));
   const form=el('form'),l=el('label','Receipt ID '),input=el('input'),submit=el('button','Look up receipt');
   input.required=true;input.maxLength=120;input.pattern='[A-Za-z0-9._:\\-]{1,120}';submit.type='submit';submit.className='action secondary';l.append(input);form.append(l,submit);form.onsubmit=e=>{e.preventDefault();if(input.checkValidity()&&input.value!=='.'&&input.value!=='..')void detail(input.value);};content.append(form);
  }catch{fail(id);}
 };
 controls.append(button('Load my recordings',()=>void load()));
}
