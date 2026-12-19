import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { commandDefinitions } from '../src/discord/commands.js';

if(process.argv.length!==3||process.argv[2]!=='--dry-run'){
  console.error('Command registration blocked pending ownership reconciliation (IG-CLIENT-01a). Use --dry-run for offline inventory.');
  process.exit(1);
}
const platform=JSON.parse(await readFile(path.resolve(process.cwd(),'../../../config/leagues/Zenith/platform.json'),'utf8'));
console.log(JSON.stringify({mode:'offline_inventory',owner:'ops',applicationId:platform.discord?.applicationId,guildIds:platform.discord?.guildIds,commands:commandDefinitions},null,2));
