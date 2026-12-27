#!/usr/bin/env node
import {extractFixtureDirectory} from './arguments.ts';
import {Host} from './host.ts';
const argv=process.argv.slice(2),v:string[]=[];
const usage='auvrez --dir <private-fixture> init|status|capabilities|contract <capability>|check-contract <capability> <JSON>|import-document <owner-selected-file>|forget-document|run <JSON-script>|read <capability> <JSON>|request <capability> <JSON> <grant>|approve <id> <digest>|dispatch <id>|receipt <id>|propose <patch>|preview <id>|activate <id> <digest>|enqueue <goal> <event>|run-ready|tick|sync|native-status|grant <scope>|revoke <grant>|rollback <revision>';
const required=(n:number)=>{if(!v[n])throw Error(usage);return v[n]};
const parse=(n:number)=>JSON.parse(required(n));
async function main(){
 const dir=extractFixtureDirectory(argv);const cmd=argv.shift();v.push(...argv);
 if(!cmd||cmd==='help'){console.log(usage);return}if(dir===null||!dir)throw Error('explicit --dir required');
 const h=cmd==='init'?Host.init(dir):new Host(dir),c=h.control;try{
 let r:unknown;
 switch(cmd){
 case 'init':r={initialized:true,capabilities:h.contracts()};break;
 case 'status':r=c.projection();break;
 case 'capabilities':r=h.contracts();break;
 case 'contract':if(v.length!==1)throw Error('contract requires one capability');r=h.contract(required(0));break;
 case 'check-contract':if(v.length!==2)throw Error('check-contract requires one capability and JSON input');r=h.checkContract(required(0),parse(1));break;
 case 'run':{const {runScripted}=await import('./scripted.ts');r=await runScripted(h,parse(0));break}
 case 'import-document':if(v.length!==1)throw Error('import-document requires exactly one owner-selected file');r=h.importDocument(required(0));break;
 case 'forget-document':if(v.length)throw Error('forget-document accepts no path');r=h.forgetDocument();break;
 case 'read':r=await h.read(required(0),parse(1));break;
 case 'request':r=h.request(required(0),parse(1),required(2));break;
 case 'approve':c.approve(required(0),required(1));r={approved:true};break;
 case 'dispatch':r=await h.dispatch(required(0));break;
 case 'receipt':r=h.status(required(0));break;
 case 'propose':r={id:c.propose(parse(0),'owner')};break;
 case 'preview':r=c.preview(required(0));break;
 case 'activate':r=c.activate(required(0),required(1));break;
 case 'enqueue':r={queued:c.enqueue(required(0),required(1))};break;
 case 'tick':r={queued:c.tick()};break;
 case 'run-ready':r=c.projection().events.filter(e=>e.status==='queued').map(e=>c.runGoal(String(e.id)));break;
 case 'sync':r={syncedThrough:await h.sync()};break;
 case 'native-status':r=await h.nativeStatus();break;
 case 'grant':r=c.grant(required(0),'write');break;
 case 'revoke':r={revoked:c.revoke(required(0))};break;
 case 'rollback':r={id:c.rollback(Number(required(0)))};break;
 default:throw Error(usage);
 }
 console.log(JSON.stringify(r,null,2));
 }finally{h.close()}
}
main().catch(e=>{console.error(e instanceof Error?e.message:'operation failed');process.exitCode=1});
