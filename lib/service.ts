import { z } from 'zod';
import {TASK_CAPACITY} from './capacity';
import { editChecklist } from './checklist';
import { taskSchema,taskInput,validateTask,inputOf,nextOccurrence,samples,exportSchema,commentSchema,attachmentSchema, type Task } from './model';
import { AppError } from './errors';
export { AppError } from './errors';
import { ActivityService,commentInput } from './activity';
import { prepareAttachment } from './attachments';
import { backupPage, migrationPage } from './backup';
import { base64,unbase64,stableId } from './safety';
import {addCalendarDays,dateEligible,dueEligible,localDate,nextDueDate,nextDueInstant,previousDueDate,previousDueInstant} from './due';
const keySchema=z.string().min(8).max(120).regex(/^[A-Za-z0-9_.:-]+$/);
const idSchema=z.string().uuid();
const revisionSchema=z.number().int().positive();
const parse=(r:any):Task=>taskSchema.parse(JSON.parse(r.payload));
function stable(v:any):string {return JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.keys(x).sort().reduce((o:any,k)=>(o[k]=x[k],o),{}):x)}
async function hash(s:string){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))].map(b=>b.toString(16).padStart(2,'0')).join('')}
export class BoardService {
constructor(private db:D1Database,private owner:string,private images?:R2Bucket){if(!owner)throw new AppError(401,'sign_in_required','Sign in to access your tasks')}
get activity(){return new ActivityService(this.db,this.owner,this.images,id=>this.get(id))}
async boardChanges(cursor:string|null=null,limit=20){
 const identity=await hash(this.owner);
 let task=0,comment=0;
 if(cursor){try{const c=z.object({v:z.literal(1),owner:z.string().length(64),task:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),comment:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)}).strict().parse(JSON.parse(atob(cursor.replaceAll('-','+').replaceAll('_','/'))));if(c.owner!==identity)throw 0;task=c.task;comment=c.comment}catch{throw new AppError(400,'invalid_cursor','Invalid board change cursor')}}
 const result=await this.db.batch([
  this.db.prepare('SELECT COALESCE(MAX(rowid),0) AS high FROM task_events WHERE owner=?').bind(this.owner),
  this.db.prepare('SELECT COALESCE(MAX(sequence),0) AS high FROM comment_events WHERE owner=?').bind(this.owner),
  this.db.prepare('SELECT rowid AS position,task_id,action,created_at FROM task_events WHERE owner=? AND rowid>? ORDER BY rowid LIMIT ?').bind(this.owner,task,limit+1),
  this.db.prepare('SELECT sequence AS position,task_id,comment_id,action,created_at FROM comment_events WHERE owner=? AND sequence>? ORDER BY sequence LIMIT ?').bind(this.owner,comment,limit+1),
 ]);
 const taskHigh=Number((result[0].results[0] as any).high),commentHigh=Number((result[1].results[0] as any).high);
 if(cursor&&(task>taskHigh||comment>commentHigh))throw new AppError(409,'cursor_reset','The board change cursor is no longer valid; re-baseline');
 const tasks=cursor?result[2].results.slice(0,limit) as any[]:[],comments=cursor?result[3].results.slice(0,limit) as any[]:[];
 const moreTasks=!!cursor&&result[2].results.length>limit,moreComments=!!cursor&&result[3].results.length>limit;
 const nextTask=moreTasks?Number(tasks[tasks.length-1].position):taskHigh,nextComment=moreComments?Number(comments[comments.length-1].position):commentHigh;
 const nextCursor=btoa(JSON.stringify({v:1,owner:identity,task:nextTask,comment:nextComment})).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
 return {changes:[...tasks.map(r=>({sequence:Number(r.position),kind:'task',taskId:r.task_id,objectId:r.task_id,action:r.action,createdAt:r.created_at})),...comments.map(r=>({sequence:Number(r.position),kind:'comment',taskId:r.task_id,objectId:r.comment_id,action:r.action,createdAt:r.created_at}))],nextCursor,hasMore:moreTasks||moreComments,baseline:cursor===null};
}
async boardDueOccurrences(from:string,until:string,limit=20,cursor:string|null=null,includeOverdue=false){
 const valid=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
 if(!valid.test(from)||!valid.test(until))throw new AppError(400,'invalid_window','Use UTC ISO timestamps ending in Z');
 const start=Date.parse(from),end=Date.parse(until);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>86_400_000)
  throw new AppError(400,'invalid_window','Use a positive window of at most 24 hours');
 if(!Number.isInteger(limit)||limit<1||limit>50)throw new AppError(400,'invalid_limit','Limit must be between 1 and 50');
 const canonicalFrom=new Date(start).toISOString(),canonicalUntil=new Date(end).toISOString();
 if((from.length===20?canonicalFrom.replace('.000Z','Z'):canonicalFrom)!==from
  ||(until.length===20?canonicalUntil.replace('.000Z','Z'):canonicalUntil)!==until)
  throw new AppError(400,'invalid_window','Use valid UTC ISO timestamps');
 const tasks=(await this.list()).filter(dueEligible).sort((a,b)=>a.id.localeCompare(b.id));
 const owner=await hash(this.owner),snapshot=await hash(stable(tasks.map(t=>[t.id,t.revision])));
 let after:{scheduledAt:string,taskId:string}|null=null;
 if(cursor){
  try{
   const c=z.object({v:z.literal(1),owner:z.string().length(64),from:z.string(),until:z.string(),snapshot:z.string().length(64),includeOverdue:z.boolean(),after:z.object({scheduledAt:z.string(),taskId:z.string().uuid()}).strict()}).strict().parse(JSON.parse(atob(cursor.replaceAll('-','+').replaceAll('_','/'))));
   if(c.owner!==owner||c.from!==canonicalFrom||c.until!==canonicalUntil||c.snapshot!==snapshot||c.includeOverdue!==includeOverdue)throw 0;
   after=c.after;
  }catch{throw new AppError(409,'invalid_cursor','Board due cursor changed; restart this window scan')}
 }
 const occurrences:{taskId:string,scheduledAt:string,occurrenceId:string,revision:number,overdue?:true}[]=[];
 let nextDueAt:string|null=null;
 for(const task of tasks){
  let due=nextDueInstant(task,start);
  let inWindow=false;
  for(let i=0;due!==null&&due<end&&i<3;i++){
   inWindow=true;
   const scheduledAt=new Date(due).toISOString();
   occurrences.push({taskId:task.id,scheduledAt,occurrenceId:`${task.id}@${scheduledAt}`,revision:task.revision});
   const following=nextDueInstant(task,due+1);
   if(following!==null&&following<=due)throw new AppError(503,'due_unavailable','Board due calculation did not advance');
   due=following;
  }
  if(due!==null&&due<end)throw new AppError(503,'due_unavailable','Board due window exceeds occurrence limit');
  if(includeOverdue&&!inWindow){
   const previous=previousDueInstant(task,start);
   if(previous!==null){
    const scheduledAt=new Date(previous).toISOString();
    occurrences.push({taskId:task.id,scheduledAt,occurrenceId:`${task.id}@${scheduledAt}`,revision:task.revision,overdue:true});
   }
  }
  // The loop leaves `due` at the first occurrence on or after the window.
  if(due!==null){const iso=new Date(due).toISOString();if(nextDueAt===null||iso<nextDueAt)nextDueAt=iso;}
 }
 const compare=(a:{scheduledAt:string,taskId:string},b:{scheduledAt:string,taskId:string})=>a.scheduledAt.localeCompare(b.scheduledAt)||a.taskId.localeCompare(b.taskId);
 occurrences.sort(compare);
 const remaining=after?occurrences.filter(o=>compare(o,after!)>0):occurrences;
 const page=remaining.slice(0,limit),hasMore=remaining.length>limit;
 const nextCursor=hasMore?btoa(JSON.stringify({v:1,owner,from:canonicalFrom,until:canonicalUntil,snapshot,includeOverdue,after:{scheduledAt:page.at(-1)!.scheduledAt,taskId:page.at(-1)!.taskId}})).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,''):null;
 return {occurrences:page,nextCursor,hasMore,nextDueAt};
}
async boardDateTasks(asOf:string,timezone:string,lookaheadDays=7,limit=20,cursor:string|null=null){
 const valid=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
 const instant=Date.parse(asOf);
 if(!valid.test(asOf)||!Number.isFinite(instant))throw new AppError(400,'invalid_as_of','Use a valid UTC ISO timestamp ending in Z');
 const canonical=new Date(instant).toISOString();
 if((asOf.length===20?canonical.replace('.000Z','Z'):canonical)!==asOf)
  throw new AppError(400,'invalid_as_of','Use a valid UTC ISO timestamp ending in Z');
 try{new Intl.DateTimeFormat('en',{timeZone:timezone})}catch{throw new AppError(400,'invalid_timezone','Use a valid IANA timezone')}
 if(!Number.isInteger(lookaheadDays)||lookaheadDays<1||lookaheadDays>30)
  throw new AppError(400,'invalid_horizon','Lookahead must be between 1 and 30 days');
 if(!Number.isInteger(limit)||limit<1||limit>50)throw new AppError(400,'invalid_limit','Limit must be between 1 and 50');
 const tasks=(await this.list()).filter(dateEligible).sort((a,b)=>a.id.localeCompare(b.id));
 const owner=await hash(this.owner),snapshot=await hash(stable(tasks.map(t=>[t.id,t.revision])));
 let after:{dueDate:string,taskId:string}|null=null;
 if(cursor){
  try{
   const c=z.object({v:z.literal(1),owner:z.string().length(64),asOf:z.string(),timezone:z.string(),lookaheadDays:z.number().int(),snapshot:z.string().length(64),after:z.object({dueDate:z.string(),taskId:z.string().uuid()}).strict()}).strict().parse(JSON.parse(atob(cursor.replaceAll('-','+').replaceAll('_','/'))));
   if(c.owner!==owner||c.asOf!==canonical||c.timezone!==timezone||c.lookaheadDays!==lookaheadDays||c.snapshot!==snapshot)throw 0;
   after=c.after;
  }catch{throw new AppError(409,'invalid_cursor','Board date cursor changed; restart this scan')}
 }
 const refs:{taskId:string,dueDate:string,timezone:string,phase:'overdue'|'due'|'upcoming',occurrenceId:string,revision:number,status:string,attention:string}[]=[];
 for(const task of tasks){
  const zone=task.timezone||timezone;
  const today=localDate(instant,zone),tomorrow=addCalendarDays(today,1),horizon=addCalendarDays(today,lookaheadDays);
  const current=previousDueDate(task,tomorrow);
  if(current)refs.push({taskId:task.id,dueDate:current,timezone:zone,phase:current===today?'due':'overdue',occurrenceId:`${task.id}@${current}`,revision:task.revision,status:task.status,attention:task.attention});
  const upcoming=nextDueDate(task,tomorrow);
  if(upcoming&&upcoming<=horizon)refs.push({taskId:task.id,dueDate:upcoming,timezone:zone,phase:'upcoming',occurrenceId:`${task.id}@${upcoming}`,revision:task.revision,status:task.status,attention:task.attention});
 }
 const compare=(a:{dueDate:string,taskId:string},b:{dueDate:string,taskId:string})=>a.dueDate.localeCompare(b.dueDate)||a.taskId.localeCompare(b.taskId);
 refs.sort(compare);
 const remaining=after?refs.filter(ref=>compare(ref,after!)>0):refs;
 const page=remaining.slice(0,limit),hasMore=remaining.length>limit;
 const nextCursor=hasMore?btoa(JSON.stringify({v:1,owner,asOf:canonical,timezone,lookaheadDays,snapshot,after:{dueDate:page.at(-1)!.dueDate,taskId:page.at(-1)!.taskId}})).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,''):null;
 return {tasks:page,nextCursor,hasMore};
}
async boardAttachmentSnapshot(cursor:string|null=null,limit=30){
 const identity=await hash(this.owner);
 let after=0,high=0;
 if(cursor){try{const c=z.object({v:z.literal(1),owner:z.string().length(64),after:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),high:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)}).strict().parse(JSON.parse(atob(cursor.replaceAll('-','+').replaceAll('_','/'))));if(c.owner!==identity||c.after>c.high)throw 0;after=c.after;high=c.high}catch{throw new AppError(400,'invalid_cursor','Invalid attachment snapshot cursor')}}
 const result=await this.db.batch([
  this.db.prepare('SELECT COALESCE(MAX(rowid),0) AS high FROM attachments WHERE owner=?').bind(this.owner),
  this.db.prepare('SELECT rowid AS position,id,task_id FROM attachments WHERE owner=? AND ready=1 AND rowid>? AND rowid<=? ORDER BY rowid LIMIT ?').bind(this.owner,after,cursor?high:Number.MAX_SAFE_INTEGER,limit+1),
 ]);
 const actualHigh=Number((result[0].results[0] as any).high);if(!cursor)high=actualHigh;else if(high>actualHigh)throw new AppError(409,'cursor_reset','Attachment snapshot changed; start a new scan');
 const rows=result[1].results.slice(0,limit) as any[],more=result[1].results.length>limit;
 const nextCursor=more?btoa(JSON.stringify({v:1,owner:identity,after:Number(rows[rows.length-1].position),high})).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,''):null;
 return {attachments:rows.map(r=>({id:r.id,taskId:r.task_id})),nextCursor};
}
async list(archived=false){const r=await this.db.prepare('SELECT payload FROM tasks WHERE owner=? AND archived=? ORDER BY updated_at DESC').bind(this.owner,archived?1:0).all();return r.results.map(parse)}
async search(query:string, archived=false, limit=5, cursor:string|null=null) {
  const terms=query.trim().split(/\s+/u).filter(Boolean);
  const signature=await hash(JSON.stringify([this.owner,terms,archived]));
  let after='';
  if(cursor) {
    try {
      const c=JSON.parse(atob(cursor.replaceAll('-','+').replaceAll('_','/')));
      if(c.v!==1||c.signature!==signature||!idSchema.safeParse(c.after).success)throw 0;
      after=c.after;
    } catch { throw new AppError(400,'invalid_cursor','Invalid search cursor'); }
  }
  // Scan only searchable projections in small, owner-scoped batches. SQLite's
  // production pattern limit is too small for expanded case-insensitive GLOBs.
  // Matching applies the same Unicode case folding to terms and fields.
  const fold=(value:string)=>value.toUpperCase().toLowerCase().replaceAll('ς','σ');
  const foldedTerms=terms.map(fold);
  const fields=foldedTerms.length
    ? ",COALESCE(json_extract(payload,'$.nextAction'),'') AS nextAction,COALESCE(json_extract(payload,'$.blocker'),'') AS blocker,COALESCE(json_extract(payload,'$.evidenceNote'),'') AS evidenceNote"
    : ",'' AS nextAction,'' AS blocker,'' AS evidenceNote";
  const sql=`SELECT id,status,revision,COALESCE(json_extract(payload,'$.title'),'') AS title${fields} FROM tasks WHERE owner=? AND archived=? AND id>? ORDER BY id LIMIT ?`;
  type SearchRow={id:string,status:string,revision:number,title:string,nextAction:string,blocker:string,evidenceNote:string};
  const matches:SearchRow[]=[];
  const batchSize=25;
  let position=after;
  for(;;){
    const rows=(await this.db.prepare(sql).bind(this.owner,archived?1:0,position,batchSize).all<SearchRow>()).results;
    for(const row of rows){
      const searchable=[row.title,row.nextAction,row.blocker,row.evidenceNote].map(fold);
      if(foldedTerms.every(term=>searchable.some(value=>value.includes(term))))matches.push(row);
      if(matches.length>limit)break;
    }
    if(matches.length>limit||rows.length<batchSize)break;
    position=rows[rows.length-1].id;
  }
  const tasks=matches.slice(0,limit).map(({id,title,status,revision})=>({id,title:Array.from(title).slice(0,80).join(''),status,revision}));
  const nextCursor=matches.length>limit
    ? btoa(JSON.stringify({v:1,signature,after:tasks.at(-1)!.id})).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
    : null;
  return {tasks,nextCursor};
}
async compact(id:string) {
  idSchema.parse(id);
  const fields=['title','category','nextAction','blocker','evidenceNote'] as const;
  const select=fields.flatMap(f=>{
    const n=f==='title'?80:f==='category'?60:120;
    return [`substr(COALESCE(json_extract(payload,'$.${f}'),''),1,${n}) AS ${f}`,
      `length(COALESCE(json_extract(payload,'$.${f}'),''))>${n} AS ${f}Truncated`];
  });
  const row=await this.db.prepare(`SELECT id,revision,status,archived,json_extract(payload,'$.attention') AS attention,json_extract(payload,'$.dueDate') AS dueDate,json_extract(payload,'$.dueTime') AS dueTime,json_extract(payload,'$.timezone') AS timezone,COALESCE(json_array_length(payload,'$.checklist'),0) AS checklistCount,${select.join(',')} FROM tasks WHERE owner=? AND id=?`).bind(this.owner,id).first<any>();
  if(!row)throw new AppError(404,'not_found','Task not found');
  const task:any={id:row.id,revision:row.revision,status:row.status,archived:!!row.archived,
    attention:row.attention,dueDate:row.dueDate,dueTime:row.dueTime,timezone:row.timezone,checklistCount:row.checklistCount};
  const truncated:any={};
  for(const f of fields){task[f]=row[f];truncated[f]=!!row[f+'Truncated'];}
  return {task,truncated,omitted:['history','comments','attachments','checklist items','other task fields']};
}

