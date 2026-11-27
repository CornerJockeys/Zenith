import type {ActivityApi} from './admin';
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
type Review={revision:number;generation:number;sourceContext:string;status:string;canReaffirm:boolean;replacementAvailable:boolean};
export function mountCorrectionAdmin(section:HTMLElement,api:ActivityApi){
 const kind=el('select'),id=el('input'),reason=el('textarea'),confirm=el('input'),load=el('button','Load correction case'),hold=el('button','Place result under review'),reaffirm=el('button','Reaffirm unchanged original'),status=el('p'),out=el('pre'),preview=el('button','Preview verified replacement'),publish=el('button','Publish reviewed replacement');
 for(const k of ['match','scrim']){const o=el('option',k);o.value=k;kind.append(o);}
 confirm.type='checkbox';status.setAttribute('role','status');out.style.whiteSpace='pre-wrap';
 for(const b of [load,hold,reaffirm,preview,publish]){b.type='button';b.className='action secondary';}
 const label=(s:string,n:HTMLElement)=>{const l=el('label',s+' ');l.append(n);return l;};
 let current:Review|null=null,path='',busy=false,replacementHash:string|null=null;
 const controls=()=>{load.disabled=busy;hold.disabled=busy||!current||current.status==='held';reaffirm.disabled=busy||!current?.canReaffirm;preview.disabled=busy||!current?.replacementAvailable;publish.disabled=busy||!replacementHash||!current?.replacementAvailable;};
 const reset=()=>{current=null;replacementHash=null;confirm.checked=false;out.textContent='';controls();};
 const route=()=>{const value=id.value.trim();if(!/^[A-Za-z0-9._:-]{1,120}$/.test(value)||value==='.'||value==='..')throw Error('Enter a valid result ID.');return '/api/activity/admin/corrections/'+kind.value+'/'+encodeURIComponent(value);};
 const run=async(fn:()=>Promise<void>)=>{if(busy)return;busy=true;controls();status.textContent='Working…';try{await fn();status.textContent='Complete.';}catch(e){status.textContent=e instanceof Error?e.message:'Correction unavailable.';}finally{busy=false;controls();}};
 const read=async()=>{current=null;replacementHash=null;confirm.checked=false;const p=route(),r=await api<Review>(p);if(route()!==p)return;path=p;current=r;out.textContent=JSON.stringify(r,null,2);};
 load.onclick=()=>void run(read);kind.onchange=reset;id.oninput=reset;
 const write=(action:'hold'|'reaffirm')=>void run(async()=>{if(!current||route()!==path||!confirm.checked||!reason.value.trim())throw Error('Load the case, enter a reason and confirm.');const i={action,expectedRevision:current.revision,expectedGeneration:current.generation,sourceContext:current.sourceContext,reason:reason.value.trim(),confirm:true,attestOriginalStillValid:action==='reaffirm'};current=null;confirm.checked=false;await api(path,{method:'POST',body:JSON.stringify(i)});await read();});
 hold.onclick=()=>write('hold');reaffirm.onclick=()=>write('reaffirm');
 preview.onclick=()=>void run(async()=>{if(!current?.replacementAvailable||route()!==path)throw Error('Load the held match first.');replacementHash=null;confirm.checked=false;const p=path,r=await api<{previewHash:string}>(p+'/replacement');if(route()!==p)return;replacementHash=r.previewHash;out.textContent=JSON.stringify(r,null,2);});
 publish.onclick=()=>void run(async()=>{if(!replacementHash||!current?.replacementAvailable||route()!==path||!confirm.checked||!reason.value.trim())throw Error('Review the replacement preview, enter reason and confirm.');const i={confirm:true,previewHash:replacementHash,reason:reason.value.trim()};replacementHash=null;confirm.checked=false;await api(path+'/replacement',{method:'POST',body:JSON.stringify(i)});await read();});
 section.replaceChildren(el('h3','Result correction review'),el('p','A hold flags a disputed result without deleting its evidence or reversing existing sanctions. Reaffirmation attests that the unchanged original remains valid; it cannot grant scrim credit. A match replacement requires a fresh passing verification and immutable original scope. Review dependent counts before confirming.'),label('Result type',kind),label('Result ID',id),load,out,label('Reason',reason),label('Confirm reviewed operation',confirm),hold,reaffirm,preview,publish,status);controls();
}
