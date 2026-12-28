import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { initial, patchSettings, hash, canonical, observe, affected, tasks, taskFor, type Settings, type Observation } from './settings.ts';
type Row=Record<string, unknown>;
type Current={rev:number,epoch:number,settings:Settings};
type Goal={id:string,target:string,status:string,version:number,observation:string|null};
type Grant={id:string,target:string,operation:string,revoked:number};
type Timer={goal:string,due:number,period:number,active:number};
type Proposal={id:string,patch:string,base:number,status:string,actor:string};
export type CapabilityBinding={capability:string;provider:string;scope:string;manifestDigest:string;recipeDigest:string;args:unknown};
type CapabilityRow={id:string;binding:string;revision:number;admitted:number|null};
type ApprovalRow={id:string;goal:string;version:number;grantid:string;digest:string;observationHash:string;status:string;expires:number};
type Decision='keep'|'recompute'|'cancel';
export type Impact={goal:string,decision:Decision,reason:string,pendingApprovals:string[],queuedEvents:string[]};
export type Preview={id:string,base:number,epoch:number,next:Settings,changes:string[],impact:Impact[],digest:string};
const as=<T>(r:unknown):T=>r as T;
const requireRow=<T>(r:T|undefined,msg:string):T=>{if(r===undefined)throw Error(msg);return r};
const validId=(id:string)=>{if(!/^[a-zA-Z0-9:_-]{1,120}$/.test(id))throw Error('invalid id');return id};
export class Control {
 readonly db:DatabaseSync;
 constructor(path:string){this.db=new DatabaseSync(path);this.db.exec(`
 PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS singleton(id INTEGER PRIMARY KEY CHECK(id=1),rev INTEGER NOT NULL,epoch INTEGER NOT NULL,settings TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS revisions(rev INTEGER PRIMARY KEY,settings TEXT NOT NULL,reason TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS goals(id TEXT PRIMARY KEY,target TEXT NOT NULL,status TEXT NOT NULL,version INTEGER NOT NULL,observation TEXT);
 CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,goal TEXT REFERENCES goals(id),version INTEGER NOT NULL,status TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS timers(goal TEXT PRIMARY KEY REFERENCES goals(id),due INTEGER NOT NULL,period INTEGER NOT NULL,active INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY,target TEXT NOT NULL,operation TEXT NOT NULL,revoked INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS approvals(id TEXT PRIMARY KEY,goal TEXT REFERENCES goals(id),version INTEGER NOT NULL,grantid TEXT REFERENCES grants(id),digest TEXT NOT NULL,observationHash TEXT NOT NULL,status TEXT NOT NULL,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS capability_actions(id TEXT PRIMARY KEY REFERENCES approvals(id),binding TEXT NOT NULL,revision INTEGER NOT NULL,admitted INTEGER);
 CREATE TABLE IF NOT EXISTS effects(id TEXT PRIMARY KEY,approval TEXT UNIQUE REFERENCES approvals(id),target TEXT NOT NULL,operation TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS proposals(id TEXT PRIMARY KEY,patch TEXT NOT NULL,base INTEGER NOT NULL,status TEXT NOT NULL,actor TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending');
 CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT NOT NULL,detail TEXT NOT NULL);
 `);}
 private one<T>(s:string,...a:SQLInputValue[]):T|undefined{return as<T|undefined>(this.db.prepare(s).get(...a))}
 private all<T>(s:string,...a:SQLInputValue[]):T[]{return as<T[]>(this.db.prepare(s).all(...a))}
 private run(s:string,...a:SQLInputValue[]){return this.db.prepare(s).run(...a)}
 private tx<T>(f:()=>T):T{this.db.exec('BEGIN IMMEDIATE');try{const v=f();this.db.exec('COMMIT');return v}catch(e){this.db.exec('ROLLBACK');throw e}}
 private journal(kind:string,detail:unknown){this.run('INSERT INTO audit(kind,detail) VALUES(?,?)',kind,canonical(detail));}
 private dirty(kind:string){this.run('INSERT INTO outbox(kind) VALUES(?)',kind);}
 init(){this.tx(()=>{if(this.one('SELECT * FROM singleton'))return;const s=canonical(initial);this.run('INSERT INTO singleton VALUES(1,1,0,?)',s);this.run('INSERT INTO revisions VALUES(1,?,?)',s,'init');
 for(const t of Object.values(tasks)){this.run("INSERT INTO goals VALUES(?,?,'active',1,NULL)",t.id,t.target);this.run('INSERT INTO timers VALUES(?,?,?,1)',t.id,Date.now()+3600000,3600000)}
 // Synthetic grant is owner-seeded locally, draft-only setting still denies write admission.
 for(const target of ['repo-a','repo-b','support'])this.run("INSERT INTO grants VALUES(?,?,'write',0)",'grant-'+target,target);
 this.journal('init',{revision:1});this.dirty('init')})}
 // Owner-only local document mutations share the same process-death-safe SQLite writer lock.
 // Filesystem effects themselves are not rolled back with SQLite; publication ordering makes interruption fail closed.
 documentMutation<T>(kind:'import'|'forget',mutate:()=>T):T{return this.tx(()=>{const result=mutate();this.journal('document-'+kind,result);return result})}
 close(){this.db.close()}
 current():Current{const r=requireRow(this.one<{rev:number,epoch:number,settings:string}>('SELECT * FROM singleton'),'initialize first');return {...r,settings:JSON.parse(r.settings)}}
 goals():Goal[]{return this.all<Goal>('SELECT * FROM goals ORDER BY id')}
 // Read admission and final delivery check use one SQLite statement/snapshot.
 readRevision(scope:string,capability:string):number{
  const t=taskFor(scope),row=this.one<{rev:number,settings:string,status:string}>(
   'SELECT singleton.rev,singleton.settings,goals.status FROM singleton JOIN goals ON goals.id=? WHERE singleton.id=1',scope);
  if(!row)throw Error('capability denied');
  const settings=JSON.parse(row.settings) as Settings;
  if(!settings.capabilities.includes(capability)||settings[t.enabled]!==true||row.status==='canceled')throw Error('capability denied');
  return row.rev;
 }
 private goal(id:string):Goal{return requireRow(this.one<Goal>('SELECT * FROM goals WHERE id=?',validId(id)),'unknown goal')}
 private obs(g:Goal):Observation|null{return g.observation?JSON.parse(g.observation):null}
 enqueue(goalId:string,eventId:string){validId(eventId);return this.tx(()=>{const g=this.goal(goalId);if(g.status!=='active'&&g.status!=='replan')return false;const changed=this.run("INSERT OR IGNORE INTO events VALUES(?,?,?,'queued')",eventId,g.id,g.version).changes===1;
 if(changed){this.run("UPDATE approvals SET status='invalidated' WHERE goal=? AND status IN ('pending','approved')",g.id);this.journal('enqueue',{goalId,eventId});this.dirty('event')}return changed})}
 tick(now=Date.now()){if(!Number.isSafeInteger(now)||now<0)throw Error('invalid clock');return this.tx(()=>{const queued:string[]=[];for(const t of this.all<Timer>('SELECT * FROM timers WHERE active=1 AND due<=? ORDER BY goal',now)){const g=this.goal(t.goal);if(g.status==='canceled'){this.run('UPDATE timers SET active=0 WHERE goal=?',g.id);continue}const id='timer:'+g.id+':'+t.due;const inserted=this.run("INSERT OR IGNORE INTO events VALUES(?,?,?,'queued')",id,g.id,g.version).changes===1;const next=t.due+(Math.floor((now-t.due)/t.period)+1)*t.period;this.run('UPDATE timers SET due=? WHERE goal=?',next,g.id);if(inserted){queued.push(id);this.run("UPDATE approvals SET status='invalidated' WHERE goal=? AND status IN ('pending','approved')",g.id)}}if(queued.length){this.journal('tick',{now,queued});this.dirty('timer')}return queued})}
 runGoal(eventId:string){return this.tx(()=>{const ev=requireRow(this.one<{id:string,goal:string,version:number,status:string}>('SELECT * FROM events WHERE id=?',validId(eventId)),'unknown event');
 if(ev.status!=='queued')return {status:ev.status};const g=this.goal(ev.goal);if(g.version!==ev.version||g.status==='canceled'){this.run("UPDATE events SET status='canceled' WHERE id=?",ev.id);this.dirty('stale-event');return {status:'canceled'}}
 const s=this.current(),t=taskFor(g.id);if(s.settings[t.enabled]!==true){this.run("UPDATE events SET status='canceled' WHERE id=?",ev.id);this.run("UPDATE goals SET status='canceled' WHERE id=?",g.id);this.dirty('disabled');return {status:'canceled'}}
 const o=observe(t,s.settings,ev.id,s.rev);this.run("UPDATE goals SET observation=?,status='active' WHERE id=?",canonical(o),g.id);this.run("UPDATE events SET status='done' WHERE id=?",ev.id);this.journal('verified-scripted-result',{goal:g.id,event:ev.id,result:o.result,revision:s.rev});this.dirty('result');return {status:'done',observation:o}})}
 propose(patch:unknown,actor:'agent'|'owner'='agent'){return this.tx(()=>{const c=this.current();patchSettings(c.settings,patch);const id=randomUUID();this.run("INSERT INTO proposals VALUES(?,?,?,'draft',?)",id,canonical(patch),c.rev,actor);this.journal('propose',{id,actor,base:c.rev});return id})}
 rollback(rev:number){const r=requireRow(this.one<{settings:string}>('SELECT settings FROM revisions WHERE rev=?',rev),'unknown revision');return this.propose(JSON.parse(r.settings),'owner')}
 preview(id:string):Preview{const p=requireRow(this.one<Proposal>('SELECT * FROM proposals WHERE id=?',validId(id)),'unknown proposal');if(p.status!=='draft')throw Error('proposal closed');const c=this.current();if(c.rev!==p.base)throw Error('stale base revision');
 const next=patchSettings(c.settings,JSON.parse(p.patch));const changes=Object.keys(next).filter(k=>canonical(next[k as keyof Settings])!==canonical(c.settings[k as keyof Settings]));
 const impact:Impact[]=this.goals().map(g=>{const t=taskFor(g.id);let decision:Decision='keep',reason='unaffected observed structured dependencies';
 if(g.status==='canceled'){reason='already canceled; rollback never resumes';}
 else if(next[t.enabled]!==true){decision='cancel';reason='target disabled';}
 else if(changes.includes('schedule')||affected(this.obs(g),t,changes)){decision='recompute';reason=changes.includes('schedule')?'schedule binding changed':'change/unknown/opaque dependency';}
 const pendingApprovals=decision==='keep'?this.all<{id:string}>("SELECT a.id FROM approvals a JOIN capability_actions b ON b.id=a.id WHERE a.goal=? AND a.status IN ('pending','approved') ORDER BY a.id",g.id).map(r=>r.id):this.all<{id:string}>("SELECT id FROM approvals WHERE goal=? AND status IN ('pending','approved') ORDER BY id",g.id).map(r=>r.id);
 const queuedEvents=decision==='keep'?[]:this.all<{id:string}>("SELECT id FROM events WHERE goal=? AND status='queued' ORDER BY id",g.id).map(r=>r.id);
 return {goal:g.id,decision,reason,pendingApprovals,queuedEvents}});
 const review={id,base:c.rev,epoch:c.epoch,next,changes,impact,digest:''};review.digest=hash({id,base:c.rev,epoch:c.epoch,next,changes,impact,goals:this.goals(),grants:this.all<Row>('SELECT * FROM grants ORDER BY id'),approvals:this.all<Row>('SELECT * FROM approvals ORDER BY id'),events:this.all<Row>('SELECT * FROM events ORDER BY id'),timers:this.all<Timer>('SELECT * FROM timers ORDER BY goal')});return review
 }
 activate(id:string,digest:string){return this.tx(()=>{const p=this.preview(id);if(p.digest!==digest)throw Error('stale or mismatched review digest');const rev=p.base+1;const cfg=canonical(p.next);this.run('UPDATE singleton SET settings=?,rev=? WHERE id=1',cfg,rev);this.run('INSERT INTO revisions VALUES(?,?,?)',rev,cfg,'activate:'+id);
 for(const i of p.impact){if(i.decision==='keep')continue;const g=this.goal(i.goal);this.run('UPDATE goals SET status=?,version=version+1 WHERE id=?',i.decision==='cancel'?'canceled':'replan',g.id);this.run("UPDATE approvals SET status='invalidated' WHERE goal=? AND status IN ('pending','approved')",g.id);this.run("UPDATE events SET status='canceled' WHERE goal=? AND status='queued'",g.id);if(i.decision==='recompute')this.run("INSERT INTO events VALUES(?,?,?,'queued')",'replan:'+rev+':'+g.id,g.id,g.version+1)}
 for(const i of p.impact){if(i.decision==='cancel')this.run('UPDATE timers SET active=0 WHERE goal=?',i.goal);else if(i.decision==='recompute'&&p.changes.includes('schedule')){const period=p.next.schedule==='hourly'?3600000:86400000;this.run('UPDATE timers SET due=?,period=? WHERE goal=?',Date.now()+period,period,i.goal)}}
 this.run("UPDATE approvals SET status='invalidated' WHERE id IN (SELECT id FROM capability_actions) AND status IN ('pending','approved')");this.run("UPDATE proposals SET status='activated' WHERE id=?",id);this.journal('activate',{revision:rev,impact:p.impact,digest});this.dirty('revision');return {revision:rev,impact:p.impact}})
 }
 revoke(grantId:string){return this.tx(()=>{const g=requireRow(this.one<Grant>('SELECT * FROM grants WHERE id=?',validId(grantId)),'unknown grant');if(g.revoked)return false;this.run('UPDATE grants SET revoked=1 WHERE id=?',g.id);this.run('UPDATE singleton SET epoch=epoch+1 WHERE id=1');this.run("UPDATE approvals SET status='invalidated' WHERE grantid=? AND status IN ('pending','approved')",g.id);this.journal('revoke',{grantId});this.dirty('revoke');return true})}
 grant(target:string,operation:string){return this.tx(()=>{if(operation!=='write'||!Object.values(tasks).some(t=>t.target===target))throw Error('invalid synthetic grant scope');const id='grant:'+randomUUID();this.run('INSERT INTO grants VALUES(?,?,?,0)',id,target,operation);this.run('UPDATE singleton SET epoch=epoch+1 WHERE id=1');this.journal('grant',{id,target,operation});this.dirty('grant');return {id,target,operation}})}
 requestEffect(goalId:string,grantId:string,now=Date.now()){return this.tx(()=>{const g=this.goal(goalId),grant=requireRow(this.one<Grant>('SELECT * FROM grants WHERE id=?',validId(grantId)),'unknown grant');if(g.status!=='active'||!g.observation||grant.revoked||grant.target!==g.target||grant.operation!=='write'||this.current().settings.draftOnly||!this.effectResult(g))throw Error('effect not allowed');const id=randomUUID(),expires=now+60_000;const observationHash=hash(this.obs(g));const digest=hash({id,goal:g.id,version:g.version,grant:grant.id,target:g.target,operation:grant.operation,expires,observationHash});this.run("INSERT INTO approvals VALUES(?,?,?,?,?,?,'pending',?)",id,g.id,g.version,grant.id,digest,observationHash,expires);this.journal('request-effect',{id,goalId,grantId});this.dirty('approval');return {id,digest,expires}})}
 approve(id:string,digest:string,now=Date.now()){this.tx(()=>{const a=this.approval(id);if(a.status!=='pending'||a.digest!==digest||a.expires<=now)throw Error('invalid approval');this.checkApproval(a);this.run("UPDATE approvals SET status='approved' WHERE id=?",id);this.journal('approve',{id,digest});this.dirty('approval')})}
 private approval(id:string){return requireRow(this.one<ApprovalRow>('SELECT * FROM approvals WHERE id=?',validId(id)),'unknown approval')}
 private effectResult(g:Goal){const obs=this.obs(g);if(!obs||obs.definition!==taskFor(g.id).generation||obs.reads.includes('*')||this.one("SELECT id FROM events WHERE goal=? AND status='queued'",g.id))return false;const old=this.one<{settings:string}>('SELECT settings FROM revisions WHERE rev=?',obs.settingsRevision);if(!old)return false;const previous=JSON.parse(old.settings) as Settings,latest=this.current().settings;for(const key of obs.reads){if(!Object.hasOwn(latest,key)||canonical(previous[key as keyof Settings])!==canonical(latest[key as keyof Settings]))return false}const r=obs.result;return !!r&&typeof r==='object'&&!Array.isArray(r)&&r.mode==='write'}
 private capabilityRow(id:string){return this.one<CapabilityRow>('SELECT * FROM capability_actions WHERE id=?',validId(id))}
 private checkCapability(g:Goal,grant:Grant,binding:CapabilityBinding,revision:number){
  const c=this.current(),o=this.obs(g),t=taskFor(g.id);
  if(g.status!=='active'||!o||o.definition!==t.generation||o.reads.includes('*')||c.rev!==revision||c.settings[t.enabled]!==true||c.settings.draftOnly||!c.settings.capabilities.includes(binding.capability)||g.id==='support'&&c.settings.quiet||grant.revoked||grant.target!==g.target||grant.operation!=='write'||binding.scope!==g.target||this.one("SELECT id FROM events WHERE goal=? AND status='queued'",g.id))throw Error('stale capability authority');
  return o;
 }
 requestCapability(goalId:string,grantId:string,binding:CapabilityBinding,now=Date.now()){
  return this.tx(()=>{
   const g=this.goal(goalId),grant=requireRow(this.one<Grant>('SELECT * FROM grants WHERE id=?',validId(grantId)),'unknown grant');
   const revision=this.current().rev,o=this.checkCapability(g,grant,binding,revision),id=randomUUID(),expires=now+300000,observationHash=hash(o);
   const digest=hash({id,goal:g.id,version:g.version,grant:grant.id,revision,expires,observationHash,binding});
   this.run("INSERT INTO approvals VALUES(?,?,?,?,?,?,'pending',?)",id,g.id,g.version,grant.id,digest,observationHash,expires);
   this.run('INSERT INTO capability_actions VALUES(?,?,?,NULL)',id,canonical(binding),revision);
   this.journal('request-capability',{id,goalId,grantId,capability:binding.capability});this.dirty('approval');return {id,digest,expires,binding,revision};
  });
 }
 capability(id:string){
  // Read the binding and approval atomically; concurrent admission updates both in one transaction.
  const row=requireRow(this.one<CapabilityRow&ApprovalRow>('SELECT b.id,b.binding,b.revision,b.admitted,a.goal,a.version,a.grantid,a.digest,a.observationHash,a.status,a.expires FROM capability_actions b JOIN approvals a ON a.id=b.id WHERE b.id=?',validId(id)),'unknown capability request');
  const {binding,revision,admitted,...approval}=row;
  return {id,binding:JSON.parse(binding) as CapabilityBinding,revision,admitted,approval};
 }
 // Owner-only, bounded redacted inbox. A single statement snapshots recorded status and
 // admission; argument bodies, digests and observations are deliberately not selected.
 listCapabilityRequests(filter:string,now=Date.now()){
  if(!['pending','approved','invalidated','consumed','all'].includes(filter))throw Error('invalid request status filter');
  const limit=100;
  const rows=this.all<{id:string;capability:string;scope:string;status:string;expires:number;admitted:number|null}>(
   "SELECT b.id,json_extract(b.binding,'$.capability') AS capability,json_extract(b.binding,'$.scope') AS scope,a.status,a.expires,b.admitted FROM capability_actions b JOIN approvals a ON a.id=b.id WHERE (?='all' OR a.status=?) ORDER BY CASE WHEN a.status IN ('pending','approved') AND a.expires>? THEN 0 ELSE 1 END,a.expires,b.id LIMIT ?",filter,filter,now,limit+1);
  return {filter,limit,truncated:rows.length>limit,requests:rows.slice(0,limit).map(row=>({...row,expiryPassed:row.expires<=now})),
   authorizationChecked:false,providerContacted:false,approvalCreated:false,effectDispatched:false};
 }
 checkCapabilityAdmission(id:string,expected:CapabilityBinding,now=Date.now()){
  const r=this.capability(id);if(canonical(r.binding)!==canonical(expected))throw Error('capability binding mismatch');
  if(r.admitted!==null)return false;
  if(this.pending().length)throw Error('projection pending; synchronize first');
  if(r.approval.status!=='approved'||r.approval.expires<=now)throw Error('approval missing or expired');
  this.checkApproval(r.approval);return true;
 }
 claimCapability(id:string,expected:CapabilityBinding,now=Date.now()){
  return this.tx(()=>{const r=this.capability(id);if(canonical(r.binding)!==canonical(expected))throw Error('capability binding mismatch');
   if(r.admitted!==null)return {fresh:false,...r};
   this.checkCapabilityAdmission(id,expected,now);
   this.run('UPDATE capability_actions SET admitted=? WHERE id=?',now,id);
   this.run("UPDATE approvals SET status='consumed' WHERE id=?",id);
   this.journal('capability-admitted',{id,digest:r.approval.digest});this.dirty('capability-admitted');return {fresh:true,...r,admitted:now};
  })
 }
 private checkApproval(a:ReturnType<Control['approval']>){const g=this.goal(a.goal),grant=requireRow(this.one<Grant>('SELECT * FROM grants WHERE id=?',a.grantid),'unknown grant');const external=this.capabilityRow(a.id);if(external){const o=this.checkCapability(g,grant,JSON.parse(external.binding),external.revision);if(g.version!==a.version||hash(o)!==a.observationHash)throw Error('stale capability observation');return {g,grant}}
 if(g.status!=='active'||g.version!==a.version||grant.revoked||grant.target!==g.target||grant.operation!=='write'||this.current().settings.draftOnly||!this.effectResult(g)||hash(this.obs(g))!==a.observationHash)throw Error('stale authority');return {g,grant}}
 dispatch(id:string,now=Date.now()){return this.tx(()=>{if(this.capabilityRow(id))throw Error('capability request must use gated dispatch');const existing=this.one('SELECT * FROM effects WHERE approval=?',validId(id));if(existing)return {status:'already-applied',effect:existing};if(this.pending().length)throw Error('projection pending; synchronize first');const a=this.approval(id);if(a.status!=='approved'||a.expires<=now)throw Error('approval missing or expired');const {g,grant}=this.checkApproval(a);const effectId='synthetic:'+id;this.run('INSERT INTO effects VALUES(?,?,?,?)',effectId,id,g.target,grant.operation);this.run("UPDATE approvals SET status='consumed' WHERE id=?",id);this.journal('synthetic-effect',{effectId,goal:g.id});this.dirty('effect');return {status:'applied',id:effectId}})}
 pending(){return this.all<{id:number,kind:string}>("SELECT id,kind FROM outbox WHERE status='pending' ORDER BY id")}
 projection(){return {current:this.current(),goals:this.goals().map(g=>({...g,observation:this.obs(g)})),grants:this.all<Grant>('SELECT * FROM grants ORDER BY id'),events:this.all<Row>('SELECT * FROM events ORDER BY id'),approvals:this.all<Row>('SELECT * FROM approvals ORDER BY id'),capabilityActions:this.all<Row>('SELECT * FROM capability_actions ORDER BY id'),effects:this.all<Row>('SELECT * FROM effects ORDER BY id'),timers:this.all<Timer>('SELECT * FROM timers ORDER BY goal'),pending:this.pending()}}
 async syncWith(apply:(projection:ReturnType<Control['projection']>)=>Promise<void>){this.db.exec('BEGIN IMMEDIATE');try{const projection=this.projection();const max=projection.pending.at(-1)?.id;if(max===undefined){this.db.exec('COMMIT');return 0}await apply(projection);this.run("UPDATE outbox SET status='synced' WHERE id<=?",max);this.journal('projection-synced',{max});this.db.exec('COMMIT');return max}catch(e){this.db.exec('ROLLBACK');throw e}}
 // This is the only intended agent-callable local SDK façade. Owner methods are not exposed.
 agent(){return {inspect:()=>this.projection(),propose:(patch:unknown)=>this.propose(patch,'agent'),preview:(id:string)=>this.preview(id),enqueue:(g:string,e:string)=>this.enqueue(g,e),requestEffect:(g:string,grant:string)=>this.requestEffect(g,grant)}}
}
