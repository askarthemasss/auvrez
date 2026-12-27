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
