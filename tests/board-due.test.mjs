import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {BoardService} from '../lib/service.ts';
import {localInstant,nextDueDate,nextDueInstant,previousDueDate,previousDueInstant} from '../lib/due.ts';
import {execute,readOperations,toolDefinitions} from '../lib/operations.ts';
import {phoneTools} from '../lib/phone-grants.ts';
import {nextOccurrence} from '../lib/model.ts';

const sqlite=new DatabaseSync(':memory:');
for(const file of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())sqlite.exec(readFileSync('drizzle/'+file,'utf8'));
class Prepared{constructor(query,args=[]){this.query=query;this.args=args}bind(...args){return new Prepared(this.query,args)}async first(){return sqlite.prepare(this.query).get(...this.args)??null}async all(){return {results:sqlite.prepare(this.query).all(...this.args)}}}
const db={prepare:q=>new Prepared(q),batch:async statements=>{sqlite.exec('BEGIN');try{const result=statements.map(s=>/^SELECT/i.test(s.query)?{results:sqlite.prepare(s.query).all(...s.args)}:sqlite.prepare(s.query).run(...s.args));sqlite.exec('COMMIT');return result}catch(error){sqlite.exec('ROLLBACK');throw error}}};
const alice=new BoardService(db,'alice'),bob=new BoardService(db,'bob');

assert.ok(readOperations.has('list_due_task_occurrences'));
assert.ok(!phoneTools.has('list_due_task_occurrences'));
assert.equal(toolDefinitions.find(t=>t.name==='list_due_task_occurrences')?.annotations.readOnlyHint,true);
assert.ok(readOperations.has('list_board_date_tasks'));
assert.ok(!phoneTools.has('list_board_date_tasks'));

assert.equal(new Date(localInstant('2026-03-08','02:30','America/Toronto')).toISOString(),'2026-03-08T07:30:00.000Z');
assert.equal(new Date(localInstant('2026-11-01','01:30','America/Toronto')).toISOString(),'2026-11-01T05:30:00.000Z');
assert.equal(nextOccurrence('2026-12-11',{frequency:'daily',interval:1}),'2026-12-12');
assert.equal(nextOccurrence('2026-12-11',{frequency:'weekly',interval:2}),'2026-12-25');
const fold={dueDate:'2026-10-31',dueTime:'01:30',timezone:'America/Toronto',recurrence:{frequency:'daily',interval:1}};
assert.equal(new Date(nextDueInstant(fold,Date.parse('2026-11-01T05:31:00Z'))).toISOString(),'2026-11-02T06:30:00.000Z');
assert.equal(new Date(previousDueInstant(fold,Date.parse('2026-11-01T06:30:00Z'))).toISOString(),'2026-11-01T05:30:00.000Z');
const seven={dueDate:'2026-03-07',dueTime:'07:00',timezone:'America/Toronto',recurrence:{frequency:'daily',interval:1}};
assert.equal(new Date(nextDueInstant(seven,Date.parse('2026-03-08T00:00:00Z'))).toISOString(),'2026-03-08T11:00:00.000Z');
assert.equal(new Date(nextDueInstant(seven,Date.parse('2026-11-01T00:00:00Z'))).toISOString(),'2026-11-01T12:00:00.000Z');
const weeklySeven={...seven,dueDate:'2026-03-01',recurrence:{frequency:'weekly',interval:1}};
assert.equal(new Date(nextDueInstant(weeklySeven,Date.parse('2026-03-08T00:00:00Z'))).toISOString(),'2026-03-08T11:00:00.000Z');
assert.equal(nextDueDate({dueDate:'2026-12-09',recurrence:{frequency:'daily',interval:1}},'2026-12-11'),'2026-12-11');
assert.equal(previousDueDate({dueDate:'2026-12-01',recurrence:{frequency:'weekly',interval:1}},'2026-12-11'),'2026-12-08');

