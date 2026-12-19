// No automatic service or NCP default is inferred from an absent policy.
export function normalizeSuspensionServicePolicy(value){
 if(value==null)return null;
 if(typeof value!=="object"||Array.isArray(value)||Object.keys(value).some(k=>!["mode","countNcp","overlap"].includes(k))||
 !["reviewed","automatic"].includes(value.mode)||typeof value.countNcp!=="boolean"||!["concurrent","consecutive"].includes(value.overlap))throw Error("invalid_suspension_service_policy");
 return {mode:value.mode,countNcp:value.countNcp,overlap:value.overlap};
}
