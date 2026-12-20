const validId=id=>typeof id==="string"&&/^\d{5,32}$/.test(id);
async function checked(discord,path,method="GET"){
 const r=await discord(path,{method});
 if(!r.ok)throw Error("discord_ticket_access_failed");
 return method==="GET"?r.json():null;
}
async function members(discord,thread){
 const rows=await checked(discord,"/channels/"+thread+"/thread-members?with_member=true&limit=100");
 if(!Array.isArray(rows)||rows.length>=100||rows.some(r=>!validId(r.user_id)))throw Error("ticket_membership_inventory_unconfirmed");
 return new Set(rows.map(r=>r.user_id));
}
export async function reconcileTicketThread(discord,ticket,staffIds,verifyAuthority=async()=>{}){
 const thread=String(ticket.thread_id);
 const [channel,bot]=await Promise.all([checked(discord,"/channels/"+thread),checked(discord,"/users/@me")]);
 if(channel.type!==12||channel.id!==thread||channel.guild_id!==ticket.discord_guild_id||channel.parent_id!==ticket.parent_channel_id||
 channel.thread_metadata?.invitable!==false||channel.thread_metadata?.locked||channel.thread_metadata?.archived||
 !validId(bot.id)||bot.bot!==true||!validId(ticket.opener_discord_user_id))throw Error("ticket_thread_privacy_unconfirmed");
 if(!staffIds.length||staffIds.length>90||staffIds.some(id=>!validId(id)))throw Error("ticket_destination_staff_unavailable");
 const desired=new Set([bot.id,ticket.opener_discord_user_id,...staffIds]);
 const path="/channels/"+thread+"/thread-members/";
 await verifyAuthority();
 let current=await members(discord,thread);
 // Remove every old-only member first. If a removal fails, never grant new access.
 for(const id of current)if(!desired.has(id))await checked(discord,path+id,"DELETE");
 current=await members(discord,thread);
 if([...current].some(id=>!desired.has(id)))throw Error("ticket_removal_unconfirmed");
 await verifyAuthority();
 for(const id of desired)if(!current.has(id))await checked(discord,path+id,"PUT");
 current=await members(discord,thread);
 if([...current].some(id=>!desired.has(id))||[...desired].some(id=>!current.has(id)))throw Error("ticket_membership_unconfirmed");
 await verifyAuthority();
}
