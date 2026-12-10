export function normalizeRecorderPairingCode(value){
 if(typeof value!=="string"||![16,19].includes(value.length))return null;
 if(!/^(?:[0-9a-f]{16}|[0-9a-f]{4}(?:-[0-9a-f]{4}){3})$/i.test(value))return null;
 return value.replaceAll("-","").toUpperCase();
}

export async function readPanelJson(response,max=2048){
 const reader=response.body?.getReader();if(!reader)throw Error("missing_body");
 let size=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error("body_limit");}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 return JSON.parse(new TextDecoder().decode(bytes));
}

export function formatDiscordRecorderValidation(r){
 const retry="Open Trackmania with Zenith Recorder, enter a map so your game account is observable, and try again after the next check (usually within 15 seconds).";
 switch(r?.state){
  case "validated":return "**Recorder self-check: validated**\nA linked recorder authenticated recently, reported a compatible version and observed your linked Trackmania account. This expires after 30 seconds; it is not code attestation, anti-cheat verification, room admission or competitive credit.";
  case "not_registered":return "Register your Zenith player identity first.";
  case "not_active":return "Your Zenith membership is not active. Recorder self-checks currently require active membership.";
  case "no_device":return "No authorized recorder is linked to your current Zenith identity. Complete pairing first.";
  case "not_seen":return "Your linked recorder has not reported an instance check. "+retry;
  case "stale":return "Your last authenticated recorder check has expired. "+retry;
  case "incompatible":return "Your recorder reports an unsupported version. Install the current Zenith Recorder.";
  case "account_mismatch":return "Your recorder's observed Trackmania account does not match your linked Zenith identity. Check the signed-in game account.";
  case "account_unknown":return "Your recorder checked in but could not observe your local Trackmania account. "+retry;
  default:return "Recorder validation is temporarily unavailable.";
 }
}

export function safePlayerText(value) {
  return String(value ?? "").slice(0,256).replace(/[\r\n\t]/g," ").replace(/[\\*_~`|<>]/g,"\\$&");
}
