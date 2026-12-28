import {resolve} from 'node:path';

// A missing flag value must not silently select the working directory.
export function extractFixtureDirectory(argv:string[]){
 const indexes=argv.flatMap((value,index)=>value==='--dir'?[index]:[]);
 if(indexes.length===0)return null;
 if(indexes.length!==1)throw Error('exactly one --dir required');
 const i=indexes[0],value=argv[i+1];
 if(!value||value.startsWith('-'))throw Error('explicit --dir path required');
 argv.splice(i,2);
 return resolve(value);
}

// A single command signature table drives help and rejects unknown or extra operands
// before the owner CLI opens or initializes any fixture, including read-only commands.
const ownerOperands={
 help:[],init:[],status:[],capabilities:[],contract:['capability'],
 'check-contract':['capability','JSON'],'import-document':['owner-selected-file'],'forget-document':[],
 run:['JSON-script'],read:['capability','JSON'],request:['capability','JSON','grant'],
 'list-requests':['pending|approved|invalidated|consumed|all'],'review-request':['id'],approve:['id','digest'],dispatch:['id'],receipt:['id'],propose:['patch'],preview:['id'],
 activate:['id','digest'],enqueue:['goal','event'],'run-ready':[],tick:[],sync:[],
 'native-status':[],grant:['scope'],revoke:['grant'],rollback:['revision']
} as const;
type OwnerCommand=keyof typeof ownerOperands;
export const ownerUsage='auvrez --dir <private-fixture> '+Object.entries(ownerOperands)
 .map(([command,operands])=>[command,...operands.map(name=>'<'+name+'>')].join(' ')).join('|');

export function parseOwnerArguments(input:readonly string[]){
 const argv=[...input],dir=extractFixtureDirectory(argv),raw=argv.shift()??'help';
 if(!Object.hasOwn(ownerOperands,raw))throw Error('unknown owner CLI command; use help');
 const command=raw as OwnerCommand,expected=ownerOperands[command].length;
 if(argv.length!==expected||argv.some(value=>!value||value.startsWith('-')))
  throw Error('invalid operands for '+command+'; expected '+expected+' positional arguments and no unsupported options');
 if(command==='list-requests'&&!['pending','approved','invalidated','consumed','all'].includes(argv[0]))throw Error('invalid request status filter');
 if(command!=='help'&&dir===null)throw Error('explicit --dir required');
 return {dir,command,operands:argv};
}
