'use client';
import {attachmentZipPath} from '../lib/attachment-download';
import {uploadOriginalFile} from './upload-file';
import {AttachmentPreview} from './attachment-preview';
import {attachmentPreviewPath,isSvgAttachment} from '../lib/attachment-preview';
import {taskPath} from '../lib/task-links';
import {forwardRef,useEffect,useImperativeHandle,useRef,useState,type ReactNode} from 'react';
import {ArrowUpRight,Check,Edit3,ImagePlus,Paperclip,Link2,MapPin,MessageSquare,Package,Plus,RotateCcw,Trash2,X} from 'lucide-react';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from '@/components/ui/select';
import {labels,statuses,inputOf,validateTask,type Task,type TaskInput,type Comment,type Attachment} from '@/lib/model';
import {safeHttpUrl} from '@/lib/safety';
import {toast} from 'sonner';
const empty=():TaskInput=>({...validateTask({title:'Untitled task'}),title:''});
const taskDraft=(task:Task):TaskInput=>({...inputOf(task),checklist:task.checklist??[]});
type ChecklistChange={id:string,expectedRevision:number,itemId:string}&(
 | {action:'update',checked:boolean}
 | {action:'add',text:string}
);
async function api(name:string,args:any={},signal?:AbortSignal){const r=await fetch('/api/board',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,args}),signal});const value:any=await r.json();if(!r.ok)throw Object.assign(new Error(value.message||'Could not save. Your draft is still here.'),{code:value.error,status:r.status});return value}
export function SafeText({text}:{text:string}){const parts:ReactNode[]=[];const pattern=/https?:\/\/[^\s<>"']+/gi;let start=0;for(const match of text.matchAll(pattern)){const at=match.index!;parts.push(text.slice(start,at));const raw=match[0].replace(/[.,;!?)\]}]+$/,'');const url=safeHttpUrl(raw);parts.push(url?<a key={at} href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{raw}</a>:raw);parts.push(match[0].slice(raw.length));start=at+match[0].length}parts.push(text.slice(start));return <div className="read-text">{parts}</div>}
function External({url,children,className=''}:{url:string,children:ReactNode,className?:string}){const safe=safeHttpUrl(url);return safe?<a className={className} href={safe} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{children}<ArrowUpRight size={15} aria-hidden="true"/></a>:<span>{children}</span>}
function AutoText({label,value,onChange,required=false,placeholder=''}:{label:string,value:string,onChange:(v:string)=>void,required?:boolean,placeholder?:string}){const ref=useRef<HTMLTextAreaElement>(null);useEffect(()=>{const e=ref.current;if(e){e.style.height='auto';e.style.height=e.scrollHeight+'px'}},[value]);return <label className="field"><span>{label}</span><textarea ref={ref} className="grow-text" placeholder={placeholder} value={value} onChange={e=>onChange(e.target.value)} required={required} rows={2}/></label>}
function ChecklistText({id,label,value,onChange,...props}:{id:string,label:string,value:string,onChange:(value:string)=>void}
 & Pick<React.TextareaHTMLAttributes<HTMLTextAreaElement>,'placeholder'|'enterKeyHint'|'onKeyDown'|'readOnly'|'disabled'>){
 const ref=useRef<HTMLTextAreaElement>(null);
 useEffect(()=>{
  const field=ref.current;if(!field)return;
  const resize=()=>{field.style.height='auto';field.style.height=(field.scrollHeight+field.offsetHeight-field.clientHeight)+'px'};
  resize();let width=field.getBoundingClientRect().width;
  const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(()=>{const next=field.getBoundingClientRect().width;if(next!==width){width=next;resize()}});
  observer?.observe(field);return()=>observer?.disconnect();
 },[value]);
 return <textarea {...props} ref={ref} id={id} aria-label={label} className="checklist-text" value={value} required maxLength={500} rows={1} onChange={e=>onChange(e.target.value)}/>;
}
function Input({label,value,onChange,type='text',placeholder=''}:{label:string,value:string,onChange:(v:string)=>void,type?:string,placeholder?:string}){return <label className="field"><span>{label}</span><input value={value} onChange={e=>onChange(e.target.value)} type={type} placeholder={placeholder}/></label>}
function Choice({label,value,options,onChange}:{label:string,value:string,options:[string,string][],onChange:(v:string)=>void}){return <label className="field"><span>{label}</span><Select value={value} onValueChange={onChange}><SelectTrigger aria-label={label}><SelectValue/></SelectTrigger><SelectContent>{options.map(([v,l])=><SelectItem value={v} key={v}>{l}</SelectItem>)}</SelectContent></Select></label>}
function eventLabel(e:any){if(e.action==='create')return 'Task created';if(e.action==='archive')return 'Moved to Trash';if(e.action==='restore')return 'Restored from Trash';if(e.action==='complete')return e.after?.recurrence?`Occurrence completed · next ${e.after.dueDate}`:'Task completed';const names:Record<string,string>={title:'title',status:'status',category:'group',nextAction:'next action',attention:'attention',blocker:'blocker',dueDate:'due date',dueTime:'due time',timezone:'timezone',recurrence:'recurrence',sourceUrl:'source link',sourceChatId:'source chat',sourceVerifiedAt:'source verification',evidenceNote:'notes',resources:'links and places',checklist:'checklist'};const changes=Object.keys(names).filter(k=>JSON.stringify(e.before?.[k])!==JSON.stringify(e.after?.[k])).map(k=>names[k]);return changes.length?'Updated '+changes.join(', '):'Task updated'}

export type TaskDetailsHandle={canLeave:()=>boolean};
export const TaskDetails=forwardRef<TaskDetailsHandle,{canWrite?:boolean,open:boolean,taskId:string|null,onClose:()=>void,onCreated?:(id:string)=>void,onChanged:()=>Promise<void>,returnFocus:React.RefObject<HTMLElement|null>}>(({canWrite=true,open,taskId,onClose,onCreated,onChanged,returnFocus},ref)=>{
 const [task,setTask]=useState<Task|null>(null),[draft,setDraft]=useState<TaskInput>(empty),[editing,setEditing]=useState(false),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[history,setHistory]=useState<any[]>([]);
 const [comments,setComments]=useState<Comment[]>([]),[attachments,setAttachments]=useState<Record<string,Attachment>>({}),[cursor,setCursor]=useState<string|null>(null),[commentText,setCommentText]=useState(''),[draftImages,setDraftImages]=useState<Attachment[]>([]),[commentEdit,setCommentEdit]=useState<Comment|null>(null),[commentError,setCommentError]=useState(''),[commentsRefreshNeeded,setCommentsRefreshNeeded]=useState(false),[commentBusy,setCommentBusy]=useState(false),[commentsLoading,setCommentsLoading]=useState(false),[uploading,setUploading]=useState(false),[viewer,setViewer]=useState<Attachment|null>(null);
 const [newItem,setNewItem]=useState('');
 const [checklistRetry,setChecklistRetry]=useState<ChecklistChange|null>(null),[checklistConflict,setChecklistConflict]=useState(false);
 const [uploadProgress,setUploadProgress]=useState('');
 const pendingUpload=useRef<{files:File[],forComment:boolean}|null>(null);
 const requestEpoch=useRef(0),keys=useRef(new Map<string,string>()),fileInput=useRef<HTMLInputElement>(null),taskFileInput=useRef<HTMLInputElement>(null),uploadAbort=useRef<AbortController|null>(null),loadAbort=useRef<AbortController|null>(null),checklistFocus=useRef<string|null>(null);
 const dirty=editing&&(task?JSON.stringify(draft)!==JSON.stringify(taskDraft(task)):JSON.stringify(draft)!==JSON.stringify(empty()));
 const itemDirty=!!newItem.trim();
 const commentDirty=!!commentText.trim()||draftImages.length>0||!!commentEdit;
 const checklistBlocked=busy||commentBusy||commentDirty||uploading||!!checklistRetry;
 const checklistFull=(task?.checklist?.length??0)>=100;
 function canLeave(){if(!open)return true;if(busy||commentBusy)return false;return !(dirty||itemDirty||commentDirty||uploading||checklistRetry)||window.confirm(checklistRetry?'Leave before resolving the checklist change? It may already have saved.':'Discard the unsaved draft? Saved task data will stay unchanged.')}
 useImperativeHandle(ref,()=>({canLeave}));
 function close(){if(!canLeave())return;requestEpoch.current++;loadAbort.current?.abort();uploadAbort.current?.abort();onClose()}
 function key(name:string,args:any){const fp=JSON.stringify({name,args});if(!keys.current.has(fp))keys.current.set(fp,crypto.randomUUID());return keys.current.get(fp)!}
 async function mutate(name:string,args:any){const result=await api(name,{...args,requestKey:key(name,args)});keys.current.delete(JSON.stringify({name,args}));return result}
 function mergeImages(values:Attachment[]){setAttachments(old=>({...old,...Object.fromEntries(values.map(a=>[a.id,a]))}))}
 async function loadComments(id:string,more:string|null=null,epoch=requestEpoch.current){setCommentsLoading(true);try{const result=await api('list_comments',{taskId:id,cursor:more},loadAbort.current?.signal);if(epoch!==requestEpoch.current)return;setComments(old=>more?[...new Map([...old,...result.comments].map(c=>[c.id,c])).values()]:result.comments);mergeImages(result.attachments);setCursor(result.nextCursor)}catch(e){if(epoch!==requestEpoch.current||loadAbort.current?.signal.aborted)return;throw e}finally{if(epoch===requestEpoch.current)setCommentsLoading(false)}}
 async function load(id:string){loadAbort.current?.abort();const controller=new AbortController();loadAbort.current=controller;const epoch=++requestEpoch.current;setLoading(true);setError('');setTask(null);setHistory([]);setComments([]);setAttachments({});setCursor(null);try{const [result,conversation,files]=await Promise.all([api('get_task',{id},controller.signal),api('list_comments',{taskId:id},controller.signal),api('list_attachments',{taskId:id},controller.signal)]);if(epoch!==requestEpoch.current)return;setTask(result.task);setDraft(taskDraft(result.task));setHistory(result.history);setComments(conversation.comments);mergeImages([...files.attachments,...conversation.attachments]);setCursor(conversation.nextCursor)}catch(e){if(epoch===requestEpoch.current&&!controller.signal.aborted)setError([401,403,404].includes((e as any).status)?'Task unavailable. Sign in with an allowed account or return to the board.':(e as Error).message)}finally{if(epoch===requestEpoch.current)setLoading(false)}}
 useEffect(()=>{if(!open)return;pendingUpload.current=null;setUploadProgress('');setError('');setNewItem('');setChecklistRetry(null);setChecklistConflict(false);setCommentError('');setCommentsRefreshNeeded(false);setUploading(false);setCommentsLoading(false);setCommentText('');setDraftImages([]);setCommentEdit(null);setEditing(canWrite&&!taskId);setViewer(null);if(taskId)void load(taskId);else{loadAbort.current?.abort();loadAbort.current=new AbortController();requestEpoch.current++;setTask(null);setDraft(empty());setHistory([]);setComments([]);setAttachments({});setCursor(null);setLoading(false)}return()=>{requestEpoch.current++;loadAbort.current?.abort();uploadAbort.current?.abort()}},[open,taskId,canWrite]);
 useEffect(()=>{if(!open||(!dirty&&!itemDirty&&!commentDirty&&!uploading&&!checklistRetry&&!busy&&!commentBusy))return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[open,dirty,itemDirty,commentDirty,uploading,checklistRetry,busy,commentBusy]);
 function change(k:keyof TaskInput,value:any){setDraft(d=>({...d,[k]:value}))}
 function addChecklistItem(){if((draft.checklist??[]).length>=100)return;const id=crypto.randomUUID();checklistFocus.current=id;change('checklist',[...(draft.checklist??[]),{id,text:'',checked:false}])}
 useEffect(()=>{if(checklistFocus.current&&editing){document.getElementById(`checklist-item-${checklistFocus.current}`)?.focus();checklistFocus.current=null}},[draft.checklist,editing]);
 async function saveChecklist(args:ChecklistChange){
  if(!canWrite||!task||task.archived||busy||commentBusy||dirty||commentDirty||uploading)return;
  const epoch=requestEpoch.current;
  setBusy(true);setError('');setChecklistRetry(args);setChecklistConflict(false);
  try{
   const result=await mutate('edit_checklist',args);
   if(epoch!==requestEpoch.current)return;
   const updated={...task,checklist:result.checklist,revision:result.revision,updatedAt:result.updatedAt};
   setTask(updated);setDraft(taskDraft(updated));setChecklistRetry(null);
   if(args.action==='add')setNewItem('');
   try{
    const [,latest]=await Promise.all([onChanged(),api('get_task',{id:result.id})]);
    if(epoch===requestEpoch.current)setHistory(latest.history);
   }catch{if(epoch===requestEpoch.current)setError('Checklist saved. The latest view could not refresh.')}
  }catch(e){
   if(epoch===requestEpoch.current){
    setChecklistConflict((e as Error&{code?:string}).code==='revision_conflict');
    setError((e as Error).message);
   }
  }finally{setBusy(false)}
 }
 function appendChecklistItem(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(!task||editing||checklistBlocked||checklistFull||!itemDirty)return;
  e.currentTarget.querySelector('textarea')?.focus({preventScroll:true});
  void saveChecklist({id:task.id,expectedRevision:task.revision,action:'add',itemId:crypto.randomUUID(),text:newItem.trim()});
 }
 useEffect(()=>{
  const field=document.getElementById('new-checklist-item');
  if(field&&document.activeElement===field)field.scrollIntoView({block:'nearest'});
 },[task?.checklist?.length]);
 function toggleChecklist(id:string){if(!task||checklistRetry||editing)return;void saveChecklist({id:task.id,expectedRevision:task.revision,action:'update',itemId:id,checked:!task.checklist?.find(item=>item.id===id)?.checked})}
 async function reloadCurrent(){if(!task||busy)return;const epoch=requestEpoch.current;setBusy(true);try{const fresh=await api('get_task',{id:task.id});if(epoch!==requestEpoch.current)return;setTask(fresh.task);setHistory(fresh.history);if(!editing)setDraft(taskDraft(fresh.task));
  // A lost response may have hidden a successful add. Reconcile by ID, never by text.
  if(checklistRetry?.action==='add'&&fresh.task.checklist?.some((item:{id:string})=>item.id===checklistRetry.itemId))setNewItem('');
  setChecklistRetry(null);setChecklistConflict(false);setError(editing?'Saved revision reloaded. Your draft remains below; review it and save again.':'Current checklist loaded. Review it before making another change.')}catch(e){if(epoch===requestEpoch.current)setError((e as Error).message)}finally{setBusy(false)}}
 async function save(e:React.FormEvent){e.preventDefault();if(!canWrite||busy||checklistRetry||task?.archived)return;setBusy(true);setError('');try{const args=task?{id:task.id,expectedRevision:task.revision,patch:draft}:{task:draft};const result=await mutate(task?'update_task':'create_task',args);setTask(result.task);setDraft(taskDraft(result.task));setEditing(false);if(!task)onCreated?.(result.task.id);await onChanged();const latest=await api('get_task',{id:result.task.id});setHistory(latest.history);toast.success('Task saved')}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 async function action(name:string){if(!canWrite||!task||busy||checklistRetry||dirty||itemDirty||commentDirty||uploading)return;setBusy(true);setError('');try{const result=await mutate(name,{id:task.id,expectedRevision:task.revision});setTask(result.task);setDraft(taskDraft(result.task));await onChanged();const latest=await api('get_task',{id:task.id});setHistory(latest.history);toast.success(name==='complete_task'?'Saved completion':name==='restore_task'?'Task restored':'Moved to Trash')}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 async function upload(files:File[],forComment=true,retry=false){
  if(!canWrite||!task||task.archived||busy||uploading||commentBusy)return;
  if(forComment&&!retry&&draftImages.length+files.length>4){setCommentError('Attach up to four files to one comment');return}
  pendingUpload.current={files,forComment};setUploading(true);setCommentError('');
  const controller=new AbortController();uploadAbort.current=controller;const epoch=requestEpoch.current;
  try{for(let i=0;i<files.length;i++){
    const file=files[i];pendingUpload.current={files:files.slice(i),forComment};
    const requestKey=key('upload-original',{taskId:task.id,name:file.name,size:file.size,lastModified:file.lastModified});
    const attachment=await uploadOriginalFile(file,task.id,requestKey,api,controller.signal,setUploadProgress);
    if(epoch!==requestEpoch.current)return;
    if(forComment)setDraftImages(old=>old.some(a=>a.id===attachment.id)?old:[...old,attachment]);
    mergeImages([attachment]);
   }
   pendingUpload.current=null;if(!forComment)toast.success('Files attached');
  }catch(e){if(epoch===requestEpoch.current)setCommentError(controller.signal.aborted?'Upload paused. Retry to resume.':(e as Error).message)}
  finally{if(epoch===requestEpoch.current)setUploading(false)}
 }


 function reconcileComment(comment:Comment){setComments(old=>[comment,...old.filter(c=>c.id!==comment.id)].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)))}
 async function refreshAfterComment(id:string,epoch:number){try{await loadComments(id,null,epoch)}catch{if(epoch===requestEpoch.current){setCommentsRefreshNeeded(true);setCommentError('Comment saved. The latest conversation could not refresh.')}}}
 async function post(){if(!task||commentBusy||uploading)return;const epoch=requestEpoch.current;setCommentBusy(true);setCommentError('');setCommentsRefreshNeeded(false);try{const args=commentEdit?{id:commentEdit.id,expectedRevision:commentEdit.revision,body:commentText,attachmentIds:draftImages.map(a=>a.id)}:{taskId:task.id,body:commentText,attachmentIds:draftImages.map(a=>a.id)};const result=await mutate(commentEdit?'edit_comment':'add_comment',args);if(epoch!==requestEpoch.current)return;reconcileComment(result.comment);setCommentText('');setDraftImages([]);setCommentEdit(null);toast.success(commentEdit?'Comment updated':'Comment posted');await refreshAfterComment(task.id,epoch)}catch(e){if(epoch===requestEpoch.current)setCommentError((e as Error).message)}finally{if(epoch===requestEpoch.current)setCommentBusy(false)}}
 async function commentAction(c:Comment){if(commentDirty||commentBusy)return;const epoch=requestEpoch.current;setCommentBusy(true);setCommentError('');setCommentsRefreshNeeded(false);try{const result=await mutate(c.archived?'restore_comment':'archive_comment',{id:c.id,expectedRevision:c.revision});if(epoch!==requestEpoch.current)return;reconcileComment(result.comment);await refreshAfterComment(c.taskId,epoch)}catch(e){if(epoch===requestEpoch.current)setCommentError((e as Error).message)}finally{if(epoch===requestEpoch.current)setCommentBusy(false)}}
 function editComment(c:Comment){if(commentDirty&&!window.confirm('Discard the current comment draft?'))return;setCommentText(c.body);setDraftImages(c.attachmentIds.map(id=>attachments[id]).filter(Boolean));setCommentEdit(c);setCommentError('');document.getElementById('task-comment-composer')?.scrollIntoView({behavior:'auto',block:'center'})}
 function cancelEdit(){if(dirty&&!window.confirm('Discard these unsaved task edits?'))return;if(task){setDraft(taskDraft(task));setEditing(false);setError('')}else close()}
 function addResource(kind:'link'|'product'|'location'){change('resources',[...draft.resources,{kind,label:'',url:'',address:''}])}
 const links=task?[...new Set([task.sourceUrl,...(task.evidenceNote+'\n'+task.nextAction+'\n'+task.blocker).match(/https?:\/\/[^\s<>"']+/gi)||[]].map(s=>s.replace(/[.,;!?)\]}]+$/,'')).filter(s=>!!safeHttpUrl(s)))].slice(0,20):[];
 return <><Dialog open={open} onOpenChange={v=>{if(!v)close()}}><DialogContent className="task-detail-modal" onCloseAutoFocus={e=>{e.preventDefault();(returnFocus.current?.isConnected?returnFocus.current:document.querySelector<HTMLElement>('[aria-label="Refresh tasks"]'))?.focus({preventScroll:true})}} onInteractOutside={e=>{if(dirty||itemDirty||commentDirty||uploading||checklistRetry)e.preventDefault()}}>
 <DialogHeader className="detail-header"><div className="detail-eyebrow">{editing?'EDIT TASK':'TASK DETAILS'}{(dirty||itemDirty)&&<span role="status">Unsaved changes</span>}</div><DialogTitle>{loading?'Loading task…':task?.title||(taskId?'Task unavailable':'New task')}</DialogTitle><DialogDescription>{task?`${labels[task.status]} · ${task.category||'General'} · Revision ${task.revision}`:'A clear next action, with room for the details'}</DialogDescription></DialogHeader>

 {!uploading&&pendingUpload.current&&commentError&&<button type="button" className="secondary" onClick={()=>{const pending=pendingUpload.current;if(pending)void upload(pending.files,pending.forComment,true)}}>Retry upload</button>}
 {uploading&&editing&&<p role="status">{uploadProgress}<button type="button" className="quiet" onClick={()=>uploadAbort.current?.abort()}>Cancel upload</button></p>}
 <input ref={taskFileInput} aria-label="Upload task files" type="file" multiple hidden onChange={e=>{void upload([...e.target.files||[]],false);e.target.value=''}}/>
 {loading?<p className="load" role="status">Loading saved details and comments…</p>:<>
 {error&&!checklistRetry&&<div className="error" role="alert">{error}{!task&&taskId&&<button onClick={()=>load(taskId)}>Retry loading task</button>}{task&&editing&&<button type="button" disabled={busy} onClick={reloadCurrent}>Load current revision, keep my draft</button>}</div>}
 {editing?<form className="detail-editor" onSubmit={save}><fieldset disabled={busy||!canWrite} className="editor-fields">
 <AutoText label="Title" placeholder="Enter a task title" value={draft.title} onChange={v=>change('title',v)} required/>
 <section className="checklist-editor"><h3 className="section-label">Checklist</h3>{!(draft.checklist??[]).length&&<p className="empty-detail">Add an item to start your list.</p>}<ul className="checklist-list">{(draft.checklist??[]).map((item,i)=><li className={`checklist-editor-row ${item.checked?'is-checked':''}`} key={item.id}><input type="checkbox" aria-label={`Checklist item ${i+1} checked`} checked={item.checked} onChange={e=>change('checklist',draft.checklist.map(entry=>entry.id===item.id?{...entry,checked:e.target.checked}:entry))}/><ChecklistText id={`checklist-item-${item.id}`} label={`Checklist item ${i+1}`} value={item.text} onChange={text=>change('checklist',draft.checklist.map(entry=>entry.id===item.id?{...entry,text}:entry))}/><button type="button" className="icon-button" aria-label={`Remove checklist item ${i+1}`} onClick={()=>change('checklist',draft.checklist.filter(entry=>entry.id!==item.id))}><X size={17}/></button></li>)}</ul><button type="button" className="secondary" disabled={(draft.checklist??[]).length>=100} onClick={addChecklistItem}><Plus size={16}/> Add item</button></section>
 <div className="form-grid"><Input label="Group / category" value={draft.category} onChange={v=>change('category',v)}/><Choice label="Status" value={draft.status} options={statuses.filter(s=>s!=='Completed'||task?.status==='Completed').map(s=>[s,labels[s]])} onChange={v=>change('status',v)}/></div>
 <AutoText label="Next action" value={draft.nextAction} onChange={v=>change('nextAction',v)}/><div className="form-grid"><Choice label="Attention" value={draft.attention} options={[[ 'none','None'],['blocked','Blocked'],['waiting','Waiting for someone'],['review','Needs review']]} onChange={v=>change('attention',v)}/><Input label="Due date" type="date" value={draft.dueDate||''} onChange={v=>change('dueDate',v||null)}/></div><AutoText label="Blocker / awaiting" value={draft.blocker} onChange={v=>change('blocker',v)}/>
 <div className="form-grid"><Input label="Local due time" type="time" value={draft.dueTime||''} onChange={v=>change('dueTime',v||null)}/><Input label="Timezone" value={draft.timezone||''} onChange={v=>change('timezone',v||null)} placeholder="e.g. America/Toronto"/></div>
 <Choice label="Repeat" value={draft.recurrence?.frequency||'none'} options={[[ 'none','Does not repeat'],['daily','Daily'],['weekly','Weekly'],['monthly','Monthly']]} onChange={v=>change('recurrence',v==='monthly'?{frequency:'monthly',interval:1,anchorDay:draft.dueDate?Number(draft.dueDate.slice(-2)):1}:v==='weekly'?{frequency:'weekly',interval:1}:v==='daily'?{frequency:'daily',interval:1}:null)}/>
 {draft.recurrence&&<div className="form-grid"><Input label={`Every (${draft.recurrence.frequency==='daily'?'days':draft.recurrence.frequency==='weekly'?'weeks':'months'})`} type="number" value={String(draft.recurrence.interval)} onChange={v=>change('recurrence',{...draft.recurrence,interval:Number(v)})}/>{draft.recurrence.frequency==='monthly'&&<Input label="Day of month" type="number" value={String(draft.recurrence.anchorDay)} onChange={v=>change('recurrence',{...draft.recurrence,anchorDay:Number(v)})}/>}</div>}
 <h3 className="section-label">Links & places</h3><Input label="Source URL" type="url" value={draft.sourceUrl} onChange={v=>{change('sourceUrl',v);if(v!==task?.sourceUrl)change('sourceVerifiedAt',null)}}/><Input label="Source chat ID" value={draft.sourceChatId} onChange={v=>change('sourceChatId',v)}/>
 {draft.resources.map((resource,i)=><div className="resource-editor" key={i}><div className="resource-editor-heading"><strong>{resource.kind==='product'?'Product':resource.kind==='location'?'Place':'Link'} {i+1}</strong><button className="icon-button" type="button" aria-label={`Remove ${resource.kind} ${i+1}`} onClick={()=>change('resources',draft.resources.filter((_,n)=>n!==i))}><X size={17}/></button></div><Input label="Label" value={resource.label} onChange={v=>change('resources',draft.resources.map((r,n)=>n===i?{...r,label:v}:r))}/>{resource.kind==='location'&&<Input label="Address or place" value={resource.address} onChange={v=>change('resources',draft.resources.map((r,n)=>n===i?{...r,address:v}:r))}/>}<Input label={resource.kind==='location'?'Website or map URL (optional)':'URL'} type="url" value={resource.url} onChange={v=>change('resources',draft.resources.map((r,n)=>n===i?{...r,url:v}:r))}/></div>)}
 {draft.resources.length<12&&<div className="detail-actions"><button type="button" className="secondary" onClick={()=>addResource('product')}><Package size={16}/> Add product</button><button type="button" className="secondary" onClick={()=>addResource('location')}><MapPin size={16}/> Add place</button><button type="button" className="quiet" onClick={()=>addResource('link')}><Link2 size={16}/> Add link</button></div>}
 <button type="button" className="secondary" disabled={!task||uploading} onClick={()=>taskFileInput.current?.click()}><Paperclip size={16}/> Add image / PDF / file</button>{!task&&<p className="help">Save the task first to attach files.</p>}{editing&&commentError&&<p className="error" role="alert">{commentError}</p>}
 <AutoText label="Notes & evidence" value={draft.evidenceNote} onChange={v=>change('evidenceNote',v)}/>
 <div className="detail-actions editor-actions"><button className="primary" disabled={busy} type="submit">{busy?'Saving…':'Save changes'}</button><button className="secondary" type="button" disabled={busy} onClick={cancelEdit}>Cancel editing</button>{dirty&&<span className="help">Draft not saved yet</span>}</div></fieldset></form>:task&&<>
 <div className="detail-actions">{canWrite&&<><button className="primary" disabled={busy||!!checklistRetry||itemDirty||task.archived} onClick={()=>setEditing(true)}><Edit3 size={16}/> Edit task</button>{task.archived?<button className="secondary" disabled={busy||!!checklistRetry||commentDirty} onClick={()=>action('restore_task')}><RotateCcw size={16}/> Restore task</button>:<><button className="secondary" disabled={busy||!!checklistRetry||itemDirty||commentDirty||uploading||task.status==='Completed'} onClick={()=>action('complete_task')}><Check size={16}/>{task.recurrence?'Complete occurrence':'Complete'}</button><button className="quiet" disabled={busy||!!checklistRetry||itemDirty||commentDirty||uploading} onClick={()=>action('archive_task')}><Trash2 size={16}/> Move to Trash</button></>}</>}<button type="button" className="secondary" onClick={async()=>{try{await navigator.clipboard.writeText(new URL(taskPath(task.id),window.location.origin).href);toast.success('Task link copied')}catch{toast.error('Could not copy. Copy the task URL from the address bar.')}}}><Link2 size={16}/> Copy task link</button></div>
 {task.archived&&<p className="sample-detail">This task is in recoverable Trash. Its notes, comments and images are preserved.</p>}
 <div className="detail-columns"><section className="detail-main">
 <section className="read-section"><h3>Next action</h3>{task.nextAction?<SafeText text={task.nextAction}/>:<p className="empty-detail">No next action recorded</p>}</section>
 <section className="read-section checklist-section">
  <h3>Checklist</h3>
  {task.checklist?.length?<ul className="checklist-list">{task.checklist.map(item=><li key={item.id}>
   <label className={`checklist-row ${item.checked?'is-checked':''}`}>
    <input type="checkbox" checked={item.checked} disabled={!canWrite||task.archived||checklistBlocked} onChange={()=>toggleChecklist(item.id)}/>
    {item.checked?<s className="checklist-item-text">{item.text}</s>:<span className="checklist-item-text">{item.text}</span>}
   </label>
  </li>)}</ul>:<p className="empty-detail">No items yet.</p>}
  {canWrite&&!task.archived&&<>
   {(!checklistFull||itemDirty)&&<form className="checklist-editor-row checklist-add" onSubmit={appendChecklistItem}>
    <ChecklistText id="new-checklist-item" label="New checklist item" placeholder="Add an item…" enterKeyHint="send"
     value={newItem} onChange={setNewItem} readOnly={checklistRetry?.action==='add'}
     disabled={commentDirty||commentBusy||uploading}
     onKeyDown={e=>{
      if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.nativeEvent.keyCode!==229){
       e.preventDefault();if(itemDirty)e.currentTarget.form?.requestSubmit();
      }
     }}/>
    <button type="submit" className="secondary" disabled={!itemDirty||checklistBlocked||checklistFull}><Plus size={16}/> Add</button>
   </form>}
   {checklistFull&&<p className="help">Checklist full (100 items).</p>}
   {commentDirty&&!checklistFull&&<p className="help">Finish your comment before adding an item.</p>}
  </>}
  {busy&&checklistRetry&&<p className="help" role="status">Saving checklist…</p>}
  {error&&checklistRetry&&<div className="error" role="alert">{error}
   {!checklistConflict&&<button type="button" disabled={busy||commentBusy||commentDirty||uploading} onClick={()=>saveChecklist(checklistRetry)}>Retry checklist change</button>}
   <button type="button" disabled={busy} onClick={reloadCurrent}>Load current checklist</button>
  </div>}
 </section>
 {(task.blocker||task.attention!=='none')&&<section className="read-section attention-section"><h3>{task.attention==='review'?'Needs your review':task.attention==='waiting'?'Waiting for':task.attention==='blocked'?'Blocked':'Blocker / awaiting'}</h3>{task.blocker?<SafeText text={task.blocker}/>:<p className="empty-detail">No additional details</p>}</section>}
 <section className="read-section"><h3>Notes & evidence</h3>{task.evidenceNote?<SafeText text={task.evidenceNote}/>:<p className="empty-detail">No notes yet. Add a comment below or edit the task.</p>}</section>
 </section><aside className="detail-context"><section className="context-card"><h3>Schedule</h3><p>{task.dueDate||'No due date'}{task.dueTime&&` · ${task.dueTime}`}</p>{task.timezone&&<small>{task.timezone}</small>}{task.recurrence&&<p className="help">Every {task.recurrence.interval} {task.recurrence.frequency==='daily'?'day':task.recurrence.frequency==='weekly'?'week':'month'}{task.recurrence.interval===1?'':'s'}{task.recurrence.frequency==='monthly'?` on day ${task.recurrence.anchorDay}`:''}. Repeating due times continue without completing the card. Complete advances the displayed due date.{task.recurrence.frequency==='monthly'?' Shorter months use their last day.':''}</p>}</section>
 {task.resources.map((r,i)=><section className="context-card resource-card" key={i}><h3>{r.kind==='product'?<Package size={15}/>:r.kind==='location'?<MapPin size={15}/>:<Link2 size={15}/>} {r.kind==='product'?'Product':r.kind==='location'?'Place':'Link'}</h3><strong>{r.label}</strong>{r.address&&<p>{r.address}</p>}{r.url&&<External url={r.url} className="resource-action">{r.kind==='product'?'View product':'Open link'}</External>}{r.kind==='location'&&r.address&&<External url={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r.address)}`} className="resource-action">View on map</External>}</section>)}
 {links.length>0&&<section className="context-card"><h3><Link2 size={15}/> Task links</h3>{links.map(url=><External key={url} url={url} className="source-link"><span>{new URL(url).hostname}<small>{url}</small></span></External>)}</section>}
 <section className="context-card"><h3>Source check</h3><p>{task.sourceVerifiedAt?new Date(task.sourceVerifiedAt).toLocaleString():'Not verified'}</p><small>Links open only when you click. No automatic preview or location request.</small>{task.sourceChatId&&<details><summary>Source chat ID</summary><code>{task.sourceChatId}</code></details>}</section>
 </aside></div>
 <section className="read-section"><div className="section-heading attachment-heading"><h3><Paperclip size={17}/> Attachments</h3><div className="attachment-actions">{Object.values(attachments).length>1&&<a className="secondary" href={attachmentZipPath(task.id)} download>Download all (ZIP)</a>}{canWrite&&!task.archived&&<button type="button" className="secondary" disabled={uploading||busy||commentBusy} onClick={()=>taskFileInput.current?.click()}>Add image / PDF / file</button>}</div></div><p className="help">Original files up to 100 MB. Files save immediately; downloads remain private.</p>{Object.values(attachments).length===0&&<p className="empty-detail">No attachments yet.</p>}<div className="image-grid">{Object.values(attachments).map(a=><AttachmentPreview key={a.id} attachment={a} onOpen={setViewer}/>)}</div>{uploading&&<p role="status">{uploadProgress||'Uploading file…'}</p>}</section>
 <section className="comments-section"><div className="section-heading"><h3><MessageSquare size={17}/> Comments</h3><span>{comments.length}{cursor?'+':''}</span></div>
 {comments.length===0&&<p className="empty-detail">Add an update, a useful link, or a file.</p>}
 <div className="comment-list">{comments.map(c=><article className={`comment ${c.archived?'comment-removed':''}`} key={c.id}><header><span>{new Date(c.createdAt).toLocaleString()}{c.revision>1&&!c.archived&&' · edited'}</span><div>{canWrite&&!task.archived&&<>{!c.archived&&<button className="quiet" disabled={commentBusy} onClick={()=>editComment(c)}>Edit</button>}<button className="quiet" disabled={commentBusy||commentDirty} onClick={()=>commentAction(c)}>{c.archived?'Restore':'Remove'}</button></>}</div></header>{c.archived?<p className="empty-detail">Comment removed. It can be restored.</p>:<><SafeText text={c.body}/><div className="image-grid">{c.attachmentIds.map(id=>attachments[id]&&<AttachmentPreview key={id} attachment={attachments[id]} onOpen={setViewer}/>)}</div></>}</article>)}</div>
 {cursor&&<button className="secondary" disabled={commentsLoading} onClick={()=>loadComments(task.id,cursor).catch(e=>setCommentError(e.message))}>Load older comments</button>}
 {canWrite&&!task.archived&&<div id="task-comment-composer" className="comment-composer" onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()}} onDrop={e=>{e.preventDefault();void upload([...e.dataTransfer.files])}} onPaste={e=>{const files=[...e.clipboardData.files].filter(f=>f.type.startsWith('image/'));if(files.length){e.preventDefault();void upload(files)}}}><fieldset disabled={commentBusy} className="comment-fields"><AutoText label={commentEdit?'Edit comment':'Add a comment'} value={commentText} onChange={setCommentText}/><div className="draft-images">{draftImages.map(a=><div key={a.id}>{attachmentPreviewPath(a)?<img src={attachmentPreviewPath(a)!} alt={a.filename}/>:<Paperclip size={20}/>}<span>{a.filename}</span><button className="icon-button" aria-label={`Remove ${a.filename} from draft`} onClick={()=>setDraftImages(old=>old.filter(x=>x.id!==a.id))}><X size={16}/></button></div>)}</div><input ref={fileInput} type="file" multiple hidden onChange={e=>{void upload([...e.target.files||[]]);e.target.value=''}}/>
 <div className="detail-actions"><button className="primary" disabled={commentBusy||uploading||(!commentText.trim()&&!draftImages.length)} onClick={post}>{commentBusy?'Saving…':commentEdit?'Save comment':'Post comment'}</button><button className="secondary" disabled={uploading||draftImages.length>=4||commentBusy} onClick={()=>fileInput.current?.click()}><ImagePlus size={16}/> Add images / files</button>{uploading&&<button className="quiet" onClick={()=>uploadAbort.current?.abort()}>Cancel upload</button>}{commentEdit&&<button className="quiet" onClick={()=>{if(window.confirm('Discard this comment edit?')){setCommentEdit(null);setCommentText('');setDraftImages([])}}}>Cancel edit</button>}</div>
 {uploading&&<p className="help" role="status">{uploadProgress||'Uploading file…'}</p>}<p className="help">Attach or paste photos and files, up to 100 MB each and 4 files per comment. Originals are preserved, including embedded metadata. Interrupted uploads can be retried.</p></fieldset></div>}
 {commentError&&<div className="error" role="alert">{commentError}{commentsRefreshNeeded&&<button disabled={commentsLoading} onClick={async()=>{try{await loadComments(task.id);setCommentsRefreshNeeded(false);setCommentError('')}catch{setCommentError('Comment saved. The latest conversation could not refresh.')}}}>Refresh comments</button>}{commentEdit&&<button onClick={async()=>{try{const fresh=await api('get_comment',{id:commentEdit.id});setCommentEdit(fresh.comment);mergeImages(fresh.attachments);setCommentError('Current comment revision loaded. Your draft is preserved; review it and save again.')}catch(e){setCommentError((e as Error).message)}}}>Load current comment revision, keep my draft</button>}</div>}
 </section><details className="activity-section"><summary>Task activity · latest {history.length}</summary>{history.map((e,i)=><div key={i}><strong>{eventLabel(e)}</strong><span>{new Date(e.createdAt).toLocaleString()}</span></div>)}<p className="help">Complete backups include the full task and comment history.</p></details><p className="task-id">Task ID: {task.id}</p>
 </>}
 </>}
 </DialogContent></Dialog><Dialog open={!!viewer} onOpenChange={v=>{if(!v)setViewer(null)}}><DialogContent className="image-viewer"><DialogHeader><DialogTitle>{viewer?.filename||'Image'}</DialogTitle><DialogDescription>Private task image</DialogDescription></DialogHeader>{viewer&&<><img className={isSvgAttachment(viewer)?'svg-preview':undefined} src={attachmentPreviewPath(viewer)!} alt={viewer.filename}/><a className="resource-action" href={`/api/images?id=${encodeURIComponent(viewer.id)}`} download={viewer.filename}>Download original</a></>}</DialogContent></Dialog></>
});
TaskDetails.displayName='TaskDetails';
