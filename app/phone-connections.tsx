'use client';
import {useEffect,useRef,useState} from 'react';
type PhoneScope='read'|'full';
type Connection={id:string,scope:PhoneScope,createdAt:number,expiresAt:number};
async function request(action?:{action:'create',scope:PhoneScope}|{action:'revoke',id:string}){
 const response=await fetch('/api/phone-connections',{method:action?'POST':'GET',credentials:'same-origin',...(action?{headers:{'Content-Type':'application/json'},body:JSON.stringify(action)}:{})});
 const data:any=await response.json();if(!response.ok)throw new Error(data.message||'Phone access could not be updated');return data;
}
export function PhoneConnections({open,canWrite}:{open:boolean,canWrite:boolean}){
 const [scope,setScope]=useState<PhoneScope>('read');
 const [connections,setConnections]=useState<Connection[]>([]),[token,setToken]=useState<{id:string,value:string}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const epoch=useRef(0),pending=useRef(false);
 async function refresh(current:number){const data=await request();if(!Array.isArray(data.connections))throw new Error('Could not load phone connections');if(current===epoch.current)setConnections(data.connections)}
 useEffect(()=>{const current=++epoch.current;setToken(null);setScope('read');setError('');setBusy(false);if(open)void refresh(current).catch(e=>{if(current===epoch.current)setError(e.message)});return()=>{epoch.current++}},[open]);
 async function create(){if(pending.current)return;const current=epoch.current;pending.current=true;setBusy(true);setError('');try{const data=await request({action:'create',scope});if(current===epoch.current){setToken({id:data.id,value:data.token});await refresh(current)}}catch(e){if(current===epoch.current)setError((e as Error).message)}finally{pending.current=false;if(current===epoch.current)setBusy(false)}}
 async function copy(){try{await navigator.clipboard.writeText(token!.value)}catch{setError('Copy failed. Select and copy the phone key manually.')}}
 async function revoke(id:string){if(pending.current)return;const current=epoch.current;pending.current=true;setBusy(true);setError('');try{await request({action:'revoke',id});if(current===epoch.current){setToken(old=>old?.id===id?null:old);await refresh(current)}}catch(e){if(current===epoch.current)setError((e as Error).message)}finally{pending.current=false;if(current===epoch.current)setBusy(false)}}
 return <section className="phone-connections"><h3>Phone connections</h3><p className="help">Phone keys expire after 90 days and can be revoked individually. Full MCP can read or export all board data, including backups and attachments, and create, edit, import, complete, restore or archive records. Create it only for a device you trust.</p><label className="field"><span>Phone key access</span><select value={scope} disabled={busy||!canWrite} onChange={e=>setScope(e.target.value as PhoneScope)}><option value="read">Read only: list and get tasks</option><option value="full">Full MCP: read and write board data</option></select></label>
 <button type="button" className="secondary" disabled={busy||!canWrite} onClick={()=>void create()}>Create phone key</button>
 {token&&<div role="status"><p className="help">Copy this key into the phone bridge now. It will not be shown again after you close this window.</p><label className="field"><span>Phone key</span><input value={token.value} readOnly autoComplete="off"/></label><button type="button" className="secondary" onClick={()=>void copy()}>Copy key</button></div>}
 {error&&<p className="error" role="alert">{error}</p>}
 <ul className="access-members">{connections.map(c=><li key={c.id}><div className="access-member-summary"><strong>{c.scope==='full'?'Full MCP':'Read only'} · {c.id.slice(0,8)}</strong><small>Created {new Date(c.createdAt*1000).toLocaleString()} · Expires {new Date(c.expiresAt*1000).toLocaleDateString()}</small></div><button type="button" className="secondary" aria-label={`Revoke phone connection ${c.id.slice(0,8)}`} disabled={busy} onClick={()=>void revoke(c.id)}>Revoke</button></li>)}</ul></section>;
}
