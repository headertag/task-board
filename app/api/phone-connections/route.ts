import {getBoardPrincipal,authFailure,authBindings} from '../../authentication';
import {AuthError,requirePermission,readAuthConfig} from '../../../lib/auth';
import {database} from '../../../lib/db';
import {PhoneGrants} from '../../../lib/phone-grants';
import {boundedBytes} from '../../../lib/image';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
async function owner(request:Request,write=false){
 const p=await getBoardPrincipal(request);if(!p)throw new AuthError(401,'sign_in_required','Sign in first');
 if(p.kind!=='browser'||!p.canManageAccess)throw new AuthError(403,'access_management_denied','Only the board owner can manage phone connections');
 requirePermission(p,write?'write':'read');const origin=request.headers.get('origin');
 if(write?origin!==new URL(request.url).origin:!!origin&&origin!==new URL(request.url).origin||request.headers.get('sec-fetch-site')==='cross-site')throw new AuthError(403,'origin_mismatch','Request origin is not allowed');return p;
}
export async function GET(request:Request){try{const p=await owner(request);return Response.json({connections:await new PhoneGrants(database()).list(p.ownerId)},{headers})}catch(e){return authFailure(request,e)}}
export async function POST(request:Request){try{const p=await owner(request,false);if(request.headers.get('origin')!==new URL(request.url).origin)throw new AuthError(403,'origin_mismatch','Request origin is not allowed');if(request.headers.get('content-type')?.split(';')[0]!=='application/json')throw new AuthError(415,'invalid_input','Send JSON');if(!request.body)throw new AuthError(400,'invalid_input','Invalid request');const text=new TextDecoder('utf-8',{fatal:true}).decode(await boundedBytes(request.body,1024));let input:any;try{input=JSON.parse(text)}catch{throw new AuthError(400,'invalid_input','Invalid JSON')};const store=new PhoneGrants(database());if(input?.action==='create'&&Object.keys(input).every(k=>k==='action'||k==='scope')&&(input.scope===undefined||input.scope==='read'||input.scope==='full')){requirePermission(p,'write');return Response.json(await store.create(p,readAuthConfig(authBindings()),input.scope??'read'),{headers})}if(input?.action==='revoke'&&Object.keys(input).length===2&&typeof input.id==='string'){await store.revoke(p.ownerId,input.id);return Response.json({revoked:true},{headers})}throw new AuthError(400,'invalid_input','Invalid action')}catch(e){return authFailure(request,e)}}