async get(id:string){idSchema.parse(id);const r=await this.db.prepare('SELECT payload FROM tasks WHERE owner=? AND id=?').bind(this.owner,id).first();if(!r)throw new AppError(404,'not_found','Task not found');return parse(r)}
async history(id:string){await this.get(id);const r=await this.db.prepare('SELECT action,before_json,after_json,created_at FROM task_events WHERE owner=? AND task_id=? ORDER BY created_at DESC LIMIT 100').bind(this.owner,id).all<any>();return r.results.map(x=>({action:x.action,before:x.before_json?JSON.parse(x.before_json):null,after:JSON.parse(x.after_json),createdAt:x.created_at}))}
async replay(key:string,fingerprint:string){const r=await this.db.prepare('SELECT fingerprint,after_json FROM task_events WHERE owner=? AND request_key=?').bind(this.owner,key).first<any>();if(!r)return null;if(r.fingerprint!==fingerprint)throw new AppError(409,'idempotency_conflict','This request key was already used for different input');return taskSchema.parse(JSON.parse(r.after_json))}
async mutate(action:'create'|'update'|'complete'|'archive'|'restore'|'checklist',args:any){
const key=keySchema.parse(args.requestKey);
// Empty/default lists keep pre-checklist create, seed and import retry fingerprints.
let fingerprintArgs=args;if(action==='create'&&Array.isArray(args.task?.checklist)&&args.task.checklist.length===0){const {checklist,...task}=args.task;fingerprintArgs={...args,task}}
const fp=await hash(stable({action,...fingerprintArgs}));const prior=await this.replay(key,fp);if(prior)return prior;
const now=new Date().toISOString();let before:Task|null=null;let next:Task;
if(action==='create'){const input=validateTask(args.task);next={...input,id:crypto.randomUUID(),revision:1,createdAt:now,updatedAt:now,archived:false};}
else{before=await this.get(idSchema.parse(args.id));if(before.revision!==revisionSchema.parse(args.expectedRevision))throw new AppError(409,'revision_conflict','This task changed. Reload it before saving; your draft has not been applied');
next={...before,revision:before.revision+1,updatedAt:now};
if(action==='update'){const input=validateTask({...inputOf(before),...taskInput.partial().parse(args.patch)});if(input.status==='Completed'&&before.status!=='Completed')throw new AppError(400,'use_complete','Use Complete so recurrence and history are preserved');next={...next,...input};}
if(action==='checklist')next.checklist=editChecklist(before,args);
if(action==='complete'){if(before.archived)throw new AppError(400,'archived_task','Restore this task before completing it');if(before.status==='Completed')throw new AppError(409,'already_completed','This task is already completed');if(before.recurrence&&before.dueDate){next.dueDate=nextOccurrence(before.dueDate,before.recurrence);next.status='ToDo';next.attention='none';next.blocker='';}else next.status='Completed';}
if(action==='archive')next.archived=true;if(action==='restore')next.archived=false;
}
const body=JSON.stringify(next);const statements=[];
if(action==='create')statements.push(this.db.prepare('INSERT INTO tasks(owner,id,payload,status,archived,revision,updated_at,last_mutation) SELECT ?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM task_events WHERE owner=? AND request_key=?) AND (SELECT COUNT(*) FROM tasks WHERE owner=?)<?').bind(this.owner,next.id,body,next.status,0,1,now,key,this.owner,key,this.owner,TASK_CAPACITY));
else statements.push(this.db.prepare('UPDATE tasks SET payload=?,status=?,archived=?,revision=?,updated_at=?,last_mutation=? WHERE owner=? AND id=? AND revision=? AND NOT EXISTS(SELECT 1 FROM task_events WHERE owner=? AND request_key=?)').bind(body,next.status,next.archived?1:0,next.revision,now,key,this.owner,next.id,before!.revision,this.owner,key));
statements.push(this.db.prepare('INSERT INTO task_events(owner,request_key,fingerprint,task_id,action,before_json,after_json,created_at) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM tasks WHERE owner=? AND id=? AND last_mutation=?) ON CONFLICT(owner,request_key) DO NOTHING').bind(this.owner,key,fp,next.id,action,before?JSON.stringify(before):null,body,now,this.owner,next.id,key));
await this.db.batch(statements);const result=await this.replay(key,fp);if(!result){if(action==='create'){const count=await this.db.prepare('SELECT COUNT(*) as n FROM tasks WHERE owner=?').bind(this.owner).first<{n:number}>();if((count?.n??0)>=TASK_CAPACITY)throw new AppError(409,'task_capacity',`This board has reached its ${TASK_CAPACITY}-task capacity, including completed tasks and Trash. The task was not created; keep your draft.`);throw new AppError(503,'create_unavailable','Task creation could not be confirmed. Keep your draft and retry with the same request key')}throw new AppError(409,'revision_conflict','This task changed. Reload it before saving; your draft has not been applied')}return result;
}
async seed(){const existing=await this.db.prepare('SELECT COUNT(*) as n FROM tasks WHERE owner=?').bind(this.owner).first<{n:number}>();if((existing?.n??0)>0)return {tasks:await this.list()};let output=[];for(let i=0;i<samples.length;i++)output.push(await this.mutate('create',{requestKey:`sample-v1-${i}`,task:samples[i]}));return {tasks:output}}
async exportLegacy(){const rows=await this.db.prepare('SELECT payload FROM tasks WHERE owner=? ORDER BY updated_at').bind(this.owner).all();if(rows.results.length>100)throw new AppError(400,'pilot_limit','This board supports export/import of up to 100 tasks');const events=await this.db.prepare('SELECT task_id,action,before_json,after_json,created_at FROM task_events WHERE owner=? ORDER BY created_at DESC LIMIT 2001').bind(this.owner).all<any>();if(events.results.length>2000)throw new AppError(400,'pilot_limit','History exceeds the portable export limit');return {format:'task-board-pilot',version:1,exportedAt:new Date().toISOString(),tasks:rows.results.map(parse),history:events.results.map(e=>({taskId:e.task_id,action:e.action,before:e.before_json?JSON.parse(e.before_json):null,after:JSON.parse(e.after_json),createdAt:e.created_at}))};}
async export(){const r=await this.db.batch([
this.db.prepare('SELECT payload FROM tasks WHERE owner=? ORDER BY id').bind(this.owner),
this.db.prepare('SELECT task_id,action,before_json,after_json,created_at FROM task_events WHERE owner=? ORDER BY rowid LIMIT 2001').bind(this.owner),
this.db.prepare('SELECT payload FROM comments WHERE owner=? ORDER BY rowid').bind(this.owner),
this.db.prepare('SELECT comment_id,task_id,action,before_json,after_json,created_at FROM comment_events WHERE owner=? ORDER BY sequence LIMIT 2001').bind(this.owner),
this.db.prepare('SELECT payload FROM attachments WHERE owner=? AND ready=1 ORDER BY id').bind(this.owner)]);
if(r[0].results.length>100||r[2].results.length>500||r[4].results.length>100)throw new AppError(400,'portable_limit','This board exceeds portable export limits. Download a complete backup instead');
if(r[1].results.length>2000||r[3].results.length>2000)throw new AppError(400,'portable_limit','History exceeds the portable export limit. Download a complete backup');
const result:any={format:'task-board-pilot',version:2,exportedAt:new Date().toISOString(),tasks:r[0].results.map(parse),history:r[1].results.map((e:any)=>({taskId:e.task_id,action:e.action,before:e.before_json?JSON.parse(e.before_json):null,after:JSON.parse(e.after_json),createdAt:e.created_at})),comments:r[2].results.map((e:any)=>commentSchema.parse(JSON.parse(e.payload))),commentHistory:r[3].results.map((e:any)=>({commentId:e.comment_id,taskId:e.task_id,action:e.action,before:e.before_json?JSON.parse(e.before_json):null,after:JSON.parse(e.after_json),createdAt:e.created_at})),attachments:[]};
const check=()=>{if(new TextEncoder().encode(JSON.stringify(result)).byteLength>750000)throw new AppError(400,'portable_limit','This board exceeds the 750 KB portable export limit. Download a complete backup to include every image and history event')};check();
for(const row of r[4].results){const a=attachmentSchema.parse(JSON.parse((row as any).payload));if(a.size>550000)throw new AppError(400,'portable_limit','An image exceeds the portable export size. Download a complete backup');const {object}=await this.activity.image(a.id);result.attachments.push({...a,dataBase64:base64(new Uint8Array(await object.arrayBuffer()))});check()}return result}
async preview(data:unknown){let parsed;try{parsed=exportSchema.parse(data);for(const t of parsed.tasks)validateTask(inputOf(t));}catch{throw new AppError(400,'invalid_import','Not a valid task-board export (versions 1 or 2, maximum 100 tasks). No changes were made')}
if(new TextEncoder().encode(JSON.stringify(parsed)).byteLength>750000)throw new AppError(400,'portable_limit','Portable imports must be under 750 KB. Use the documented complete-backup recovery process for larger data');
const ids=new Set(parsed.tasks.map(t=>t.id));if(ids.size!==parsed.tasks.length)throw new AppError(400,'invalid_import','Duplicate task IDs in import');for(const event of parsed.history)if(!ids.has(event.taskId)||event.after.id!==event.taskId||event.before&&event.before.id!==event.taskId)throw new AppError(400,'invalid_import','Invalid task history relationship');if(parsed.version===2){const imageIds=new Set(parsed.attachments.map(a=>a.id));const commentIds=new Set(parsed.comments.map(c=>c.id));if(imageIds.size!==parsed.attachments.length||commentIds.size!==parsed.comments.length)throw new AppError(400,'invalid_import','Duplicate comment or image IDs');for(const a of parsed.attachments){if(!ids.has(a.taskId))throw new AppError(400,'invalid_import','Image references a missing task');let bytes;try{bytes=unbase64(a.dataBase64)}catch{throw new AppError(400,'invalid_import','Invalid image encoding')};if(bytes.length!==a.size)throw new AppError(400,'invalid_import','Invalid image size');const {hash:byteHash}=await import('./safety');if(await byteHash(bytes)!==a.sha256)throw new AppError(400,'invalid_import','Image checksum mismatch');const normalized=await prepareAttachment(bytes,a.contentType);if(normalized.width!==a.width||normalized.height!==a.height)throw new AppError(400,'invalid_import','Image dimensions mismatch')}for(const e of parsed.commentHistory)if(!commentIds.has(e.commentId)||e.after.id!==e.commentId||e.after.taskId!==e.taskId||e.before&&(e.before.id!==e.commentId||e.before.taskId!==e.taskId))throw new AppError(400,'invalid_import','Invalid comment history relationship');for(const c of parsed.comments){commentInput.parse({body:c.body,attachmentIds:c.attachmentIds});if(new Set(c.attachmentIds).size!==c.attachmentIds.length||!ids.has(c.taskId)||c.attachmentIds.some(id=>!parsed.attachments.some(a=>a.id===id&&a.taskId===c.taskId)))throw new AppError(400,'invalid_import','Comment references missing or duplicated data')}}
const digest=await hash(stable(parsed));return {parsed,digest,summary:{taskCount:parsed.tasks.length,sampleCount:parsed.tasks.filter(t=>t.sample).length,archivedCount:parsed.tasks.filter(t=>t.archived).length,historyCount:parsed.history.length,commentCount:parsed.version===2?parsed.comments.length:0,imageCount:parsed.version===2?parsed.attachments.length:0,mode:'Copies with new IDs. Existing tasks stay unchanged. Imported history is retained in the source snapshot.'}};}
async import(data:unknown,expectedDigest:string,requestKey:string){keySchema.parse(requestKey);const p=await this.preview(data);if(p.digest!==expectedDigest)throw new AppError(409,'preview_changed','The import changed. Preview it again');const existingSource=await this.db.prepare('SELECT payload FROM snapshots WHERE owner=? AND id=?').bind(this.owner,`source:${requestKey}`).first<{payload:string}>();if(existingSource&&await hash(stable(JSON.parse(existingSource.payload)))!==p.digest)throw new AppError(409,'idempotency_conflict','This import request key was already used for a different file');const before=existingSource?null:await this.export();if(before&&before.tasks.length+p.parsed.tasks.length>100)throw new AppError(400,'pilot_limit','Import would exceed the limit of 100 tasks, including Trash');if(!existingSource)await this.db.batch([
this.db.prepare('INSERT INTO snapshots(owner,id,payload,created_at) VALUES(?,?,?,?) ON CONFLICT(owner,id) DO NOTHING').bind(this.owner,`before:${requestKey}`,JSON.stringify(before),new Date().toISOString()),
this.db.prepare('INSERT INTO snapshots(owner,id,payload,created_at) VALUES(?,?,?,?) ON CONFLICT(owner,id) DO NOTHING').bind(this.owner,`source:${requestKey}`,JSON.stringify(p.parsed),new Date().toISOString())]);
let created:string[]=[];const taskMap=new Map<string,string>();for(let i=0;i<p.parsed.tasks.length;i++){const t=p.parsed.tasks[i];const out=await this.mutate('create',{requestKey:`${requestKey}:${i}`,task:inputOf(t)});created.push(out.id);taskMap.set(t.id,out.id)}
if(p.parsed.version===2){const imageMap=new Map<string,string>();for(let i=0;i<p.parsed.attachments.length;i++){const a=p.parsed.attachments[i];const out=await this.activity.upload(taskMap.get(a.taskId)!,`${requestKey}:image:${i}`,unbase64(a.dataBase64),a.filename,a.contentType);imageMap.set(a.id,out.id)}for(let i=0;i<p.parsed.comments.length;i++){const c=p.parsed.comments[i];const out=await this.activity.mutate('add',{taskId:taskMap.get(c.taskId),body:c.body,attachmentIds:c.attachmentIds.map(id=>imageMap.get(id)),requestKey:`${requestKey}:comment:${i}`});if(c.archived)await this.activity.mutate('archive',{id:out.id,expectedRevision:out.revision,requestKey:`${requestKey}:comment:${i}:archive`})}}
for(let i=0;i<p.parsed.tasks.length;i++)if(p.parsed.tasks[i].archived){const t=await this.get(created[i]);if(!t.archived)await this.mutate('archive',{requestKey:`${requestKey}:${i}:archive`,id:t.id,expectedRevision:t.revision})}return {createdIds:created,snapshotId:`before:${requestKey}`,mode:'imported_as_copies'};}

