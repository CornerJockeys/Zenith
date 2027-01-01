// Shared seven-day availability grid. Slot keys remain the API's original keys.
export type AvailabilityCell={key:number;column:number;minute:number;label:string;state?:number;detail?:string;intensity?:number;count?:string};
export function localGridPosition(date:Date){
 return {column:(date.getDay()+6)%7,minute:date.getHours()*60+date.getMinutes()};
}
export function localTimeLabel(minute:number){
 return new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit',timeZone:'UTC'})
  .format(new Date(Date.UTC(2020,0,1,Math.floor(minute/60),minute%60)));
}
export function mountAvailabilityGrid(host:HTMLElement,options:{columns:string[];editable?:boolean;onChange?:(key:number,state:0|1|2)=>void}){
 const make=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const scroll=make('div'),grid=make('div');scroll.className='when-grid-scroll';grid.className='when-grid';scroll.append(grid);
 const mode=make('select');mode.setAttribute('aria-label','Availability paint mode');
 for(const [value,label] of [['1','Available'],['2','Preferred'],['0','Erase']]){
  const opt=make('option',label);opt.value=value;mode.append(opt);
 }
 host.replaceChildren();
 if(options.editable){const label=make('label','Paint mode ');label.append(mode);host.append(label,make('p','Drag across times with a mouse, or tap individual times. Choose Preferred or Erase to change the paint mode.'));}
 host.append(scroll);
 let disabled=false,dragging:number|null=null;
 const cells=new Map<number,AvailabilityCell>(),buttons=new Map<number,HTMLButtonElement>();
 function update(key:number,state:0|1|2){
  const cell=cells.get(key),button=buttons.get(key);if(!cell||!button||disabled||cell.state===state)return;
  cell.state=state;button.dataset.state=String(state);button.setAttribute('aria-pressed',String(state!==0));
  button.setAttribute('aria-label',cell.label+' · '+['Unavailable','Available','Preferred'][state]);
  button.title=button.getAttribute('aria-label')??'';options.onChange?.(key,state);
 }
 function keyAt(target:EventTarget|null){
  const b=target instanceof Element?target.closest<HTMLButtonElement>('button[data-key]'):null;
  return b&&grid.contains(b)?Number(b.dataset.key):null;
 }
 grid.addEventListener('pointerdown',event=>{
  if(!options.editable||disabled||event.pointerType==='touch'||event.button!==0)return;
  const key=keyAt(event.target);if(key===null)return;
  event.preventDefault();dragging=event.pointerId;grid.setPointerCapture(event.pointerId);
  update(key,Number(mode.value) as 0|1|2);
 });
 grid.addEventListener('pointermove',event=>{
  if(dragging!==event.pointerId)return;
  const key=keyAt(document.elementFromPoint(event.clientX,event.clientY));
  if(key!==null)update(key,Number(mode.value) as 0|1|2);
 });
 const end=(event:PointerEvent)=>{if(dragging===event.pointerId)dragging=null;};
 grid.addEventListener('pointerup',end);grid.addEventListener('pointercancel',end);grid.addEventListener('lostpointercapture',end);
 grid.addEventListener('click',event=>{
  if(!options.editable||disabled)return;
  const key=keyAt(event.target);if(key!==null)update(key,Number(mode.value) as 0|1|2);
 });
 return {
  setDisabled(value:boolean){disabled=value;mode.disabled=value;for(const b of buttons.values())b.disabled=value;},
  render(values:AvailabilityCell[]){
   cells.clear();buttons.clear();grid.replaceChildren();
   grid.style.setProperty('--when-columns',String(options.columns.length));
   const byPosition=new Map<string,AvailabilityCell>(),minutes=new Set<number>();
   for(const cell of values){
    cells.set(cell.key,cell);let minute=cell.minute;
    // Preserve both instances of a repeated local time during a DST change.
    while(byPosition.has(cell.column+':'+minute))minute+=0.01;
    minutes.add(minute);byPosition.set(cell.column+':'+minute,cell);
   }
   grid.append(make('div','Time'));
   for(const col of options.columns){const h=make('div',col);h.className='when-grid-heading';grid.append(h);}
   for(const minute of [...minutes].sort((a,b)=>a-b)){
    const time=make('div',localTimeLabel(minute));time.className='when-grid-time';grid.append(time);
    for(let col=0;col<options.columns.length;col++){
     const cell=byPosition.get(col+':'+minute);
     if(!cell){grid.append(make('div'));continue;}
     if(options.editable){
      const b=make('button');b.type='button';b.className='when-grid-cell';b.dataset.key=String(cell.key);
      b.dataset.state=String(cell.state??0);b.disabled=disabled;
      const label=cell.label+' · '+['Unavailable','Available','Preferred'][cell.state??0];
      b.title=label;b.setAttribute('aria-label',label);b.setAttribute('aria-pressed',String(Boolean(cell.state)));
      buttons.set(cell.key,b);grid.append(b);
     }else{
      const d=make('div',cell.count??'');d.className='when-grid-cell when-grid-heat';
      d.title=cell.label+(cell.detail?' · '+cell.detail:'');d.setAttribute('aria-label',d.title);
      d.style.setProperty('--heat',String(Math.max(0,Math.min(1,cell.intensity??0))));grid.append(d);
     }
    }
   }
  }
 };
}
