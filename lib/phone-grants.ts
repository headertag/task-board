import {AppError} from './errors';
import {hash,stable} from './safety';
import type {AuthConfig,AuthPrincipal} from './auth';
const lifetime=90*24*60*60;
const tokenPattern=/^tbp_[A-Za-z0-9_-]{43}$/;
const now=()=>Math.floor(Date.now()/1000);
async function binding(config:AuthConfig,owner:string,actor:string){const identities=config.policy.owners.find(o=>o.ownerId===owner)?.identities.filter(i=>i.provider==='google'&&i.providerId&&i.workosUserId===actor&&i.email)||[];if(!identities.length)return null;return hash(stable(identities))}
export type PhoneScope='read'|'full';
export type PhonePrincipal=AuthPrincipal&{phoneScope:PhoneScope};
export const phoneTools=new Set(['list_tasks','get_task']);
export class PhoneGrants {
 constructor(private db:D1Database){}
 async create(principal:AuthPrincipal,config:AuthConfig,scope:PhoneScope='read'){
  if(scope!=='read'&&scope!=='full')throw new AppError(400,'invalid_input','Choose read-only or full MCP access');
  const identityHash=await binding(config,principal.ownerId,principal.workosUserId);if(!identityHash)throw new AppError(403,'access_management_denied','Only the board owner can create phone connections');
  const bytes=crypto.getRandomValues(new Uint8Array(32));const token='tbp_'+btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
  const id=crypto.randomUUID(),created=now(),expires=created+lifetime,digest=await hash(token);
  const result=await this.db.prepare('INSERT INTO phone_grants(id,owner,actor,token_hash,identity_hash,created_at,expires_at,scope) SELECT ?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM phone_grants WHERE owner=? AND revoked_at IS NULL AND expires_at>?)<20').bind(id,principal.ownerId,principal.workosUserId,digest,identityHash,created,expires,scope,principal.ownerId,created).run();
  if(result.meta.changes!==1)throw new AppError(409,'phone_limit','Revoke an existing phone connection before creating another');
  return {id,token,scope,createdAt:created,expiresAt:expires};
 }
 async list(owner:string){const rows=await this.db.prepare('SELECT id,scope,created_at,expires_at,revoked_at FROM phone_grants WHERE owner=? AND revoked_at IS NULL AND expires_at>? ORDER BY created_at DESC LIMIT 20').bind(owner,now()).all<any>();return rows.results.map(r=>({id:r.id,scope:r.scope,createdAt:r.created_at,expiresAt:r.expires_at,revokedAt:r.revoked_at}))}
 async revoke(owner:string,id:string){if(!/^[0-9a-f-]{36}$/i.test(id))throw new AppError(400,'invalid_connection','Invalid connection');const result=await this.db.prepare('UPDATE phone_grants SET revoked_at=? WHERE owner=? AND id=? AND revoked_at IS NULL').bind(now(),owner,id).run();if(result.meta.changes!==1)throw new AppError(404,'not_found','Connection not found or already revoked')}
 async authenticate(authorization:string|null,config:AuthConfig):Promise<PhonePrincipal|null>{
  if(!authorization?.startsWith('Bearer tbp_'))return null;
  const token=authorization.slice(7);if(!tokenPattern.test(token))throw new AppError(401,'invalid_token','Invalid or expired phone connection');
  const row=await this.db.prepare('SELECT owner,actor,identity_hash,scope,expires_at,revoked_at FROM phone_grants WHERE token_hash=?').bind(await hash(token)).first<any>();
  if(!row||!['read','full'].includes(row.scope)||row.revoked_at!==null||row.expires_at<=now()||!row.identity_hash||await binding(config,row.owner,row.actor)!==row.identity_hash)throw new AppError(401,'invalid_token','Invalid or expired phone connection');
  return {ownerId:row.owner,userId:row.owner,workosUserId:row.actor,email:'',displayName:'Phone connection',kind:'connect',canWrite:row.scope==='full',canManageAccess:false,scopes:[],phoneScope:row.scope};
 }
}
