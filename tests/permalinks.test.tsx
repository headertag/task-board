import {JSDOM} from 'jsdom';
import assert from 'node:assert/strict';
const dom=new JSDOM('<!doctype html><html><body><button id="card">Open task</button></body></html>',{url:'http://localhost'});
for(const k of ['window','document','navigator','HTMLElement','HTMLInputElement','HTMLFormElement','HTMLSelectElement','HTMLTextAreaElement','Element','Node','NodeFilter','MutationObserver','Event','CustomEvent','KeyboardEvent','MouseEvent','DocumentFragment','getComputedStyle'])Object.defineProperty(globalThis,k,{value:(dom.window as any)[k],configurable:true});
(globalThis as any).requestAnimationFrame=(f:any)=>setTimeout(f,0);(globalThis as any).cancelAnimationFrame=clearTimeout;(globalThis as any).ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};HTMLElement.prototype.scrollIntoView=function(){};HTMLElement.prototype.hasPointerCapture=()=>false;HTMLElement.prototype.setPointerCapture=()=>{};HTMLElement.prototype.releasePointerCapture=()=>{};window.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}} as any);window.confirm=()=>true;
const React=await import('react');(globalThis as any).React=React;
const {render,screen,fireEvent,waitFor,cleanup,act,within}=await import('@testing-library/react');
const {default:Board}=await import('../app/board');
const {validateTask}=await import('../lib/model');
const {groupTodo}=await import('../lib/todo-groups');
const {taskPath,taskLinkSelection}=await import('../lib/task-links');
const webTools=new Map<string,any>();(document as any).modelContext={registerTool:(tool:any)=>{webTools.set(tool.name,tool)}};
const {safeReturnTo}=await import('../lib/browser-auth');
const a={...validateTask({title:'Fictional active task'}),id:crypto.randomUUID(),revision:1,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),archived:false};
const b={...a,id:crypto.randomUUID(),title:'Fictional reference task',status:'Reference'};
const trash={...a,id:crypto.randomUUID(),title:'Fictional archived task',archived:true};
let records=[a,b,trash],calls:any[]=[],holdRead:string|null=null,releaseRead:any=null,holdWrite=false,releaseWrite:any=null,holdSearch:string|null=null,releaseSearch:any=null;
(globalThis as any).fetch=async(_url:string,options:any)=>{
 const {name,args}=JSON.parse(options.body);calls.push({name,args});
 if(name==='seed_samples')return Response.json({});
 if(name==='list_tasks')return Response.json({tasks:records.filter(t=>t.archived===!!args.archived)});
 if(name==='search_tasks'){const all=records.filter(t=>t.archived===!!args.archived&&t.title.toLowerCase().includes(args.query.toLowerCase())).map(({id,title,status,revision})=>({id,title,status,revision}));const offset=args.cursor?Number(args.cursor):0;const result=()=>Response.json({tasks:all.slice(offset,offset+1),nextCursor:offset+1<all.length?String(offset+1):null});if(holdSearch===args.query)return new Promise(resolve=>{releaseSearch=()=>resolve(result())});return result()}
 if(name==='list_comments')return Response.json({comments:[],attachments:[],nextCursor:null});
 if(name==='list_attachments')return Response.json({attachments:[]});
 if(name==='get_task'){
  const task=records.find(t=>t.id===args.id);
  const result=()=>task?Response.json({task,history:[]}):Response.json({error:'not_found',message:'Task not found'},{status:404});
  if(holdRead===args.id)return new Promise(resolve=>{releaseRead=()=>resolve(result())});
  return result();
 }
 if(name==='create_task'){const task={...a,...args.task,id:crypto.randomUUID()};records.push(task);return Response.json({task})}
 if(name==='update_task'){const task={...records.find(t=>t.id===args.id),...args.patch,revision:2};if(holdWrite)return new Promise(resolve=>{releaseWrite=()=>resolve(Response.json({task}))});return Response.json({task})}
 throw new Error('Unexpected operation '+name);
};
async function mount(path='/',canWrite=true){cleanup();window.history.replaceState(null,'',path);render(<Board canWrite={canWrite}/>);await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10))})}
async function go(delta:number){await act(async()=>{window.history.go(delta);await new Promise(resolve=>setTimeout(resolve,40))})}
const dialog=()=>screen.getByRole('dialog');
const heading=(title:string)=>within(dialog()).findByRole('heading',{name:title});
let copied='';Object.defineProperty(navigator,'clipboard',{value:{writeText:async(text:string)=>{copied=text}},configurable:true});

