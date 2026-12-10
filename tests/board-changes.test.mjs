import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {BoardService} from '../lib/service.ts';
import {execute,readOperations,toolDefinitions} from '../lib/operations.ts';
import {phoneTools} from '../lib/phone-grants.ts';
const sqlite=new DatabaseSync(':memory:');for(const f of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())sqlite.exec(readFileSync('drizzle/'+f,'utf8'));
class Prepared{constructor(query,args=[]){this.query=query;this.args=args}bind(...args){return new Prepared(this.query,args)}async first(){return sqlite.prepare(this.query).get(...this.args)??null}async all(){return {results:sqlite.prepare(this.query).all(...this.args)}}}
const db={prepare:q=>new Prepared(q),batch:async statements=>{sqlite.exec('BEGIN');try{const r=statements.map(s=>/^SELECT/i.test(s.query)?{results:sqlite.prepare(s.query).all(...s.args)}:sqlite.prepare(s.query).run(...s.args));sqlite.exec('COMMIT');return r}catch(e){sqlite.exec('ROLLBACK');throw e}}};
const alice=new BoardService(db,'alice'),bob=new BoardService(db,'bob');
for(const name of ['list_board_changes','list_board_attachments_snapshot']){assert.ok(readOperations.has(name));assert.ok(!phoneTools.has(name));assert.ok(toolDefinitions.find(t=>t.name===name)?.annotations.readOnlyHint)}
const initial=await execute(alice,'list_board_changes',{});assert.equal(initial.baseline,true);assert.equal(initial.hasMore,false);assert.deepEqual(initial.changes,[]);
let t=await alice.mutate('create',{requestKey:'create-feed-01',task:{title:'Feed task'}});
const comment=await alice.activity.mutate('add',{taskId:t.id,body:'message',requestKey:'create-comment-01'});
for(let i=0;i<5;i++)t=await alice.mutate('update',{id:t.id,expectedRevision:t.revision,patch:{title:`Feed task ${i}`},requestKey:`feed-task-edit-${i}`});
await bob.mutate('create',{requestKey:'create-bob-01',task:{title:'Private other owner'}});
let cursor=initial.nextCursor,events=[];
do{const page=await execute(alice,'list_board_changes',{cursor,limit:2});events.push(...page.changes);cursor=page.nextCursor;if(!page.hasMore)break}while(true);
assert.equal(events.filter(e=>e.kind==='task').length,6);assert.equal(events.filter(e=>e.kind==='comment').length,1);assert.ok(events.every(e=>e.taskId===t.id));assert.ok(events.some(e=>e.objectId===comment.id));assert.equal((await alice.boardChanges(cursor)).changes.length,0);
await assert.rejects(()=>bob.boardChanges(cursor),e=>e.code==='invalid_cursor');
const owner='alice', insert=sqlite.prepare('INSERT INTO attachments(owner,id,task_id,payload,object_key,request_key,fingerprint,ready,size) VALUES(?,?,?,?,?,?,?,?,?)');
for(let i=0;i<5;i++)insert.run(owner,`a${i}`,t.id,'{}','key',`request${i}`,'fp',i===1?0:1,1);
insert.run('bob','b0',t.id,'{}','key','reqbob','fp',1,1);
let snapshot=await alice.boardAttachmentSnapshot(null,2);assert.deepEqual(snapshot.attachments.map(a=>a.id),['a0','a2']);
sqlite.prepare('UPDATE attachments SET ready=1 WHERE owner=? AND id=?').run(owner,'a1');
let pages=[...snapshot.attachments];while(snapshot.nextCursor){snapshot=await alice.boardAttachmentSnapshot(snapshot.nextCursor,2);pages.push(...snapshot.attachments)}
assert.deepEqual(pages.map(a=>a.id),['a0','a2','a3','a4']);
snapshot=await alice.boardAttachmentSnapshot(null,2);pages=[...snapshot.attachments];while(snapshot.nextCursor){snapshot=await alice.boardAttachmentSnapshot(snapshot.nextCursor,2);pages.push(...snapshot.attachments)}
assert.deepEqual(pages.map(a=>a.id),['a0','a1','a2','a3','a4']);
const cross=await alice.boardAttachmentSnapshot(null,2);await assert.rejects(()=>bob.boardAttachmentSnapshot(cross.nextCursor),e=>e.code==='invalid_cursor');
await assert.rejects(()=>execute(alice,'list_board_changes',{cursor:'bad'}));await assert.rejects(()=>execute(alice,'list_board_changes',{cursor:''}));await assert.rejects(()=>execute(alice,'list_board_changes',{limit:31}));
console.log('PASS change pagination, owner isolation, atomic checkpoints, pending attachment completion and full snapshot');
