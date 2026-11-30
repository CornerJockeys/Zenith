import sharp from 'sharp';
import type {ScrimPerformanceCard,ScrimCardPlayer,ScrimCardMapPlayer} from '../integrations/scrim-coordinator-client.js';

const esc=(v:unknown)=>String(v??'').replace(/[\u0000-\u001f\u007f]/g,' ').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
const short=(v:string,n:number)=>Array.from(v).length>n?Array.from(v).slice(0,n-1).join('')+'…':v;
const time=(ms:number|null)=>ms===null?'—':Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')+'.'+String(ms%1000).padStart(3,'0');
const text=(x:number,y:number,v:unknown,size=24,color='#e7edf6',anchor='start',weight=500)=>'<text x="'+x+'" y="'+y+'" fill="'+color+'" font-size="'+size+'" text-anchor="'+anchor+'" font-weight="'+weight+'">'+esc(v)+'</text>';
const rect=(x:number,y:number,w:number,h:number,fill:string,r=10,stroke='none')=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+fill+'" stroke="'+stroke+'"/>';
const colors={A:'#79c8ff',B:'#ffad77'} as const;
// Renderer only consumes the participant-scoped projection. No network, external
// assets, scoring or rating computation. Rendered images are revision snapshots.
export function buildScrimCardSvg(card:ScrimPerformanceCard,actor:number,mapNumber:number|null=null):string{
 const p=card.performance;
 if(card.state!=='reviewed_candidate'||card.scoringVerified!==false||card.competitiveCreditConfirmed!==false||!p||!p.players.some(r=>r.tmidNumber===actor)||p.players.length<2||p.players.length>64||!p.maps.length||p.maps.length>32)throw Error('Scrim card unavailable.');
 if(mapNumber!==null&&(!Number.isSafeInteger(mapNumber)||mapNumber<1||mapNumber>p.maps.length))throw Error('Invalid map occurrence.');
 const map=mapNumber===null?null:p.maps[mapNumber-1],score=map?.sidePoints??p.sidePoints;
 const names=new Map(p.players.map(r=>[r.tmidNumber,r.displayName]));
 const rows=map?.players??p.players;
 const teams=(['A','B'] as const).map(side=>({side,rows:rows.filter(r=>r.side===side).sort((a,b)=>b.points-a.points||a.tmidNumber-b.tmidNumber)}));
 const maxRows=Math.max(...teams.map(t=>t.rows.length)),rowHeight=48;
 const boardY=260,boardHeight=90+maxRows*rowHeight,afterBoard=boardY+boardHeight+30;
 const mapRows=map?0:Math.ceil(p.maps.length/2),footerY=afterBoard+(map?0:75+mapRows*44),height=footerY+90;
 const out=[rect(0,0,1600,height,'#101824',0),rect(24,24,1552,208,'#1b283a',18),
 text(54,69,'ZENITH  /  SCRIM PERFORMANCE',22,'#a3bad2','start',700),
 text(54,116,map?'MAP '+mapNumber+' · '+short(map.mapLabel,38):'SCRIM OVERVIEW',34,'#ffffff','start',700),
 text(54,152,'REVIEWED CANDIDATE · NOT OFFICIAL',22,'#ffd48a','start',700),
 text(54,186,'Session: '+short(card.sessionId,65),20,'#a3bad2'),
 text(1210,69,'TEAM A',20,colors.A,'middle',700),text(1445,69,'TEAM B',20,colors.B,'middle',700),
 text(1210,142,score.A,48,colors.A,'middle',700),text(1445,142,score.B,48,colors.B,'middle',700),
 text(1327,137,'–',30,'#8798ab','middle')];
 for(const [i,team] of teams.entries()){
  const x=24+i*790,w=762;
  out.push(rect(x,boardY,w,boardHeight,'#1b283a',16),text(x+22,boardY+34,'TEAM '+team.side,22,colors[team.side],'start',700));
  const labels=map?['DRIVER','PTS','FIN','DNF','BEST','TIMED']:['DRIVER','POINTS','FINISHES','DNFs'];
  const offsets=map?[22,355,421,480,585,727]:[22,462,595,727];
  labels.forEach((label,j)=>out.push(text(x+offsets[j],boardY+69,label,16,'#9fb3cc',j?'end':'start',700)));
  team.rows.forEach((r,j)=>{
   const y=boardY+83+j*rowHeight,own=r.tmidNumber===actor;
   out.push(rect(x+10,y-6,w-20,rowHeight-4,own?'#314b62':j%2===0?'#233348':'#1e2c3d',6,own?colors[team.side]:'none'));
   out.push(text(x+22,y+22,short((own?'★ ':'')+(names.get(r.tmidNumber)??'TM'+r.tmidNumber),map?22:30),map?20:22,own?'#ffffff':'#e7edf6','start',own?700:500));
   out.push(text(x+offsets[1],y+22,r.points,20,'#ffffff','end',700),text(x+offsets[2],y+22,r.finishes,20,'#e7edf6','end'),text(x+offsets[3],y+22,r.dnfs,20,'#e7edf6','end'));
   if(map){const t=r as ScrimCardMapPlayer;out.push(text(x+offsets[4],y+22,time(t.bestTimeMs),19,'#e7edf6','end'),text(x+offsets[5],y+22,t.timingSamples+'/'+t.finishes,19,'#a3bad2','end'));}
  });
 }
 if(!map){
  out.push(text(32,afterBoard+25,'MAP TOTALS',24,'#ffffff','start',700));
  p.maps.forEach((m,i)=>{
   const x=24+(i%2)*790,y=afterBoard+46+Math.floor(i/2)*44;
   out.push(rect(x,y,762,39,'#1b283a',7),text(x+16,y+26,(i+1)+'. '+short(m.mapLabel,36),20),text(x+590,y+26,m.sidePoints.A,20,colors.A,'end',700),text(x+610,y+26,'–',18,'#a3bad2','middle'),text(x+727,y+26,m.sidePoints.B,20,colors.B,'end',700));
  });
 }else out.push(text(32,afterBoard-5,'Best = minimum known reported finish time. Timed = known timing samples / finishes. — = unavailable.',18,'#a3bad2'));
 out.push(rect(24,footerY+10,1552,60,'#263247',10),text(44,footerY+35,'NO OFFICIAL SCORING OR COMPETITIVE CREDIT',18,'#ffd48a','start',700),text(44,footerY+57,'Evidence revision '+card.evidenceRevision+'  ·  Review revision '+(card.reviewRevision??'unknown')+'  ·  Snapshot: request again for corrections',16,'#b8c9dc'));
 return '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="'+height+'" viewBox="0 0 1600 '+height+'"><g font-family="DejaVu Sans, Arial, sans-serif">'+out.join('')+'</g></svg>';
}
export async function renderScrimCardPng(card:ScrimPerformanceCard,actor:number,mapNumber:number|null=null):Promise<Buffer>{
 return sharp(Buffer.from(buildScrimCardSvg(card,actor,mapNumber),'utf8')).png().toBuffer();
}
