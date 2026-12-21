import {seasonArchiveCommandDefinition} from '../backend/api/src/discord-archive-definition.js';
import {personalStatsCommandDefinition} from '../backend/api/src/discord-stats-definition.js';
import { readFile } from "node:fs/promises";

const platform = JSON.parse(
  await readFile(new URL("../config/leagues/Zenith/platform.json", import.meta.url), "utf8"),
);

const applicationId = String(platform?.discord?.applicationId ?? "").trim();
const guildIds = Array.isArray(platform?.discord?.guildIds)
  ? platform.discord.guildIds.map(String).filter(Boolean)
  : [];

const commands = [
  {
    name: "replay",description: "Submit Trackmania match export evidence.",type:1,
    options:[{type:1,name:"submit",description:"Submit your team's replay JSON for a match.",options:[
      {type:3,name:"match",description:"Scheduled match ID",required:true},
      {type:3,name:"team",description:"Your participating franchise key or @uncredited",required:true},
      {type:11,name:"file",description:"Trackmania JSON export",required:true},
    ]},{type:1,name:"status",description:"Privately track your own replay receipt.",options:[{type:3,name:"match",description:"Match ID",required:true,max_length:120},{type:3,name:"receipt",description:"Your receipt ID",required:true,max_length:120}]}],
  },
  {
    name: "help",
    description: "Show Zenith commands and where to find league tools.",
    type: 1,
  },
  {
    name: "player",
    description: "Zenith player identity tools.",
    type: 1,
    options: [
      {
        type: 1,
        name: "register",
        description: "Register your Trackmania account with Zenith.",
        options: [
          {
            type: 3,
            name: "tmio",
            description: "Your Trackmania.io player profile link.",
            required: true,
            min_length: 20,
            max_length: 300,
          },
        ],
      },
      {
        type: 1,
        name: "show",
        description: "Show a Zenith player identity.",
        options: [
          {
            type: 6,
            name: "user",
            description: "Discord user; omit to show yourself.",
            required: false,
          },
          {type:3,name:"tmid",description:"Search Trackmania name or TMID; choose user or TMID",required:false,max_length:100,autocomplete:true},
        ],
      },
      {type:1,name:"nickname",description:"Refresh your own Trackmania name and league Discord nickname."},
    ],
  },
  {
    name: "recorder", description: "Pair or check your linked Zenith Recorder.", type:1,
    options:[{type:1,name:"pair",description:"Privately approve your own recorder pairing.",options:[{type:3,name:"code",description:"Code shown in your recorder (with or without hyphens)",required:true,min_length:16,max_length:19}]},{type:1,name:"validate",description:"Privately check a recent authenticated recorder instance."}],
  },
  {
    name: "quarantine",
    description: "Zenith quarantine recovery tools.",
    type: 1,
    options: [
      {
        type: 1,
        name: "verify",
        description: "Privately verify your identity for quarantine recovery.",
        options: [
          {
            type: 3,
            name: "account_id",
            description: "Your Trackmania account ID.",
            required: true,
            min_length: 36,
            max_length: 36,
          },
        ],
      },
      {
        type: 1,
        name: "status",
        description: "Check your quarantine recovery status.",
      },
    ],
  },
  {
    name: "team",
    description: "View a Zenith franchise roster and leadership.",
    type: 1,
    options: [
      {
        type: 3,
        name: "franchise",
        description: "Franchise key or name; omit to list teams.",
        required: false,
        min_length: 1,
        max_length: 100,
      },
    ],
  },
  {
    name: "schedule",
    description: "View the active Zenith season schedule.",
    type: 1,
  },
  {
    name: "match",
    description: "Zenith match discovery, status and match-day tools.",
    type: 1,
    options: [
      {
        type: 1, name: "upcoming", description: "Find your recent and upcoming relevant matches.",
        options: [{type:3,name:"cursor",description:"Continuation from the previous match list",required:false,max_length:1024}],
      },
      {
        type: 1, name: "status", description: "Show match-day evidence and official result status.",
        options: [{type: 3, name: "match", description: "Match ID", required: true}],
      },
      {
        type:1,name:"pick-ban",description:"View your authorized team pick/ban state and map keys.",
        options:[{type:3,name:"match",description:"Match ID",required:true,max_length:120},{type:4,name:"page",description:"Map page (default 1)",required:false,min_value:1,max_value:4}],
      },
      {
        type:1,name:"pick-ban-act",description:"Confirm an irreversible team pick or ban using current revisions.",
        options:[
          {type:3,name:"match",description:"Match ID",required:true,max_length:120},
          {type:4,name:"schedule",description:"Schedule revision shown in pick-ban",required:true,min_value:1},
          {type:4,name:"generation",description:"Generation shown in pick-ban",required:true,min_value:0},
          {type:4,name:"revision",description:"Turn revision shown in pick-ban",required:true,min_value:0},
          {type:3,name:"side",description:"Current turn side",required:true,choices:[{name:"Home",value:"home"},{name:"Away",value:"away"}]},
          {type:3,name:"action",description:"Current turn action",required:true,choices:[{name:"Pick",value:"pick"},{name:"Ban",value:"ban"}]},
          {type:3,name:"map",description:"Exact available map key",required:true,max_length:120},
          {type:5,name:"confirm",description:"Confirm this irreversible selection",required:true},
        ],
      },
      {
        type:1,name:"room",description:"Privately check your personal match room readiness.",
        options:[{type:3,name:"match",description:"Match ID",required:true,max_length:120}],
      },
      {
        type: 1, name: "checkin", description: "Confirm whether a scheduled match was played.",
        options: [
          {type: 3, name: "match", description: "Match ID", required: true},
          {type: 3, name: "response", description: "Did your team play?", required: true,
            choices: [{name:"Played",value:"played"}, {name:"Not played",value:"not_played"}]},
          {type: 3, name: "team", description: "Your franchise key (if needed)", required: false},
        ],
      },
      {
        type: 1, name: "ncp", description: "Request a Non-Compete Penalty after the grace period.",
        options: [
          {type: 3, name: "match", description: "Match ID", required: true},
          {type: 3, name: "penalized", description: "Franchise receiving the NCP", required: true},
          {type: 3, name: "reason", description: "Reason for NCP", required: true, max_length: 500},
          {type: 3, name: "team", description: "Your franchise key (if needed)", required: false},
        ],
      },
      {
        type:1,name:"ncp-withdraw-vote",description:"Record your franchise vote on an existing NCP withdrawal proposal.",
        options:[
          {type:3,name:"match",description:"Match ID",required:true,max_length:120},
          {type:3,name:"proposal",description:"Withdrawal proposal ID from match status",required:true,max_length:120},
          {type:3,name:"team",description:"Your franchise key",required:true,max_length:120},
          {type:3,name:"response",description:"Your franchise decision",required:true,choices:[{name:"Accept",value:"accepted"},{name:"Reject",value:"rejected"}]},
          {type:5,name:"confirm",description:"Confirm this immutable franchise vote",required:true},
        ],
      },
      {
        type: 1, name: "ncp-respond", description: "Approve or reject an outstanding NCP request.",
        options: [
          {type: 3, name: "match", description: "Match ID", required: true},
          {type: 3, name: "case", description: "NCP case ID", required: true},
          {type: 3, name: "response", description: "Your team's decision", required: true,
            choices: [{name:"Accept",value:"accepted"}, {name:"Reject",value:"rejected"}]},
          {type: 3, name: "team", description: "Your franchise key (if needed)", required: false},
        ],
      },
    ],
  }
];

