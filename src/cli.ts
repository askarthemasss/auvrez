#!/usr/bin/env node
import {parseOwnerArguments,ownerUsage} from './arguments.ts';
import {Host} from './host.ts';
async function main(){
 const {dir,command:cmd,operands:v}=parseOwnerArguments(process.argv.slice(2));
 if(cmd==='help'){console.log(ownerUsage);return}
 if(dir===null)throw Error('explicit --dir required');
 const required=(n:number)=>v[n];
 const parse=(n:number)=>JSON.parse(required(n));
 const h=cmd==='init'?Host.init(dir):new Host(dir),c=h.control;try{
 let r:unknown;
 switch(cmd){
 case 'init':r={initialized:true,capabilities:h.contracts()};break;
 case 'status':r=c.projection();break;
 case 'capabilities':r=h.contracts();break;
 case 'contract':r=h.contract(required(0));break;
 case 'check-contract':r=h.checkContract(required(0),parse(1));break;
 case 'run':{const {runScripted}=await import('./scripted.ts');r=await runScripted(h,parse(0));break}
 case 'import-document':r=h.importDocument(required(0));break;
 case 'forget-document':r=h.forgetDocument();break;
 case 'read':r=await h.read(required(0),parse(1));break;
 case 'request':r=h.request(required(0),parse(1),required(2));break;
 case 'list-requests':r=c.listCapabilityRequests(required(0));break;
 case 'review-request':r=h.reviewRequest(required(0));break;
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
 default:throw Error(ownerUsage);
 }
 console.log(JSON.stringify(r,null,2));
 }finally{h.close()}
}
main().catch(e=>{console.error(e instanceof Error?e.message:'operation failed');process.exitCode=1});
