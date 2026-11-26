// Explicit rule contract; no default ranking or competition scoring rule.
const fail=code=>{throw Error(code)};
const obj=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const exact=(v,keys)=>obj(v)&&Object.keys(v).every(k=>keys.includes(k));
const integer=v=>Number.isSafeInteger(v)&&v>=0&&v<=100000;
export const STANDINGS_METRICS=Object.freeze(["leaguePoints","matchWins","mapWins","mapDifferential","matchDifferential"]);
export function normalizeStandingsPolicy(input){
 if(input==null)return null;
 if(!exact(input,["mapOutcome","matchOutcome","allowMapDraws","allowMatchDraws","points","ranking","ncpOutcome"])||
 input.mapOutcome!=="reported_team_scores"||input.matchOutcome!=="map_wins"||typeof input.allowMapDraws!=="boolean"||typeof input.allowMatchDraws!=="boolean"||
 !exact(input.points,["win","draw","loss"])||!["win","draw","loss"].every(k=>integer(input.points[k]))||
 !Array.isArray(input.ranking)||!input.ranking.length||input.ranking.length>STANDINGS_METRICS.length||new Set(input.ranking).size!==input.ranking.length||input.ranking.some(k=>!STANDINGS_METRICS.includes(k))||
 !(input.ncpOutcome==null||input.ncpOutcome==="match_forfeit_no_maps"))fail("invalid_standings_policy");
 return {mapOutcome:input.mapOutcome,matchOutcome:input.matchOutcome,allowMapDraws:input.allowMapDraws,allowMatchDraws:input.allowMatchDraws,points:{win:input.points.win,draw:input.points.draw,loss:input.points.loss},ranking:[...input.ranking],ncpOutcome:input.ncpOutcome??null};
}