if (
  commands.some(
    (command) =>
      !command ||
      typeof command !== "object" ||
      !String(command.name ?? "").trim(),
  )
) {
  console.error("Discord command payload contains an empty item.");
  process.exit(1);
}

// IC4: inventory only until the operator resolves application and transport
// ownership. No network, credentials, bulk PUT or implicit activation.
if(process.argv.length!==3||process.argv[2]!=="--dry-run"){
 console.error("Command registration blocked pending ownership reconciliation (IG-CLIENT-01a). Use --dry-run for offline inventory.");
 process.exit(1);
}
const leagueGuildId=String(platform?.discord?.leagueGuildId??"");
const staffGuildId=String(platform?.discord?.staffGuildId??platform?.discord?.ticketing?.staffGuildId??platform?.discord?.playerRegistration?.managerGuildId??"");
const testingCommand={name:"testing",description:"Private Zenith testing tools.",type:1,options:[{type:1,name:"health",description:"Check sandbox configuration."},{type:1,name:"register",description:"Link your test player identity.",options:[{type:3,name:"tmio",description:"Trackmania.io profile link",required:true,max_length:300}]},{type:1,name:"pair",description:"Approve your test recorder pairing.",options:[{type:3,name:"code",description:"Recorder pairing code (with or without hyphens)",required:true,min_length:16,max_length:19}]},{type:1,name:"validate",description:"Check your test recorder."},...["status","join","leave","retry","checkin"].map(action=>({type:1,name:"queue-"+action,description:"Isolated test queue: "+action+"."}))]};
const stagedScrimCommands=[{name:"scrim",description:"Manage your scrim participation.",type:1,options:["join","leave","status","checkin","retry"].map(action=>({type:1,name:action,description:"Scrim: "+action+"."}))}];
const staffTestingCommand={...testingCommand,options:testingCommand.options.filter(o=>!o.name.startsWith("queue-"))};
console.log(JSON.stringify({stagedDisabledCommands:stagedScrimCommands,stagedStaffCommands:{guildId:staffGuildId,commands:[seasonArchiveCommandDefinition]},stagedLeagueCommands:{guildId:leagueGuildId,commands:[personalStatsCommandDefinition]},mode:"offline_inventory",owner:"worker",applicationId,guilds:guildIds.map(guildId=>({guildId,commands:[...(guildId===leagueGuildId?commands:commands.filter(c=>!["match","replay"].includes(c.name))),...([staffGuildId,leagueGuildId].includes(guildId)?[guildId===leagueGuildId?testingCommand:staffTestingCommand]:[])]})),globalCommands:[{name:"launch",description:"Launch the Zenith league app.",type:4,handler:2}]},null,2));