const start='2026-12-11T12:00:00.000Z',until='2026-12-11T12:30:00.000Z';
const daily={dueDate:'2026-12-10',dueTime:'07:00',timezone:'America/Toronto',recurrence:{frequency:'daily',interval:1}};
const created=[];
for(let i=0;i<55;i++)created.push(await alice.mutate('create',{requestKey:`daily-due-${i}`,task:{title:`Routine ${i}`,...daily,status:'InProgress'}}));
const old=await alice.mutate('create',{requestKey:'oneoff-old',task:{title:'Old one-off',dueDate:'2025-01-01',dueTime:'07:00',timezone:'America/Toronto'}});
const weekly=await alice.mutate('create',{requestKey:'weekly-overdue',task:{title:'Weekly overdue',dueDate:'2026-12-01',dueTime:'07:00',timezone:'America/Toronto',recurrence:{frequency:'weekly',interval:1}}});
const monthly=await alice.mutate('create',{requestKey:'monthly-overdue',task:{title:'Monthly overdue',dueDate:'2026-11-10',dueTime:'07:00',timezone:'America/Toronto',recurrence:{frequency:'monthly',interval:1,anchorDay:10}}});
const upcoming=await alice.mutate('create',{requestKey:'oneoff-upcoming',task:{title:'Upcoming',dueDate:'2026-12-11',dueTime:'09:00',timezone:'America/Toronto'}});
await bob.mutate('create',{requestKey:'private-bob',task:{title:'Private',...daily}});
const paused=[];
for(const [status,attention,sample,archived] of [
 ['OnHold','none',false,false],['Canceled','none',false,false],['Reference','none',false,false],['Completed','none',false,false],
 ['ToDo','blocked',false,false],['ToDo','waiting',false,false],['ToDo','none',true,false],['ToDo','none',false,true],
]){
 const task=await alice.mutate('create',{requestKey:`excluded-${status}-${attention}-${sample}-${archived}`,task:{title:'Not actionable',...daily,status,attention,sample}});
 if(status==='OnHold'||attention==='blocked'||attention==='waiting')paused.push(task.id);
 if(archived)await alice.mutate('archive',{id:task.id,expectedRevision:task.revision,requestKey:'archive-excluded'});
}
await alice.mutate('create',{requestKey:'date-only',task:{title:'Date only',dueDate:'2026-12-11',timezone:'America/Toronto'}});

const first=await execute(alice,'list_due_task_occurrences',{from:start,until,includeOverdue:true,limit:17});
assert.equal(first.occurrences.length,17);
assert.equal(first.hasMore,true);
assert.equal(first.nextDueAt,'2026-12-11T14:00:00.000Z');
assert.equal(first.occurrences[0].taskId,old.id);
assert.equal(first.occurrences[0].overdue,true);
const all=[...first.occurrences];let cursor=first.nextCursor;
while(cursor){const page=await execute(alice,'list_due_task_occurrences',{from:start,until,includeOverdue:true,limit:17,cursor});all.push(...page.occurrences);cursor=page.nextCursor;assert.equal(page.nextDueAt,first.nextDueAt)}
assert.equal(all.length,61); // 55 current + 3 paused refs + one old one-off + overdue weekly/monthly.
assert.equal(new Set(all.map(x=>x.occurrenceId)).size,all.length);
assert.equal(all.filter(x=>x.overdue).length,3);
assert.equal(all.filter(x=>!x.overdue).length,58);
assert.equal(all.filter(x=>x.taskId===created[0].id).length,1); // Today's due event replaces yesterday's overdue reference.
assert.ok(paused.every(id=>all.some(x=>x.taskId===id)));
assert.ok(all.every(x=>[old.id,weekly.id,monthly.id,...paused].includes(x.taskId)||created.some(t=>t.id===x.taskId)));
assert.ok(all.every(x=>x.occurrenceId===`${x.taskId}@${x.scheduledAt}`));

const plain=await execute(alice,'list_due_task_occurrences',{from:start,until,limit:50});
assert.equal(plain.occurrences.length,50);
assert.ok(plain.occurrences.every(x=>x.overdue===undefined));
const future=await execute(alice,'list_due_task_occurrences',{from:until,until:'2026-12-11T15:00:00.000Z'});
assert.equal(future.occurrences.find(x=>x.taskId===upcoming.id)?.scheduledAt,'2026-12-11T14:00:00.000Z');
assert.equal(future.nextDueAt,'2026-12-12T12:00:00.000Z');
await assert.rejects(()=>execute(bob,'list_due_task_occurrences',{from:start,until,includeOverdue:true,limit:17,cursor:first.nextCursor}),e=>e.code==='invalid_cursor');
await assert.rejects(()=>execute(alice,'list_due_task_occurrences',{from:start,until:'2026-12-13T12:00:00.000Z'}),e=>e.code==='invalid_window');
await assert.rejects(()=>execute(alice,'list_due_task_occurrences',{from:start,until,includeOverdue:false,cursor:first.nextCursor}),e=>e.code==='invalid_cursor');

const changed=await alice.mutate('update',{id:created[0].id,expectedRevision:created[0].revision,requestKey:'revision-change',patch:{title:'Changed task'}});
assert.equal(changed.revision,2);
await assert.rejects(()=>execute(alice,'list_due_task_occurrences',{from:start,until,includeOverdue:true,limit:17,cursor:first.nextCursor}),e=>e.code==='invalid_cursor');

const completed=await alice.mutate('complete',{id:created[1].id,expectedRevision:created[1].revision,requestKey:'complete-daily'});
assert.equal(completed.dueDate,'2026-12-11');
assert.equal(completed.status,'ToDo');
const tomorrowArgs={from:'2026-12-12T12:00:00.000Z',until:'2026-12-12T12:30:00.000Z'};
let tomorrow=await execute(alice,'list_due_task_occurrences',tomorrowArgs);
const nextDay=[...tomorrow.occurrences];
while(tomorrow.nextCursor){tomorrow=await execute(alice,'list_due_task_occurrences',{...tomorrowArgs,cursor:tomorrow.nextCursor});nextDay.push(...tomorrow.occurrences)}
assert.ok(nextDay.some(x=>x.taskId===created[1].id));
assert.ok(nextDay.some(x=>x.taskId===created[2].id)); // InProgress without Complete still recurs.

