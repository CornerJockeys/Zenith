export interface ScrimAttachment {id:string;name:string;size:number;url:string}
const MAX_BYTES=5*1024*1024;
export async function downloadScrimAttachment(file:ScrimAttachment,fetcher:typeof fetch=fetch):Promise<ArrayBuffer>{
 if(!/^\d{5,32}$/.test(file.id)||typeof file.name!=='string'||!file.name.toLowerCase().endsWith('.json')||file.name.length>255||!Number.isSafeInteger(file.size)||file.size<1||file.size>MAX_BYTES)throw Error('Invalid attachment.');
 const url=new URL(file.url);
 if(url.protocol!=='https:'||url.username||url.password||url.port||!['cdn.discordapp.com','media.discordapp.net'].includes(url.hostname)||url.pathname.split('/')[1]!=='attachments'||url.pathname.split('/')[3]!==file.id)throw Error('Invalid attachment URL.');
 const response=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(20000)});
 if(!response.ok||!response.body)throw Error('Attachment unavailable.');
 const reader=response.body.getReader();const chunks:Uint8Array[]=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BYTES||size>file.size){await reader.cancel();throw Error('Attachment size mismatch.');}chunks.push(value);}}finally{reader.releaseLock();}
 if(size!==file.size)throw Error('Attachment size mismatch.');
 const buffer=new ArrayBuffer(size),bytes=new Uint8Array(buffer);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}return buffer;
}
