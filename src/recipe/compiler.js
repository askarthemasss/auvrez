import {createHash} from 'node:crypto';
export function canonical(x){
 if(x===null||typeof x==='string'||typeof x==='boolean'||typeof x==='number'&&Number.isFinite(x))return JSON.stringify(x);
 if(Array.isArray(x))return '['+x.map(canonical).join(',')+']';
 if(x&&typeof x==='object')return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
 throw new Error('Unsupported JSON value');
}
export const digest=x=>createHash('sha256').update(canonical(x)).digest('hex');
const scalar=new Set(['string','number','integer','boolean']);
const fields=s=>{
 if(!s||s.type!=='object'||s.additionalProperties!==false||!s.properties||!Array.isArray(s.required))return null;
 const names=Object.keys(s.properties);
 if(names.length===0||names.some(k=>!/^\w{1,80}$/.test(k)||['__proto__','constructor','prototype'].includes(k)||!scalar.has(s.properties[k]?.type)||Object.keys(s.properties[k]).some(p=>p!=='type'))||names.length!==s.required.length||!names.every(k=>s.required.includes(k)))return null;
 return s.properties;
};
export function discover(tools){
 if(!Array.isArray(tools)||tools.some(t=>typeof t.name!=='string')||new Set(tools.map(t=>t.name)).size!==tools.length)throw new Error('Invalid or duplicate tool listing');
 return tools.map(({name,inputSchema,outputSchema})=>({name,inputSchema,outputSchema}));
}
export function propose(tools,action){
 const list=discover(tools), m=/^(create|update)_([a-z][a-z0-9_]*)$/.exec(action);
 if(!m)return {status:'abstain',reason:'unsupported_action'};
 const write=list.find(t=>t.name===action),reads=list.filter(t=>['get_'+m[2],'read_'+m[2]].includes(t.name));
 if(!write||reads.length!==1)return {status:'abstain',reason:'observer_missing_or_ambiguous'};
 const read=reads[0],wi=fields(write.inputSchema),wo=fields(write.outputSchema),ri=fields(read.inputSchema),ro=fields(read.outputSchema);
 if(!wi||!wo||!ri||!ro||Object.keys(ri).length!==1)return {status:'abstain',reason:'unsupported_schema'};
 const id=Object.keys(ri)[0], source=Object.hasOwn(wi,id)?'input':'result';
 if(m[1]==='update'&&source!=='input'||!Object.hasOwn(ro,id)||!Object.hasOwn(source==='input'?wi:wo,id)||ro[id].type!==ri[id].type||(source==='input'?wi:wo)[id].type!==ri[id].type)return {status:'abstain',reason:'identity_mismatch'};
 const checks=Object.keys(wi).filter(k=>k!==id).sort();
 if(!checks.length||checks.some(k=>!Object.hasOwn(ro,k)||ro[k].type!==wi[k].type))return {status:'abstain',reason:'field_mapping_uncertain'};
 const contract={action,observer:read.name,id,source,checks,writeInput:write.inputSchema,writeOutput:write.outputSchema,readInput:read.inputSchema,readOutput:read.outputSchema,version:1};
 return {status:'draft',contract,digest:digest(contract),notices:['Operator review required; schema similarity is not proof of semantics.','No mutation retries. A lost returned ID cannot be recovered automatically.']};
}
export function validate(schema,value){
 const f=fields(schema);
 if(!f||!value||Array.isArray(value)||typeof value!=='object'||Object.keys(value).length!==Object.keys(f).length)return false;
 return Object.keys(f).every(k=>Object.hasOwn(value,k)&&(f[k].type==='integer'?Number.isSafeInteger(value[k]):typeof value[k]===f[k].type&&(f[k].type!=='number'||Number.isFinite(value[k]))));
}