const dateOld=await alice.mutate('create',{requestKey:'date-old',task:{title:'Older date-only card',dueDate:'2026-12-01'}});
const dateToday=await alice.mutate('create',{requestKey:'date-today',task:{title:'Today date-only card',dueDate:'2026-12-10'}});
const dateFuture=await alice.mutate('create',{requestKey:'date-future',task:{title:'Future date-only card',dueDate:'2026-12-15'}});
const dateDaily=await alice.mutate('create',{requestKey:'date-daily',task:{title:'Daily date-only card',dueDate:'2026-12-09',timezone:'America/Toronto',recurrence:{frequency:'daily',interval:1},status:'InProgress'}});
const dateWeekly=await alice.mutate('create',{requestKey:'date-weekly',task:{title:'Weekly date-only card',dueDate:'2026-12-01',timezone:'America/Toronto',recurrence:{frequency:'weekly',interval:1}}});
const dateMonthly=await alice.mutate('create',{requestKey:'date-monthly',task:{title:'Monthly date-only card',dueDate:'2026-11-10',timezone:'America/Toronto',recurrence:{frequency:'monthly',interval:1,anchorDay:10}}});
const dateBlocked=await alice.mutate('create',{requestKey:'date-blocked',task:{title:'Blocked date-only card',dueDate:'2026-12-10',status:'OnHold',attention:'blocked'}});
await alice.mutate('create',{requestKey:'date-sample',task:{title:'Sample date-only',dueDate:'2026-12-10',sample:true}});
await alice.mutate('create',{requestKey:'date-terminal',task:{title:'Canceled date-only',dueDate:'2026-12-10',status:'Canceled'}});
await bob.mutate('create',{requestKey:'date-bob',task:{title:'Private date-only',dueDate:'2026-12-10'}});
const dateArgs={asOf:'2026-12-10T13:00:00.000Z',timezone:'America/Toronto',lookaheadDays:7,limit:2};
let datePage=await execute(alice,'list_board_date_tasks',dateArgs);
const dateRefs=[...datePage.tasks],dateCursor=datePage.nextCursor;
while(datePage.nextCursor){datePage=await execute(alice,'list_board_date_tasks',{...dateArgs,cursor:datePage.nextCursor});dateRefs.push(...datePage.tasks)}
assert.equal(dateRefs.length,10);
assert.equal(new Set(dateRefs.map(x=>x.occurrenceId)).size,dateRefs.length);
assert.ok(dateRefs.every(x=>x.occurrenceId===`${x.taskId}@${x.dueDate}`));
assert.equal(dateRefs.find(x=>x.taskId===dateOld.id)?.phase,'overdue');
assert.equal(dateRefs.find(x=>x.taskId===dateOld.id)?.timezone,'America/Toronto');
assert.equal(dateRefs.find(x=>x.taskId===dateToday.id)?.phase,'due');
assert.equal(dateRefs.find(x=>x.taskId===dateFuture.id)?.phase,'upcoming');
assert.deepEqual(dateRefs.filter(x=>x.taskId===dateDaily.id).map(x=>[x.dueDate,x.phase]),[['2026-12-10','due'],['2026-12-11','upcoming']]);
assert.deepEqual(dateRefs.filter(x=>x.taskId===dateWeekly.id).map(x=>[x.dueDate,x.phase]),[['2026-12-08','overdue'],['2026-12-15','upcoming']]);
assert.equal(dateRefs.find(x=>x.taskId===dateMonthly.id)?.phase,'due');
assert.equal(dateRefs.find(x=>x.taskId===dateBlocked.id)?.attention,'blocked');
assert.equal(dateRefs.find(x=>x.taskId===dateBlocked.id)?.status,'OnHold');
assert.ok(dateRefs.some(x=>x.dueDate==='2026-12-11'&&x.phase==='upcoming'));
const previousEvening=await execute(alice,'list_board_date_tasks',{asOf:'2026-12-11T03:00:00.000Z',timezone:'America/Toronto',lookaheadDays:1,limit:50});
assert.equal(previousEvening.tasks.find(x=>x.taskId===dateToday.id)?.phase,'due');
await assert.rejects(()=>execute(bob,'list_board_date_tasks',{...dateArgs,cursor:dateCursor}),e=>e.code==='invalid_cursor');
await assert.rejects(()=>execute(alice,'list_board_date_tasks',{...dateArgs,timezone:'Not/A_Zone'}),e=>e.code==='invalid_timezone');
await alice.mutate('update',{id:dateOld.id,expectedRevision:dateOld.revision,requestKey:'date-edit',patch:{title:'Edited old date card'}});
await assert.rejects(()=>execute(alice,'list_board_date_tasks',{...dateArgs,cursor:dateCursor}),e=>e.code==='invalid_cursor');

console.log('PASS timed and date-only board sweeps, recurrence, DST, overdue/upcoming, pagination, owner isolation, and eligibility');
