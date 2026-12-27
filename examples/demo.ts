import {Host} from '../src/host.ts';
import {git} from '../src/fixture.ts';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const root=mkdtempSync(join(tmpdir(),'auvrez-demo-')),dir=join(root,'fixture'),h=Host.init(dir);
try{
 const research=await h.read('research.read',{});
 const p=h.agent().propose({draftOnly:false});const preview=h.agent().preview(p);h.control.activate(p,preview.digest);
 for(const scope of ['support','repo-a'])h.agent().enqueue(scope,'demo-'+scope);
 for(const e of h.control.projection().events.filter(e=>e.status==='queued'))h.control.runGoal(String(e.id));
 const a=h.agent().request('ticket.create',{id:'demo-new',title:'Local example',body:'No real account'},'grant-support');
 const b=h.agent().request('git.branch',{name:'demo-branch',base:git(dir,'rev-parse','main')},'grant-repo-a');
 // Simulated explicit owner decisions in disposable demo only. Agent cannot do these.
 h.control.approve(a.id,a.digest);h.control.approve(b.id,b.digest);
 await h.sync();const ticket=await h.dispatch(a.id);
 await h.sync();const branch=await h.dispatch(b.id);
 await h.sync();
 console.log(JSON.stringify({research,proposal:preview.impact,ticket,branch,readback:await h.read('ticket.read',{id:'demo-new'}),native:(await h.nativeStatus()).agent?.metadata,duplicate:(await h.dispatch(a.id)).receipt},null,2));
 if(ticket.receipt.state!=='desired_state_verified'||branch.receipt.state!=='desired_state_verified')throw Error('demo outcome not verified')
}finally{h.close();rmSync(root,{recursive:true,force:true})}
