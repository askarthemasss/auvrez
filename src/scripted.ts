// Deterministic, zero-network model adapter using the actual native Mastra Agent/tool loop.
import {Agent} from '@mastra/core/agent';
import {createTool} from '@mastra/core/tools';
import {z} from 'zod';
import type {Host} from './host.ts';
const args=z.record(z.string(),z.unknown()),id=z.string().min(1).max(120);
const read=z.strictObject({capability:id,args});
const request=z.strictObject({capability:id,args,grant:id});
const shape=z.array(z.discriminatedUnion('kind',[z.strictObject({kind:z.literal('read'),...read.shape}),z.strictObject({kind:z.literal('request'),...request.shape})])).min(1).max(8);
export async function runScripted(h:Host,raw:unknown){
 const plan=shape.parse(raw),budget=Math.min(8,h.control.current().settings.budget);
 if(plan.length>budget)throw Error('script exceeds approved tool budget');
 let cursor=0,invocations=0;const outcomes:unknown[]=[];
 const safe=async(f:()=>Promise<unknown>|unknown)=>{if(++invocations>budget)throw Error('tool budget exceeded');let r:unknown;try{r={status:'ok',value:await f()}}catch(e){r={status:'blocked',reason:e instanceof Error?e.message:'operation denied'}}outcomes.push(r);return r};
 const agent=new Agent({
  id:'auvrez-scripted',name:'Auvrez deterministic local agent',
  instructions:'Execute the supplied bounded script using approved read/request wrappers only. A requested approval is not a completed action.',
  model:{
   specificationVersion:'v2' as const,provider:'auvrez-local',modelId:h.control.current().settings.model,supportedUrls:{},
   doGenerate:async()=>{
    const step=plan[cursor++],usage={inputTokens:0,outputTokens:0,totalTokens:0};
    if(!step)return {content:[{type:'text' as const,text:'Script ended; inspect individual outcomes and pending approvals.'}],finishReason:'stop' as const,usage,warnings:[]};
    const {kind,...input}=step;return {content:[{type:'tool-call' as const,toolCallId:'step-'+cursor,toolName:kind==='read'?'read_capability':'request_capability',input:JSON.stringify(input)}],finishReason:'tool-calls' as const,usage,warnings:[]};
   },
   doStream:async()=>{throw Error('scripted adapter does not stream')}
  },
  tools:{
   read_capability:createTool({id:'read_capability',description:'Read a vetted local capability',inputSchema:read,execute:async v=>safe(()=>h.agent().read(v.capability,v.args))}),
   request_capability:createTool({id:'request_capability',description:'Request exact owner approval; never execute mutation',inputSchema:request,execute:async v=>safe(()=>h.agent().request(v.capability,v.args,v.grant))})
  }
 });
 const result=await agent.generate('Run the validated deterministic local script.',{maxSteps:plan.length+1});
 if(invocations!==plan.length)throw Error('native agent loop did not execute all script steps');
 return {model:'scripted (no inference)',invocations,outcomes,text:result.text}
}
