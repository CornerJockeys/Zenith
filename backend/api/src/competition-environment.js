// Resolve environment from trusted server configuration, never from a player payload.
// Sandbox deployments must bind separate physical D1 and R2 resources.
export function competitionEnvironment(env){
 const mode=env?.ZENITH_COMPETITION_ENVIRONMENT??"production";
 if(mode!=="production"&&mode!=="testing")throw new Error("invalid_competition_environment");
 if(mode==="production")return {mode,db:env?.OPS_CONTROL_DB,bucket:env?.RECORDINGS_BUCKET};
 const db=env?.TEST_CONTROL_DB,bucket=env?.TEST_RECORDINGS_BUCKET;
 if(!db||!bucket||db===env?.OPS_CONTROL_DB||bucket===env?.RECORDINGS_BUCKET)
  throw new Error("isolated_test_storage_required");
 return {mode,db,bucket};
}

// Use a strict allowlist rather than copying production credentials or bindings.
// External side effects must be explicitly commissioned for the test environment.
export function isolatedTestBindings(env){
 const {mode,db,bucket}=competitionEnvironment(env);
 if(mode!=="testing")throw new Error("test_environment_required");
 return Object.freeze({
  ZENITH_COMPETITION_ENVIRONMENT:"testing",
  OPS_CONTROL_DB:db,
  RECORDINGS_BUCKET:bucket,
 });
}
