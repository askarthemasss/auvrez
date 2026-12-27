import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {canonical,digest} from './compiler.js';
const own=(v,k)=>Object.hasOwn(v,k);
const safeKey=k=>typeof k==='string'&&k.length<=128&&!['__proto__','constructor','prototype'].includes(k);
const record=v=>v&&typeof v==='object'&&!Array.isArray(v);
const exact=(v,keys)=>record(v)&&Object.keys(v).length===keys.length&&keys.every(k=>own(v,k));
function bound(v,depth=0){
 if(depth>30)throw new Error('JSON too deeply nested');
 if(v===null||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)||typeof v==='string'&&v.length<=65536)return;
 if(Array.isArray(v)&&v.length<=512){v.forEach(x=>bound(x,depth+1));return}
 if(record(v)&&Object.keys(v).length<=512){for(const [k,x] of Object.entries(v)){if(!safeKey(k))throw new Error('Unsafe object key');bound(x,depth+1)}return}
 throw new Error('Invalid or oversized JSON');
}
function pointer(v,path){
 if(typeof path!=='string'||path.length>512||path!==''&&!path.startsWith('/')||/~(?![01])/u.test(path))throw new Error('Invalid JSON pointer');
 for(const raw of path===''?[]:path.slice(1).split('/')){
  const k=raw.replace(/~1/g,'/').replace(/~0/g,'~');
  if(!safeKey(k)||!v||typeof v!=='object'||!own(v,k))throw new Error('Missing or unsafe referenced field');
  v=v[k];
 }
 return v;
}
const refs=new Set(['input','result','before','observed']);
function expression(e,ctx,depth=0,schemaOnly=false){
 if(depth>16||!record(e))throw new Error('Invalid expression');
 const next=x=>expression(x,ctx,depth+1,schemaOnly);
 if(exact(e,['ref','path'])){if(!refs.has(e.ref)||typeof e.path!=='string'||e.path.length>512||e.path!==''&&!e.path.startsWith('/')||/~(?![01])/u.test(e.path)||e.path.split('/').slice(1).some(k=>!safeKey(k.replace(/~1/g,'/').replace(/~0/g,'~'))))throw new Error('Invalid reference');return schemaOnly?null:pointer(ctx[e.ref],e.path)}
 if(exact(e,['literal'])){bound(e.literal);return e.literal}
 if(exact(e,['concat'])&&Array.isArray(e.concat)&&e.concat.length>0&&e.concat.length<=16){const a=e.concat.map(next);if(schemaOnly)return null;if(a.some(x=>typeof x!=='string'))throw new Error('Concat requires strings');return a.join('')}
 if(exact(e,['map'])&&exact(e.map,['from','path'])){const a=next(e.map.from);expression({ref:'input',path:e.map.path},{},depth+1,true);if(schemaOnly)return null;if(!Array.isArray(a)||a.length>512)throw new Error('Map requires bounded array');return a.map(x=>pointer(x,e.map.path))}
 throw new Error('Unsupported expression');
}
function readArgs(bindings,ctx,schemaOnly=false){
 if(!record(bindings)||Object.keys(bindings).length>32)throw new Error('Invalid observer bindings');
 return Object.fromEntries(Object.entries(bindings).map(([k,v])=>{if(!safeKey(k))throw new Error('Unsafe argument');return [k,expression(v,ctx,0,schemaOnly)]}));
}
function references(e){if(exact(e,['ref','path']))return [e.ref];if(exact(e,['concat']))return e.concat.flatMap(references);if(exact(e,['map']))return references(e.map.from);return []}
function enforceEvidence(actual,expected){const a=references(actual),e=references(expected);if(!a.includes('observed')||a.some(r=>r!=='observed')||!e.includes('input')||e.some(r=>!['input','before'].includes(r)))throw new Error('Predicate must compare an actual observation against requested input') }
function predicates(checks,ctx,schemaOnly=false){
 if(!Array.isArray(checks)||checks.length<1||checks.length>32)throw new Error('At least one bounded postcondition required');
 return checks.every(c=>{
  if(exact(c,['equals'])&&exact(c.equals,['actual','expected'])){
   enforceEvidence(c.equals.actual,c.equals.expected);
   const a=expression(c.equals.actual,ctx,0,schemaOnly),e=expression(c.equals.expected,ctx,0,schemaOnly);
   return schemaOnly||canonical(a)===canonical(e);
  }
  if(exact(c,['containsByKey'])&&exact(c.containsByKey,['actual','expected','key','equalFields','setFields'])){
   const p=c.containsByKey;enforceEvidence(p.actual,p.expected);const a=expression(p.actual,ctx,0,schemaOnly),e=expression(p.expected,ctx,0,schemaOnly);
   if(!safeKey(p.key)||![p.equalFields,p.setFields].every(x=>Array.isArray(x)&&x.length<=16&&x.every(safeKey))||p.equalFields.length+p.setFields.length===0)throw new Error('Invalid keyed comparison');
   if(schemaOnly)return true;
   if(!Array.isArray(a)||!Array.isArray(e)||!e.length||a.length>512||e.length>512)return false;
   if(new Set(e.map(x=>canonical(pointer(x,'/'+p.key)))).size!==e.length)return false;
   return e.every(row=>{
    const key=pointer(row,'/'+p.key),hits=a.filter(x=>record(x)&&own(x,p.key)&&canonical(x[p.key])===canonical(key));
    if(hits.length!==1)return false;
    const actual=hits[0];return p.equalFields.every(k=>own(actual,k)&&own(row,k)&&canonical(actual[k])===canonical(row[k]))&&p.setFields.every(k=>Array.isArray(actual[k])&&Array.isArray(row[k])&&row[k].every(v=>actual[k].some(w=>canonical(v)===canonical(w))));
   });
  }
  throw new Error('Unsupported predicate');
 });
}
const schemaValidator=schema=>{
 if(!record(schema))throw new Error('Explicit schema required');
 bound(schema);const ajv=new Ajv2020({strict:true,allErrors:false,validateFormats:true});addFormats(ajv);
 return ajv.compile(schema);
};
export function compileRecipe(manifest,recipe){
 bound(recipe);
 if(!exact(recipe,['version','provider','action','observer','observerArgs','captureBefore','checks'])||recipe.version!==1||![recipe.provider,recipe.action,recipe.observer].every(x=>typeof x==='string'&&x.length>0&&x.length<180)||typeof recipe.captureBefore!=='boolean'||recipe.action===recipe.observer)throw new Error('Invalid recipe');
 const tools=manifest.tools;if(!Array.isArray(tools)||new Set(tools.map(t=>t.name)).size!==tools.length)throw new Error('Invalid tool listing');
 const action=tools.find(t=>t.name===recipe.action),observer=tools.find(t=>t.name===recipe.observer);
 // Metadata is a candidate selector, not authorization. Trusted operator must separately review exact digest.
 if(!action||!observer||observer.annotations?.readOnlyHint!==true||action.annotations?.readOnlyHint===true||!observer.outputSchema)throw new Error('Action/observer missing or observer has no explicit output schema');
 readArgs(recipe.observerArgs,{},true);predicates(recipe.checks,{},true);
 const bindingRefs=Object.values(recipe.observerArgs).flatMap(references);
 if(bindingRefs.some(r=>!['input','result'].includes(r))||recipe.captureBefore&&bindingRefs.includes('result'))throw new Error('Observer binding is not available at the required phase');
 const expectedRefs=recipe.checks.flatMap(c=>references((c.equals??c.containsByKey).expected));if(expectedRefs.includes('before')&&!recipe.captureBefore)throw new Error('Before-observation required');
 schemaValidator(action.inputSchema);schemaValidator(observer.inputSchema);schemaValidator(observer.outputSchema);
 if(bindingRefs.includes('result'))schemaValidator(action.outputSchema);
 const compilation={recipe,toolDigest:digest({action,observer}),actionInput:action.inputSchema,actionOutput:action.outputSchema??null,needsResult:bindingRefs.includes('result'),observerInput:observer.inputSchema,observerOutput:observer.outputSchema};
 return {...compilation,digest:digest(compilation)};
}
export function validateAction(compiled,args){bound(args);return schemaValidator(compiled.actionInput)(args)}
export function assertUnchanged(compiled,live){
 const {recipe}=compiled,a=live.tools.find(t=>t.name===recipe.action),o=live.tools.find(t=>t.name===recipe.observer);
 if(!a||!o||digest({action:a,observer:o})!==compiled.toolDigest)throw new Error('Tool schema changed; new review required');
}
export function buildObserverArgs(compiled,ctx){const args=readArgs(compiled.recipe.observerArgs,ctx);bound(args);if(!schemaValidator(compiled.observerInput)(args))throw new Error('Invalid observer arguments');return args}
export function verifiedObservation(compiled,observed,ctx){bound(observed);if(!schemaValidator(compiled.observerOutput)(observed))return false;return predicates(compiled.recipe.checks,{...ctx,observed})}
export function validateObservation(compiled,observed){bound(observed);return schemaValidator(compiled.observerOutput)(observed)}

export function validateMutationOutput(compiled,result){if(!compiled.actionOutput)return !compiled.needsResult;bound(result);return schemaValidator(compiled.actionOutput)(result)}