async migrationPage(cursor:string|null=null,pageSize=20){z.number().int().min(1).max(100).parse(pageSize);return migrationPage(this.db,this.owner,this.images,cursor,pageSize)}
async backupPage(cursor:string|null=null,pageSize=20){z.number().int().min(1).max(100).parse(pageSize);if(cursor){try{if(JSON.parse(atob(cursor.replaceAll('-','+').replaceAll('_','/'))).v===1)return this.backupPageLegacy(cursor,pageSize)}catch{}}return backupPage(this.db,this.owner,this.images,cursor,pageSize)}
async backupPageLegacy(cursor:string|null=null,pageSize=20){
pageSize=z.number().int().min(1).max(100).parse(pageSize);
const ownerTag=await hash(this.owner);
const encode=(v:any)=>btoa(JSON.stringify(v)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
let c:any;
if(!cursor){
const result=await this.db.batch([
this.db.prepare('SELECT payload FROM tasks WHERE owner=? ORDER BY id').bind(this.owner),
this.db.prepare('SELECT COALESCE(MAX(rowid),0) AS high,COUNT(*) AS count FROM task_events WHERE owner=?').bind(this.owner),
this.db.prepare('SELECT COALESCE(MAX(rowid),0) AS high,COUNT(*) AS count FROM snapshots WHERE owner=?').bind(this.owner)
]);
const eventMeta=result[1].results[0] as any,snapshotMeta=result[2].results[0] as any;
c={v:1,ownerTag,backupId:crypto.randomUUID(),capturedAt:new Date().toISOString(),historyHigh:Number(eventMeta.high),snapshotHigh:Number(snapshotMeta.high),phase:'history',after:0};
return {format:'task-board-backup-page',version:1,backupId:c.backupId,capturedAt:c.capturedAt,pageKind:'manifest',tasks:result[0].results.map(parse),history:[],snapshots:[],counts:{tasks:result[0].results.length,history:Number(eventMeta.count),snapshots:Number(snapshotMeta.count)},nextCursor:encode(c),complete:false};
}
try{const decoded=JSON.parse(atob(z.string().max(2000).parse(cursor).replaceAll('-','+').replaceAll('_','/')));c=z.object({v:z.literal(1),ownerTag:z.string(),backupId:z.string().uuid(),capturedAt:z.string().datetime(),historyHigh:z.number().int().nonnegative(),snapshotHigh:z.number().int().nonnegative(),phase:z.enum(['history','snapshots']),after:z.number().int().nonnegative()}).strict().parse(decoded);if(c.ownerTag!==ownerTag)throw new Error('owner');}catch{throw new AppError(400,'invalid_cursor','Invalid backup cursor for this signed-in user')}
const phase=c.phase;
const rows=await this.db.prepare(phase==='history'?'SELECT rowid AS position,request_key,fingerprint,task_id,action,before_json,after_json,created_at FROM task_events WHERE owner=? AND rowid>? AND rowid<=? ORDER BY rowid LIMIT ?':'SELECT rowid AS position,id,payload,created_at FROM snapshots WHERE owner=? AND rowid>? AND rowid<=? ORDER BY rowid LIMIT ?').bind(this.owner,c.after,phase==='history'?c.historyHigh:c.snapshotHigh,pageSize+1).all<any>();
const items=rows.results.slice(0,pageSize);let nextCursor:string|null=null;
if(rows.results.length>pageSize)nextCursor=encode({...c,after:Number(items[items.length-1].position)});
else if(phase==='history')nextCursor=encode({...c,phase:'snapshots',after:0});
return {format:'task-board-backup-page',version:1,backupId:c.backupId,capturedAt:c.capturedAt,pageKind:phase,tasks:[],history:phase==='history'?items.map(e=>({requestKey:e.request_key,fingerprint:e.fingerprint,taskId:e.task_id,action:e.action,before:e.before_json?JSON.parse(e.before_json):null,after:JSON.parse(e.after_json),createdAt:e.created_at})):[],snapshots:phase==='snapshots'?items.map(e=>({id:e.id,createdAt:e.created_at,data:JSON.parse(e.payload)})):[],nextCursor,complete:nextCursor===null};
}
async snapshots(){const r=await this.db.prepare('SELECT id,created_at FROM snapshots WHERE owner=? ORDER BY created_at DESC LIMIT 30').bind(this.owner).all();return r.results}
async snapshot(id:string){const r=await this.db.prepare('SELECT payload FROM snapshots WHERE owner=? AND id=?').bind(this.owner,z.string().max(150).parse(id)).first<any>();if(!r)throw new AppError(404,'not_found','Snapshot not found');return JSON.parse(r.payload)}
}