assert.equal(taskPath(a.id),'/?task='+a.id);
for(const search of ['?task=bad','?task=','?task='+a.id+'&task='+b.id])assert.equal(taskLinkSelection(search).invalid,true);
for(const value of ['https://foreign.example/','//foreign.example/','/\\foreign.example/','/auth/signin','/api/board','/?task=bad','/?task='+a.id+'&task='+b.id,'/?task='+a.id+'#fragment','/?secret=value','/	/foreign.example'])assert.equal(safeReturnTo(value),'/');
assert.equal(safeReturnTo(taskPath(a.id)),taskPath(a.id));
console.log('PASS strict task identity and same-origin sign-in destinations');

await mount('/');
window.matchMedia=()=>({matches:true,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}} as any);
const columnNav=screen.getByRole('navigation',{name:'Task columns'}),board=document.querySelector('.board') as HTMLElement;
const positions:number[]=[];window.scrollTo=({top}:any)=>{positions.push(top)};
const todo=within(columnNav).getByRole('button',{name:/To do/}),progress=within(columnNav).getByRole('button',{name:/In progress/}),hold=within(columnNav).getByRole('button',{name:/On hold/});
assert.equal(todo.getAttribute('aria-pressed'),'true');
fireEvent.touchStart(board,{touches:[{clientX:300,clientY:300}]});fireEvent.touchEnd(board,{changedTouches:[{clientX:100,clientY:305}]});
assert.equal(progress.getAttribute('aria-pressed'),'true');assert.equal(board.querySelector('[data-status="InProgress"]')?.getAttribute('data-mobile-active'),'true');
fireEvent.touchStart(board,{touches:[{clientX:300,clientY:300}]});fireEvent.touchEnd(board,{changedTouches:[{clientX:290,clientY:100}]});assert.equal(progress.getAttribute('aria-pressed'),'true');
fireEvent.touchStart(board,{touches:[{clientX:300,clientY:300}]});fireEvent.touchStart(board,{touches:[{clientX:300,clientY:300},{clientX:250,clientY:300}]});fireEvent.touchEnd(board,{changedTouches:[{clientX:100,clientY:300}]});assert.equal(progress.getAttribute('aria-pressed'),'true');
fireEvent.click(hold);assert.equal(hold.getAttribute('aria-pressed'),'true');
fireEvent.mouseDown(screen.getByRole('tab',{name:/Closed/}),{button:0,ctrlKey:false});assert.equal(screen.getByRole('button',{name:/Completed/}).getAttribute('aria-pressed'),'true');
fireEvent.mouseDown(screen.getByRole('tab',{name:/Active/}),{button:0,ctrlKey:false});assert.equal(screen.getByRole('button',{name:/To do/}).getAttribute('aria-pressed'),'true');
window.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}} as any);
console.log('PASS mobile swipe, vertical gesture guard, status buttons and view reset');
const boundary=groupTodo([{dueDate:null},{dueDate:'2025-02-28'},{dueDate:'2025-03-01'},{dueDate:'2025-03-02'}],new Date(2025,0,30));assert.equal(boundary.current.length,3);assert.equal(boundary.upcoming[0].dueDate,'2025-03-02');
const calendarDate=(days:number)=>{const now=new Date(),d=new Date(now.getFullYear(),now.getMonth(),now.getDate()+days);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
const due30={...a,id:crypto.randomUUID(),title:'Fictional due at threshold',dueDate:calendarDate(30)};
const due31={...a,id:crypto.randomUUID(),title:'Fictional upcoming first',dueDate:calendarDate(31)};
const future={...a,id:crypto.randomUUID(),title:'Fictional upcoming later',dueDate:calendarDate(240),recurrence:{frequency:'monthly' as const,interval:1,anchorDay:1}};
const overdue={...a,id:crypto.randomUUID(),title:'Fictional overdue',dueDate:calendarDate(-1)};
const holdFuture={...a,id:crypto.randomUUID(),title:'Fictional on hold future',status:'OnHold',dueDate:calendarDate(240)};
records=[future,due31,overdue,a,due30,holdFuture];await mount();
const todoColumn=screen.getByRole('region',{name:'To do tasks'});
assert.deepEqual(within(todoColumn).getAllByRole('button').map(x=>x.querySelector('h4')?.textContent),[overdue.title,a.title,due30.title,due31.title,future.title]);
assert.ok(within(todoColumn).getByRole('heading',{name:'No due date or due within 30 days'}));
assert.ok(within(todoColumn).getByRole('heading',{name:/Upcoming.*more than 30 days away.*2/}));
assert.ok(within(todoColumn).getByText(calendarDate(240)));assert.ok(screen.getByRole('button',{name:/Fictional on hold future/}));
fireEvent.click(within(todoColumn).getByRole('button',{name:/Fictional upcoming first/}));await heading(due31.title);fireEvent.click(screen.getByRole('button',{name:'Close'}));
records=[a,b,trash];await mount();assert.equal(screen.queryByRole('heading',{name:/Upcoming/}),null);
console.log('PASS To Do current/upcoming grouping, 30-day boundary, ordering, status isolation and task navigation');

await mount();const search=screen.getByRole('searchbox',{name:'Search tasks'});fireEvent.change(search,{target:{value:'reference'}});await screen.findByRole('button',{name:/Fictional reference task/},{timeout:2000});assert.equal(screen.queryByRole('button',{name:/Fictional active task/}),null);fireEvent.click(screen.getByRole('button',{name:/Fictional reference task/}));await heading(b.title);fireEvent.click(screen.getByRole('button',{name:'Close'}));await waitFor(()=>assert.equal(screen.queryByRole('dialog'),null));fireEvent.click(screen.getByRole('button',{name:'Clear search'}));assert.ok(screen.getByRole('button',{name:/Fictional active task/}));
fireEvent.change(search,{target:{value:'nothing matches'}});await screen.findByText('No matching tasks.',{},{timeout:2000});fireEvent.click(screen.getByRole('button',{name:'Clear search'}));assert.ok(screen.getByRole('button',{name:/Fictional active task/}));
console.log('PASS search typing, opening, no matches and clearing restores board');
await mount();const searchAgain=screen.getByRole('searchbox',{name:'Search tasks'});fireEvent.change(searchAgain,{target:{value:'Fictional'}});await screen.findByRole('button',{name:'Load more results'},{timeout:2000});fireEvent.click(screen.getByRole('button',{name:'Load more results'}));await screen.findByRole('button',{name:/Fictional reference task/});
holdSearch='active';fireEvent.change(searchAgain,{target:{value:'active'}});await waitFor(()=>assert.ok(releaseSearch),{timeout:2000});fireEvent.change(searchAgain,{target:{value:'reference'}});await screen.findByRole('button',{name:/Fictional reference task/},{timeout:2000});await act(async()=>releaseSearch());assert.equal(screen.queryByRole('button',{name:/Fictional active task/}),null);holdSearch=null;
fireEvent.click(screen.getByRole('button',{name:/Fictional reference task/}));await heading(b.title);fireEvent.click(screen.getByRole('button',{name:'Edit task'}));fireEvent.change(screen.getByLabelText('Title'),{target:{value:'Unsaved search draft'}});fireEvent.change(searchAgain,{target:{value:''}});assert.equal((screen.getByLabelText('Title') as HTMLInputElement).value,'Unsaved search draft');window.confirm=()=>true;fireEvent.click(screen.getByRole('button',{name:'Close'}));
console.log('PASS search pagination, stale response suppression and preservation of unsaved draft');



await mount(taskPath(b.id),false);await heading(b.title);
assert.ok(calls.some(c=>c.name==='get_task'&&c.args.id===b.id));
assert.equal(screen.queryByRole('button',{name:'Edit task'}),null);
fireEvent.click(screen.getByRole('button',{name:'Copy task link'}));await waitFor(()=>assert.equal(copied,'http://localhost'+taskPath(b.id)));
fireEvent.click(screen.getByRole('button',{name:'Close'}));await waitFor(()=>assert.equal(screen.queryByRole('dialog'),null));
assert.equal(window.location.search,'');await waitFor(()=>assert.equal(document.activeElement,screen.getByRole('button',{name:'Refresh tasks'})));
await go(-1);await heading(b.title);await go(1);await waitFor(()=>assert.equal(screen.queryByRole('dialog'),null));
await mount(taskPath(b.id));await heading(b.title); // Reload / another document resolves outside Active.
console.log('PASS direct/reloaded out-of-filter links, read-only copying, close/back/forward and fallback focus');

await mount();const card=screen.getByRole('button',{name:new RegExp(a.title)});card.focus();fireEvent.click(card);await heading(a.title);
assert.equal(window.location.search,'?task='+a.id);
fireEvent.click(screen.getByRole('button',{name:'Edit task'}));fireEvent.change(screen.getByLabelText('Title'),{target:{value:'Unsaved navigation draft'}});
window.confirm=()=>false;const entries=window.history.length;await go(-1);
await waitFor(()=>assert.equal(window.location.search,'?task='+a.id));
assert.equal(window.history.length,entries);assert.equal((screen.getByLabelText('Title') as HTMLTextAreaElement).value,'Unsaved navigation draft');
window.confirm=()=>true;await go(-1);await waitFor(()=>assert.equal(screen.queryByRole('dialog'),null));
await waitFor(()=>assert.equal(document.activeElement,card));await go(1);await heading(a.title);
fireEvent.change(screen.getByLabelText('Add a comment'),{target:{value:'Unsent comment'}});window.confirm=()=>false;await go(-1);await waitFor(()=>assert.equal(window.location.search,'?task='+a.id));
assert.equal((screen.getByLabelText('Add a comment') as HTMLTextAreaElement).value,'Unsent comment');
window.confirm=()=>true;await go(-1);await waitFor(()=>assert.equal(screen.queryByRole('dialog'),null));
console.log('PASS Back cancellation keeps task/comment drafts, URL and history consistent; acceptance restores card focus');

await mount();fireEvent.click(screen.getByRole('button',{name:new RegExp(a.title)}));await heading(a.title);
fireEvent.click(screen.getByRole('button',{name:'Edit task'}));fireEvent.change(screen.getByLabelText('Title'),{target:{value:'Saving task'}});
holdWrite=true;fireEvent.click(screen.getByRole('button',{name:'Save changes'}));await waitFor(()=>assert.ok(releaseWrite));await go(-1);
await waitFor(()=>assert.equal(window.location.search,'?task='+a.id));assert.ok(screen.getByLabelText('Title'));
const unload=new dom.window.Event('beforeunload',{cancelable:true});window.dispatchEvent(unload);assert.equal(unload.defaultPrevented,true);
await act(async()=>releaseWrite());holdWrite=false;await heading('Saving task');
console.log('PASS in-flight mutation blocks history navigation and page unload');

await mount();fireEvent.click(screen.getByRole('button',{name:new RegExp(a.title)}));await heading(a.title);
const beforeDuplicate=window.history.length;
await act(async()=>{await webTools.get('open_task_details').execute({id:a.id})});assert.equal(window.history.length,beforeDuplicate);
await act(async()=>{await webTools.get('open_task_details').execute({id:b.id})});await heading(b.title);assert.equal(window.location.search,'?task='+b.id);
await go(-1);await heading(a.title);await go(1);await heading(b.title);
let releaseBytes:any;const uploadingFile={name:'fictional.txt',type:'text/plain',size:3,lastModified:1,arrayBuffer:()=>new Promise(resolve=>{releaseBytes=()=>resolve(new Uint8Array([1,2,3]).buffer)})};
fireEvent.change(screen.getByLabelText('Upload task files'),{target:{files:[uploadingFile]}});await waitFor(()=>assert.ok(releaseBytes));window.confirm=()=>false;await go(-1);await waitFor(()=>assert.equal(window.location.search,'?task='+b.id));assert.ok(screen.getAllByText('Uploading fictional.txt…').length);
window.confirm=()=>true;await go(-1);await heading(a.title);await act(async()=>releaseBytes());assert.equal(window.location.search,'?task='+a.id);
console.log('PASS task switching, duplicate navigation, Back/Forward and pending-upload cancellation');

holdRead=a.id;await mount(taskPath(a.id));await waitFor(()=>assert.ok(releaseRead));fireEvent.click(screen.getByRole('button',{name:'Close'}));
await act(async()=>releaseRead());await waitFor(()=>assert.equal(screen.queryByRole('dialog'),null));assert.equal(window.location.search,'');holdRead=null;
await mount(taskPath(trash.id));await heading(trash.title);assert.ok(screen.getByText(/This task is in recoverable Trash/));
assert.equal(calls.filter(c=>c.name==='restore_task').length,0);
await mount(taskPath(crypto.randomUUID()));await screen.findByText('Task unavailable. Sign in with an allowed account or return to the board.');assert.equal(screen.queryByRole('button',{name:'Copy task link'}),null);
await mount('/?task=bad');await screen.findByText('Invalid task link. Open a task from the board to copy a valid link.');assert.equal(screen.queryByRole('dialog'),null);
console.log('PASS late reads cannot reopen closed details; archived, missing and malformed links are safe');

await mount();fireEvent.click(screen.getByRole('button',{name:'New task'}));fireEvent.change(await screen.findByLabelText('Title'),{target:{value:'Fictional newly saved task'}});fireEvent.click(screen.getByRole('button',{name:'Save changes'}));await heading('Fictional newly saved task');
await waitFor(()=>assert.equal(window.location.search,'?task='+records.at(-1)!.id));
fireEvent.click(screen.getByRole('button',{name:'Copy task link'}));await waitFor(()=>assert.equal(copied,'http://localhost'+taskPath(records.at(-1)!.id)));
console.log('PASS newly created tasks acquire a copyable stable URL only after saving');
cleanup();
