import type {ActivityApi} from './admin';
import {readableActionError} from './ui-actions';
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const actions=['policy','roster','eligibility','suspension-issue','suspension-release','suspension-credit','substitute-sign','substitute-release','substitute-extend','substitute-swap','lineup','permission-review','permanent-replacement','displaced-eligibility','reinstatement-clearance','reinstate'];
export function mountCompetitionControls(section:HTMLElement,api:ActivityApi){
 const season=el('input'),division=el('input'),player=el('input'),match=el('input'),action=el('select'),body=el('textarea'),confirm=el('input'),status=el('p'),result=el('pre');
 season.placeholder='Season ID';division.placeholder='Division';player.placeholder='Player TMID';match.placeholder='Match ID';confirm.type='checkbox';body.rows=12;body.style.width='100%';result.style.whiteSpace='pre-wrap';status.setAttribute('role','status');
 for(const a of actions){const option=el('option',a.replaceAll('-',' '));option.value=a;action.append(option);}
 const label=(s:string,n:HTMLElement)=>{const l=el('label',s+' ');l.append(n);return l;};
 const button=(s:string)=>{const b=el('button',s);b.type='button';b.className='action secondary';return b;};
 const load=button('Load roster and current revisions'),history=button('Load suspension history'),lineup=button('Load match and lineup'),write=button('Submit confirmed operation');
 const root='/api/activity/competition/controls';
 let current:Record<string,unknown>|null=null;
 const run=async(b:HTMLButtonElement,fn:()=>Promise<void>)=>{if(b.disabled)return;b.disabled=true;status.textContent='Working…';try{await fn();status.textContent='Complete';}catch(e){status.textContent=readableActionError(e);}finally{b.disabled=false;}};
 const template=()=>{body.value=JSON.stringify({seasonId:season.value.trim(),division:division.value.trim(),franchiseKey:'',matchId:match.value.trim(),suspensionId:'',input:{reason:'',expectedGeneration:current?.generation??null,expectedPolicyRevision:current?.policyRevision??null,expectedRosterRevision:current?.rosterRevision??null}},null,2);confirm.checked=false;};
 load.onclick=()=>void run(load,async()=>{const data=await api<Record<string,unknown>>(root+'?'+new URLSearchParams({seasonId:season.value.trim(),division:division.value.trim()}));current=data;result.textContent=JSON.stringify(data,null,2);template();});
 history.onclick=()=>void run(history,async()=>{result.textContent=JSON.stringify(await api(root+'/suspension-history?'+new URLSearchParams({tmidNumber:player.value.trim()})),null,2);});
 lineup.onclick=()=>void run(lineup,async()=>{result.textContent=JSON.stringify(await api(root+'/lineup-view?'+new URLSearchParams({matchId:match.value.trim()})),null,2);});
 action.onchange=template;
 write.onclick=()=>void run(write,async()=>{if(!confirm.checked)throw Error('Confirm the reviewed operation before submitting.');const data=JSON.parse(body.value);if(!data||typeof data!=='object'||!data.input||typeof data.input!=='object')throw Error('Operation input required.');data.input.confirm=true;confirm.checked=false;result.textContent=JSON.stringify(await api(root+'/'+action.value,{method:'POST',body:JSON.stringify(data)}),null,2);current=null;});
 template();
 section.replaceChildren(el('h3','Suspensions and roster transactions'),el('p','Advanced reviewed controls. Load current revisions, select the operation, supply its action-specific input, and confirm. Reload revisions after each write. League policy and domain authorization are enforced on the server.'),label('Season',season),label('Division',division),load,label('TMID',player),history,label('Match ID',match),lineup,result,label('Operation',action),label('Operation JSON',body),label('Confirm this reviewed operation',confirm),write,status);
}
