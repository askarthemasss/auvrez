import {DatabaseSync} from 'node:sqlite';
import {digest,canonical} from './compiler.js';
import {compileRecipe,assertUnchanged,validateAction,buildObserverArgs,verifiedObservation,validateObservation,validateMutationOutput} from './recipe.js';
// Only a trusted host/operator may construct provider capabilities and approve recipes or requests.
// Ledger persists exact local approvals; no provider idempotency guarantee is implied.
export class RecipeRuntime{
 constructor(path=':memory:'){
  this.db=new DatabaseSync(path);
  this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
   CREATE TABLE IF NOT EXISTS recipe_reviews(digest TEXT PRIMARY KEY,compiled TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS recipe_runs(key TEXT PRIMARY KEY,contract TEXT NOT NULL,scope TEXT NOT NULL,args TEXT NOT NULL,state TEXT NOT NULL,receipt TEXT);`)
 }
 review(manifest,recipe,expectedDigest){
  const c=compileRecipe(manifest,recipe);
  if(c.digest!==expectedDigest)throw new Error('Review digest mismatch');
  this.db.prepare('INSERT OR IGNORE INTO recipe_reviews VALUES (?,?)').run(c.digest,canonical(c));return c.digest;
 }
 lookup(d){const r=this.db.prepare('SELECT compiled FROM recipe_reviews WHERE digest=?').get(d);if(!r)return null;const c=JSON.parse(r.compiled),{digest:actual,...body}=c;if(actual!==d||digest(body)!==d)throw new Error('Corrupt review');return c}
 approve(key,d,scope,args){
  if(typeof key!=='string'||!key||key.length>128||typeof scope!=='string'||!scope||scope.length>256)throw new Error('Invalid key or scope');
  const c=this.lookup(d);if(!c||!validateAction(c,args))throw new Error('Unreviewed or invalid action');
  this.db.prepare("INSERT OR IGNORE INTO recipe_runs VALUES (?,?,?,?,'approved',NULL)").run(key,d,scope,canonical(args));
  const r=this.get(key);if(r.contract!==d||r.scope!==scope||r.args!==canonical(args))throw new Error('Conflicting logical operation');
  return r.state;
 }
 get(key){return this.db.prepare('SELECT * FROM recipe_runs WHERE key=?').get(key)}
 receipt(key){const r=this.get(key);if(!r)return null;return r.receipt?{state:r.state,...JSON.parse(r.receipt)}:{state:r.state==='running'?'outcome_unknown':r.state}}
 finish(key,state,receipt){
  if(this.db.prepare("UPDATE recipe_runs SET state=?,receipt=? WHERE key=? AND state='running'").run(state,canonical(receipt),key).changes!==1)throw new Error('Invalid state transition');
  return {state,...receipt};
 }
 async execute(key,provider){
  const r=this.get(key);if(!r)throw new Error('Exact operation not approved');
  const c=this.lookup(r.contract);if(!c||provider.id!==c.recipe.provider||provider.scope!==r.scope)throw new Error('Provider or scope mismatch');
  if(r.state!=='approved')return this.receipt(key);
  const input=JSON.parse(r.args);if(!validateAction(c,input))throw new Error('Invalid approved args');
  // Read-only dynamic metadata before claiming. Do not invoke a drifted implementation.
  assertUnchanged(c,await provider.list());
  if(this.db.prepare("UPDATE recipe_runs SET state='running' WHERE key=? AND state='approved'").run(key).changes!==1)return this.receipt(key);
  const ctx={input};let signal='returned';
  if(c.recipe.captureBefore){
   try{ctx.before=await provider.call(c.recipe.observer,buildObserverArgs(c,ctx));if(!validateObservation(c,ctx.before))throw new Error('Invalid before observation')}
   catch{return this.finish(key,'not_dispatched',{reason:'pre_observation_failed'})}
  }
  // No retries for an action. Independent observation may still show the desired state.
  try{const returned=await provider.call(c.recipe.action,input);if(validateMutationOutput(c,returned))ctx.result=returned;else signal='invalid_response'}catch{signal='uncertain'}
  try{
   const observed=await provider.call(c.recipe.observer,buildObserverArgs(c,ctx));
   if(verifiedObservation(c,observed,ctx))return this.finish(key,'desired_state_verified',{signal,contract:r.contract,observationDigest:digest(observed),meaning:'Desired state observed, not exactly-once effect provenance'});
   return this.finish(key,'outcome_unknown',{signal,reason:'postcondition_not_verified'});
  }catch{return this.finish(key,'outcome_unknown',{signal,reason:'observer_unavailable_or_invalid'})}
 }
 close(){this.db.close()}
}
