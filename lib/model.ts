import {FILE_LIMIT} from './upload-limits';
import { z } from 'zod';
import { safeHttpUrl } from './safety';
export const statuses=['ToDo','InProgress','OnHold','Canceled','Completed','Reference'] as const;
export const labels:Record<string,string>={ToDo:'To do',InProgress:'In progress',OnHold:'On hold',Canceled:'Canceled',Completed:'Completed',Reference:'Reference'};
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const d=new Date(s+'T12:00:00Z');return !isNaN(+d)&&d.toISOString().slice(0,10)===s},'Use a valid calendar date');
const timezone=z.string().max(80).refine(v=>{try{new Intl.DateTimeFormat('en',{timeZone:v});return true}catch{return false}},'Use a valid IANA timezone');
export const recurrenceSchema=z.discriminatedUnion('frequency',[
 z.object({frequency:z.literal('daily'),interval:z.number().int().min(1).max(365)}).strict(),
 z.object({frequency:z.literal('weekly'),interval:z.number().int().min(1).max(52)}).strict(),
 z.object({frequency:z.literal('monthly'),interval:z.number().int().min(1).max(12),anchorDay:z.number().int().min(1).max(31)}).strict(),
]);
export const resourceSchema=z.object({kind:z.enum(['link','product','location']),label:z.string().trim().min(1).max(160),url:z.string().max(2000).refine(s=>!s||!!safeHttpUrl(s),'Use an HTTP(S) URL without credentials').default(''),address:z.string().trim().max(500).default('')}).strict().refine(r=>r.kind==='location'?!!(r.address||r.url):!!r.url,'Add a URL, or an address for a location');
export const checklistItemSchema=z.object({id:z.string().uuid(),text:z.string().trim().min(1).max(500),checked:z.boolean()}).strict();
export const checklistSchema=z.array(checklistItemSchema).max(100).superRefine((items,ctx)=>{const ids=new Set<string>();items.forEach((item,index)=>{const id=item.id.toLowerCase();if(ids.has(id))ctx.addIssue({code:z.ZodIssueCode.custom,path:[index,'id'],message:'Checklist item IDs must be unique'});ids.add(id)})});
export type ChecklistItem=z.infer<typeof checklistItemSchema>;
export const taskInput=z.object({title:z.string().trim().min(1).max(200),category:z.string().trim().max(80).default('General'),status:z.enum(statuses).default('ToDo'),nextAction:z.string().max(2000).default(''),attention:z.enum(['none','blocked','waiting','review']).default('none'),blocker:z.string().max(2000).default(''),dueDate:date.nullable().default(null),dueTime:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/,'Use local time HH:MM').nullable().default(null),timezone:timezone.nullable().default(null),recurrence:recurrenceSchema.nullable().default(null),sourceUrl:z.string().max(2000).refine(s=>!s||!!safeHttpUrl(s),'Use an HTTP(S) source URL without credentials').default(''),sourceChatId:z.string().max(200).default(''),sourceVerifiedAt:z.string().datetime().nullable().default(null),evidenceNote:z.string().max(6000).default(''),resources:z.array(resourceSchema).max(12).default([]),checklist:checklistSchema.default([]),sample:z.boolean().default(false)}).strict();
// Keep absent fields absent on legacy reads, exports, backups and recovery.
export const taskSchema=taskInput.extend({checklist:checklistSchema.optional(),id:z.string().uuid(),revision:z.number().int().positive(),createdAt:z.string().datetime(),updatedAt:z.string().datetime(),archived:z.boolean()}).strict();
export type Task=z.infer<typeof taskSchema>;export type TaskInput=z.infer<typeof taskInput>;
// List responses deliberately exclude all narrative/detail fields.
export type TaskSummary=Pick<Task,'id'|'title'|'category'|'status'|'attention'|'dueDate'|'dueTime'|'timezone'|'recurrence'|'sourceVerifiedAt'|'sample'|'revision'|'updatedAt'|'archived'>;
export function summarizeTask(t:Task):TaskSummary {const {id,title,category,status,attention,dueDate,dueTime,timezone,recurrence,sourceVerifiedAt,sample,revision,updatedAt,archived}=t;return {id,title,category,status,attention,dueDate,dueTime,timezone,recurrence,sourceVerifiedAt,sample,revision,updatedAt,archived};}
export function validateTask(v:unknown):TaskInput { const t=taskInput.parse(v);if(t.dueTime&&(!t.dueDate||!t.timezone))throw new Error('A local due time needs a due date and timezone');if(t.recurrence&&(!t.dueDate||!t.timezone))throw new Error('Repeating tasks need a due date and timezone');return t; }
export function nextOccurrence(dueDate:string,rule:z.infer<typeof recurrenceSchema>):string {
 const [y,m,day]=dueDate.split('-').map(Number);
 if(rule.frequency==='daily'||rule.frequency==='weekly'){
  const d=new Date(Date.UTC(y,m-1,day+(rule.frequency==='daily'?rule.interval:7*rule.interval)));
  return d.toISOString().slice(0,10);
 }
 const d=new Date(Date.UTC(y,m-1+rule.interval,1));
 const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
 return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}-${String(Math.min(rule.anchorDay,last)).padStart(2,'0')}`;
}
export function inputOf(t:Task):TaskInput {const {id,revision,createdAt,updatedAt,archived,...rest}=t;return {...rest,checklist:t.checklist??[]};}
export const samples:TaskInput[]=[
{title:'SAMPLE · Review maintenance checklist',category:'Operations',status:'ToDo',nextAction:'Review the fictional monthly checklist and note any follow-up',attention:'none',blocker:'',dueDate:'2026-10-29',dueTime:null,timezone:'Etc/UTC',recurrence:{frequency:'monthly',interval:1,anchorDay:29},sourceUrl:'',sourceChatId:'',sourceVerifiedAt:null,evidenceNote:'Synthetic example only. Monthly on the 29th in Etc/UTC; short months use their last day, then return to the 29th.',resources:[],checklist:[],sample:true},
{title:'SAMPLE · Review technical handoff',category:'Technical',status:'InProgress',nextAction:'Read the proposed change and record a decision',attention:'review',blocker:'Awaiting sign-off from the reviewer',dueDate:null,dueTime:null,timezone:null,recurrence:null,sourceUrl:'',sourceChatId:'',sourceVerifiedAt:null,evidenceNote:'Synthetic example of user review. No real project or conversation is connected.',resources:[],checklist:[],sample:true},
{title:'SAMPLE · Compare research options',category:'Research',status:'OnHold',nextAction:'Resume when the budget and criteria are known',attention:'waiting',blocker:'Waiting for scope to be clarified',dueDate:null,dueTime:null,timezone:null,recurrence:null,sourceUrl:'',sourceChatId:'',sourceVerifiedAt:null,evidenceNote:'Synthetic example of intentionally paused research.',resources:[],checklist:[],sample:true}
];
export const legacyExportSchema=z.object({format:z.literal('task-board-pilot'),version:z.literal(1),exportedAt:z.string().datetime(),tasks:z.array(taskSchema).max(100),history:z.array(z.object({taskId:z.string().uuid(),action:z.string().max(50),before:taskSchema.nullable(),after:taskSchema,createdAt:z.string().datetime()}).strict()).max(2000).default([])}).strict();

export const commentSchema=z.object({id:z.string().uuid(),taskId:z.string().uuid(),body:z.string().max(5000),attachmentIds:z.array(z.string().uuid()).max(4),revision:z.number().int().positive(),createdAt:z.string().datetime(),updatedAt:z.string().datetime(),archived:z.boolean()}).strict();
export type Comment=z.infer<typeof commentSchema>;
export const attachmentSchema=z.object({id:z.string().uuid(),taskId:z.string().uuid(),filename:z.string().max(160),contentType:z.enum(['image/png','application/octet-stream']),size:z.number().int().positive().max(FILE_LIMIT),width:z.number().int().min(0).max(4000),height:z.number().int().min(0).max(4000),sha256:z.string().regex(/^[a-f0-9]{64}$/),createdAt:z.string().datetime()}).strict();
export type Attachment=z.infer<typeof attachmentSchema>;
export const commentEventSchema=z.object({commentId:z.string().uuid(),taskId:z.string().uuid(),action:z.string().max(30),before:commentSchema.nullable(),after:commentSchema,createdAt:z.string().datetime()}).strict();
export const modernExportSchema=legacyExportSchema.extend({version:z.literal(2),comments:z.array(commentSchema).max(500),commentHistory:z.array(commentEventSchema).max(2000),attachments:z.array(attachmentSchema.extend({dataBase64:z.string().max(1000000)})).max(100)}).strict();
export const exportSchema=z.union([legacyExportSchema,modernExportSchema]);
