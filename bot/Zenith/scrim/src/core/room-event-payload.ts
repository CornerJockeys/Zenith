import type {ProvisionedRoom,RoomProvisioningPlan} from '@tm-league/room-provisioning';
// Events travel through a general outbox, not an authorized credential channel.
// Never serialize the entire provider response, room settings, or error text.
export const plannedRoomEvent=(p:RoomProvisioningPlan)=>({planId:p.planId,purpose:p.purpose,clubId:p.clubId,roomName:p.roomName,maps:p.maps.map(({key,uid})=>({key,uid}))});
export const readyRoomEvent=(planId:string,r:ProvisionedRoom)=>({roomPlanId:planId,provider:r.provider,apiRoomId:r.apiRoomId,internalRoomId:r.internalRoomId??null,joinAuthorized:false});
export const failedRoomEvent=(planId:string)=>({roomPlanId:planId,message:'Room provisioning requires review',joinAuthorized:false});
