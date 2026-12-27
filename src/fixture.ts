import {mkdirSync,writeFileSync,readFileSync,existsSync,realpathSync,lstatSync,readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
const marker='auvrez-local-fixture-v1';
export function fixtureDir(dir:string){const d=realpathSync(dir),m=join(d,'.auvrez-fixture');if(!lstatSync(m).isFile()||readFileSync(m,'utf8')!==marker)throw Error('uninitialized private fixture');return d}
export function git(dir:string,...args:string[]){return execFileSync('git',['-C',join(dir,'repo'),'-c','core.hooksPath=/dev/null',...args],{encoding:'utf8',timeout:5000,stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH??'/usr/bin:/bin',HOME:dir,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0'}}).trim()}
export function tickets(dir:string){return new DatabaseSync(join(dir,'tickets.sqlite'))}
export function initFixture(input:string){
 const dir=resolve(input);if(existsSync(dir)){if(lstatSync(dir).isSymbolicLink()||readdirSync(dir).length)throw Error('init requires a new or empty private directory')}else mkdirSync(dir,{recursive:true,mode:0o700});
 mkdirSync(join(dir,'repo'),{mode:0o700});writeFileSync(join(dir,'research.txt'),'Auvrez demo notes: compare ticket triage and repository workflows. All data is synthetic.\n',{mode:0o600});
 git(dir,'init','-b','main');writeFileSync(join(dir,'repo','README.md'),'Disposable Auvrez fixture\n');git(dir,'add','README.md');git(dir,'-c','user.name=Auvrez Fixture','-c','user.email=fixture@example.invalid','commit','-m','Initial fixture');
 const db=tickets(dir);try{db.exec('CREATE TABLE tickets(id TEXT PRIMARY KEY,title TEXT NOT NULL,body TEXT NOT NULL); CREATE TABLE dispatches(id INTEGER PRIMARY KEY,requested TEXT NOT NULL);');db.prepare('INSERT INTO tickets VALUES (?,?,?)').run('demo','Demo issue','Synthetic fixture only.')}finally{db.close()}
 writeFileSync(join(dir,'.auvrez-fixture'),marker,{mode:0o600});return dir;
}
