import { commandDefinitions } from '../src/discord/commands.js';

if(process.argv.length!==3||process.argv[2]!=='--dry-run'){
  console.error('Command registration blocked pending ownership reconciliation (IG-CLIENT-01a). Use --dry-run for offline inventory.');
  process.exit(1);
}
// No runtime environment loader: inventory does not need provider, PG or bot secrets.
console.log(JSON.stringify({mode:'offline_inventory',owner:'scrim',applicationScope:'runtime application/guild IDs require operator verification',commands:commandDefinitions},null,2));
