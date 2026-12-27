import { LibSQLStore } from '@mastra/libsql';
import { resolve } from 'node:path';
import type { Control } from './control.ts';
export class MastraProjection {
 private db:LibSQLStore;
 constructor(path:string){this.db=new LibSQLStore({id:'persistent-pilot',url:'file:'+resolve(path)})}
 async apply(p:ReturnType<Control['projection']>){
  const agents=await this.db.getStore('agents'),schedules=await this.db.getStore('schedules'),state=await this.db.getStore('threadState');
  if(!agents||!schedules||!state)throw Error('required Mastra storage domain unavailable');
  await agents.init();await schedules.init();await state.init();
  const id='pilot-agent',rev=p.current.rev,versionId='pilot-rev-'+rev;
  const spec={name:'Persistent pilot (scripted only)',instructions:JSON.stringify(p.current.settings),model:{provider:'openai',name:'unused-never-called'}};
  let agent=await agents.getById(id);
  if(!agent){await agents.create({agent:{id,authorId:'local-owner',...spec,metadata:{pilotRevision:rev}}});agent=await agents.getById(id);const v=await agents.getLatestVersion(id);if(!agent||!v)throw Error('initial agent missing');await agents.update({id,status:'published',activeVersionId:v.id,metadata:{pilotRevision:rev}})}
  else if(agent.metadata?.pilotRevision!==rev||agent.status!=='published'){
   let version=await agents.getVersion(versionId);if(!version){const latest=await agents.getLatestVersion(id);version=await agents.createVersion({id:versionId,agentId:id,versionNumber:(latest?.versionNumber??0)+1,...spec})}
   await agents.update({id,status:'published',activeVersionId:version.id,metadata:{pilotRevision:rev}})
  }
  for(const g of p.goals){
   await state.setState({threadId:g.id,type:'pilot-responsibility',value:{...g,revision:rev}});
   const sid='pilot-schedule-'+g.id,cron=p.current.settings.schedule==='hourly'?'0 * * * *':'0 9 * * *';
   const old=await schedules.getSchedule(sid); const timer=p.timers.find(t=>t.goal===g.id); if(!timer)throw Error('missing local timer');
   // No scheduler is started. Native rows intentionally paused to prohibit model execution.
   if(!old)await schedules.createSchedule({id:sid,target:{type:'agent',agentId:id,prompt:'synthetic fixture only'},cron,status:'paused',nextFireAt:timer.due,createdAt:Date.now(),updatedAt:Date.now(),ownerType:'agent',ownerId:id,metadata:{goal:g.id,desiredStatus:g.status==='canceled'?'canceled':'active'}});
   else await schedules.updateSchedule(sid,{cron,status:'paused',nextFireAt:timer.due,metadata:{goal:g.id,desiredStatus:g.status==='canceled'?'canceled':'active'}});
  }
  await state.setState({threadId:id,type:'pilot-control',value:p});
 }
 async inspect(){
  const agents=await this.db.getStore('agents'),schedules=await this.db.getStore('schedules'),state=await this.db.getStore('threadState');
  if(!agents||!schedules||!state)throw Error('required stores unavailable');
  await agents.init();await schedules.init();await state.init();
  const a=await agents.getByIdResolved('pilot-agent');
  const snapshot=await state.getState({threadId:'pilot-agent',type:'pilot-control'});
  return {agent:a, schedules:await schedules.listSchedules(),snapshot};
 }
}
