import type {Task} from './model';

const DAY=86_400_000;
const formatters=new Map<string,Intl.DateTimeFormat>();
const partsCache=new Map<string,{y:number,m:number,d:number,h:number,min:number}>();
const instantCache=new Map<string,number>();

function formatter(zone:string):Intl.DateTimeFormat {
 let value=formatters.get(zone);
 if(!value){
  value=new Intl.DateTimeFormat('en-US-u-ca-gregory',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  formatters.set(zone,value);
 }
 return value;
}

function localParts(instant:number,zone:string){
 const key=zone+'@'+instant;
 const saved=partsCache.get(key);
 if(saved)return saved;
 const parts=Object.fromEntries(formatter(zone).formatToParts(new Date(instant)).map(p=>[p.type,p.value]));
 const result={y:Number(parts.year),m:Number(parts.month),d:Number(parts.day),h:Number(parts.hour),min:Number(parts.minute)};
 if(partsCache.size>=4096)partsCache.clear();
 partsCache.set(key,result);
 return result;
}

function localStamp(p:{y:number,m:number,d:number,h:number,min:number}){
 return Date.UTC(p.y,p.m-1,p.d,p.h,p.min);
}

function offsetAt(instant:number,zone:string){return localStamp(localParts(instant,zone))-instant;}

// Resolve a local wall time to its first matching instant. A fall-back fold
// chooses the earlier instant; a spring-forward gap shifts by the gap size,
// preserving the requested minute (02:30 becomes 03:30 in Toronto).
export function localInstant(date:string,time:string,zone:string):number {
 const key=zone+'@'+date+'T'+time;
 const saved=instantCache.get(key);
 if(saved!==undefined)return saved;
 const [y,m,d]=date.split('-').map(Number),[h,min]=time.split(':').map(Number);
 const target=Date.UTC(y,m-1,d,h,min);
 const offsets=new Set([-2*DAY,0,2*DAY].map(delta=>offsetAt(target+delta,zone)));
 const options=[...offsets].map(offset=>target-offset).sort((a,b)=>a-b);
 const exact=options.filter(instant=>localStamp(localParts(instant,zone))===target);
 if(exact.length){if(instantCache.size>=4096)instantCache.clear();instantCache.set(key,exact[0]);return exact[0];}
 const later=options.map(instant=>({instant,wall:localStamp(localParts(instant,zone))})).filter(x=>x.wall>target).sort((a,b)=>a.wall-b.wall||a.instant-b.instant);
 if(!later.length)throw new Error('Local due time could not be resolved');
 if(instantCache.size>=4096)instantCache.clear();
 instantCache.set(key,later[0].instant);
 return later[0].instant;
}

function isoDate(instant:number){return new Date(instant).toISOString().slice(0,10);}
function dayNumber(date:string){return Date.parse(date+'T00:00:00.000Z')/DAY;}
function monthDate(anchor:string,anchorDay:number,months:number){
 const [y,m]=anchor.split('-').map(Number);
 const first=new Date(Date.UTC(y,m-1+months,1));
 const last=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
 return isoDate(Date.UTC(first.getUTCFullYear(),first.getUTCMonth(),Math.min(anchorDay,last)));
}

export function localDate(instant:number,zone:string):string {
 const p=localParts(instant,zone);
 return isoDate(Date.UTC(p.y,p.m-1,p.d));
}

export function addCalendarDays(date:string,days:number):string {
 return isoDate((dayNumber(date)+days)*DAY);
}

export function nextDueDate(task:Task,fromDate:string):string|null {
 if(!task.dueDate)return null;
 const anchor=task.dueDate,rule=task.recurrence;
 if(!rule)return anchor>=fromDate?anchor:null;
 if(rule.frequency==='daily'||rule.frequency==='weekly'){
  const step=rule.interval*(rule.frequency==='weekly'?7:1);
  const index=Math.max(0,Math.ceil((dayNumber(fromDate)-dayNumber(anchor))/step));
  return addCalendarDays(anchor,index*step);
 }
 const [ay,am]=anchor.split('-').map(Number),[fy,fm]=fromDate.split('-').map(Number);
 let index=Math.max(0,Math.floor(((fy-ay)*12+fm-am)/rule.interval));
 let date=monthDate(anchor,rule.anchorDay,index*rule.interval);
 if(date<fromDate)date=monthDate(anchor,rule.anchorDay,(++index)*rule.interval);
 return date;
}

export function previousDueDate(task:Task,beforeDate:string):string|null {
 if(!task.dueDate)return null;
 const anchor=task.dueDate,rule=task.recurrence;
 if(!rule)return anchor<beforeDate?anchor:null;
 if(rule.frequency==='daily'||rule.frequency==='weekly'){
  const step=rule.interval*(rule.frequency==='weekly'?7:1);
  const index=Math.floor((dayNumber(beforeDate)-dayNumber(anchor)-1)/step);
  return index<0?null:addCalendarDays(anchor,index*step);
 }
 const [ay,am]=anchor.split('-').map(Number),[fy,fm]=beforeDate.split('-').map(Number);
 let index=Math.floor(((fy-ay)*12+fm-am)/rule.interval);
 if(index<0)return null;
 let date=monthDate(anchor,rule.anchorDay,index*rule.interval);
 if(date>=beforeDate){index--;if(index<0)return null;date=monthDate(anchor,rule.anchorDay,index*rule.interval);}
 return date;
}

// The task's due date is the recurrence anchor. This calculation never waits
// for Complete, so an InProgress daily task yields tomorrow's occurrence too.
export function nextDueInstant(task:Task,from:number):number|null {
 if(!task.dueDate||!task.dueTime||!task.timezone)return null;
 const zone=task.timezone,rule=task.recurrence;
 if(!rule){const once=localInstant(task.dueDate,task.dueTime,zone);return once>=from?once:null;}
 const local=localParts(from,zone);
 const localDay=isoDate(Date.UTC(local.y,local.m-1,local.d));
 let index:number,date:string;
 if(rule.frequency==='daily'||rule.frequency==='weekly'){
  const step=rule.interval*(rule.frequency==='weekly'?7:1);
  index=Math.max(0,Math.floor((dayNumber(localDay)-dayNumber(task.dueDate))/step));
  date=isoDate((dayNumber(task.dueDate)+index*step)*DAY);
  let due=localInstant(date,task.dueTime,zone);
  if(due<from){date=isoDate((dayNumber(task.dueDate)+(index+1)*step)*DAY);due=localInstant(date,task.dueTime,zone);}
  return due;
 }
 const [ay,am]=task.dueDate.split('-').map(Number);
 index=Math.max(0,Math.floor(((local.y-ay)*12+local.m-am)/rule.interval));
 date=monthDate(task.dueDate,rule.anchorDay,index*rule.interval);
 let due=localInstant(date,task.dueTime,zone);
 if(due<from){date=monthDate(task.dueDate,rule.anchorDay,(index+1)*rule.interval);due=localInstant(date,task.dueTime,zone);}
 return due;
}

// One predecessor per task is enough for a sweep to notice an old one-off or
// a missed recurring occurrence without expanding years of missed history.
export function previousDueInstant(task:Task,before:number):number|null {
 if(!task.dueDate||!task.dueTime||!task.timezone)return null;
 const zone=task.timezone,rule=task.recurrence;
 if(!rule){const once=localInstant(task.dueDate,task.dueTime,zone);return once<before?once:null;}
 const local=localParts(before,zone);
 const localDay=isoDate(Date.UTC(local.y,local.m-1,local.d));
 let index:number,date:string;
 if(rule.frequency==='daily'||rule.frequency==='weekly'){
  const step=rule.interval*(rule.frequency==='weekly'?7:1);
  index=Math.floor((dayNumber(localDay)-dayNumber(task.dueDate))/step);
  if(index<0)return null;
  date=isoDate((dayNumber(task.dueDate)+index*step)*DAY);
  let due=localInstant(date,task.dueTime,zone);
  if(due>=before){index--;if(index<0)return null;date=isoDate((dayNumber(task.dueDate)+index*step)*DAY);due=localInstant(date,task.dueTime,zone);}
  return due;
 }
 const [ay,am]=task.dueDate.split('-').map(Number);
 index=Math.floor(((local.y-ay)*12+local.m-am)/rule.interval);
 if(index<0)return null;
 date=monthDate(task.dueDate,rule.anchorDay,index*rule.interval);
 let due=localInstant(date,task.dueTime,zone);
 if(due>=before){index--;if(index<0)return null;date=monthDate(task.dueDate,rule.anchorDay,index*rule.interval);due=localInstant(date,task.dueTime,zone);}
 return due;
}

export function dueEligible(task:Task):boolean {
 return !task.archived&&!task.sample&&!['Completed','Canceled','Reference'].includes(task.status)
  && !!task.dueDate&&!!task.dueTime&&!!task.timezone;
}

export function dateEligible(task:Task):boolean {
 return !task.archived&&!task.sample&&!['Completed','Canceled','Reference'].includes(task.status)
  && !!task.dueDate&&!task.dueTime;
}
