// Frozen format version, not a native Trackmania clan assignment.
export const FFA_PLAN_VERSION="ffa-slot-order-v1";
export const TEAM_PLAN_VERSION="slot-order-v1";
export const FFA_SCORING_METHOD="ffa_map_placement_v1";
export const FFA_SLOTS=Object.freeze(["A","B","C","D"]);
export const isFfaPlan=plan=>plan?.sidePolicyVersion===FFA_PLAN_VERSION;
export function validFfaField(participants){
 return Array.isArray(participants)&&participants.length===4&&
 participants.every(p=>Number.isSafeInteger(p?.tmidNumber)&&p.tmidNumber>0&&FFA_SLOTS.includes(p.side))&&
 new Set(participants.map(p=>p.tmidNumber)).size===4&&new Set(participants.map(p=>p.side)).size===4;
}
