// Calendar dates are reviewed facts, not a guessed contract duration or salary rule.
export function normalizeEligibilityPolicy(value){
 if(value==null)return null;
 if(typeof value!=="object"||Array.isArray(value)||Object.keys(value).some(k=>k!=="method")||value.method!=="reviewed_window")throw Error("invalid_eligibility_policy");
 return {method:"reviewed_window",timezone:"America/New_York",warningDays:7};
}
