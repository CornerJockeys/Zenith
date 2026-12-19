import {describe,it,expect} from 'vitest';
import {plannedRoomEvent,readyRoomEvent,failedRoomEvent} from '../src/core/room-event-payload.js';
describe('room event boundary',()=>{
 it('projects only non-secret room metadata, not settings, credentials or provider error text',()=>{
  const p={planId:'plan',leagueId:'Zenith',purpose:'scrim' as const,clubId:1,roomName:'test',maps:[{key:'a',uid:'uid-a'}],settings:{secret:'private-setting'},region:'test',maxPlayers:4,script:'script',scalable:false,password:true};
  const r={provider:'nadeo-club',clubId:1,apiRoomId:'11',internalRoomId:'22',name:'test',joinLink:'private-join',password:'private-password',source:'automatic' as const};
  expect(plannedRoomEvent(p)).toEqual({planId:'plan',purpose:'scrim',clubId:1,roomName:'test',maps:[{key:'a',uid:'uid-a'}]});
  expect(readyRoomEvent('plan',r)).toEqual({roomPlanId:'plan',provider:'nadeo-club',apiRoomId:'11',internalRoomId:'22',joinAuthorized:false});
  expect(JSON.stringify([plannedRoomEvent(p),readyRoomEvent('plan',r),failedRoomEvent('plan')])).not.toContain('private-');
 });
});
