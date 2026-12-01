import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,readdir} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
const {build}=createRequire(import.meta.resolve('wrangler/package.json'))('esbuild');
test('synthetic phone grant creation, authentication and revocation work with workerd and D1',async t=>{
 const source=`import {PhoneGrants} from './lib/phone-grants';const config={policy:{owners:[{ownerId:'fictional-owner',identities:[{provider:'google',email:'fixture@example.test',providerId:'fixture-provider',workosUserId:'user_fixture'}]}],clients:[],version:1}};const principal={ownerId:'fictional-owner',workosUserId:'user_fixture'};export default {async fetch(req,env){try{const x=await req.json(),store=new PhoneGrants(env.DB);if(x.action==='create')return Response.json(await store.create(principal,config,x.scope));if(x.action==='revoke'){await store.revoke(principal.ownerId,x.id);return Response.json({revoked:true})}const p=await store.authenticate('Bearer '+x.token,config);return Response.json({owner:p.ownerId,canWrite:p.canWrite,scope:p.phoneScope})}catch(e){return Response.json({error:e.code},{status:e.status||500})}}}`;
 const bundle=await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'browser',external:['node:crypto'],logLevel:'silent'});
 const mf=new Miniflare({modules:[{type:'ESModule',path:'worker.js',contents:bundle.outputFiles[0].text}],compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],d1Databases:['DB']});t.after(()=>mf.dispose());
 const db=await mf.getD1Database('DB');for(const f of (await readdir('drizzle')).filter(f=>f.endsWith('.sql')).sort())for(const sql of (await readFile('drizzle/'+f,'utf8')).split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))await db.prepare(sql).run();
 const send=body=>mf.dispatchFetch('http://localhost/',{method:'POST',body:JSON.stringify(body)});
 const created=await (await send({action:'create'})).json();assert.match(created.token,/^tbp_[A-Za-z0-9_-]{43}$/);const p=await (await send({action:'auth',token:created.token})).json();assert.equal(p.owner,'fictional-owner');assert.equal(p.canWrite,false);assert.equal(p.scope,'read');const full=await (await send({action:'create',scope:'full'})).json();const fp=await (await send({action:'auth',token:full.token})).json();assert.equal(fp.canWrite,true);assert.equal(fp.scope,'full');
 assert.equal((await send({action:'revoke',id:created.id})).status,200);const denied=await send({action:'auth',token:created.token});assert.equal(denied.status,401);assert.equal((await denied.json()).error,'invalid_token');
});

test('legacy phone grants retain read-only scope through the additive migration',async t=>{
 const {DatabaseSync}=await import('node:sqlite');const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 const files=(await readdir('drizzle')).filter(f=>f.endsWith('.sql')).sort();for(const file of files.filter(f=>!f.startsWith('0006_')))sql.exec(await readFile('drizzle/'+file,'utf8'));
 sql.prepare('INSERT INTO phone_grants(id,owner,actor,token_hash,identity_hash,created_at,expires_at) VALUES(?,?,?,?,?,?,?)').run('fixture-id','fixture-owner','user_fixture','fixture-hash','fixture-binding',1,2000000000);
 sql.exec(await readFile('drizzle/0006_phone_scope.sql','utf8'));assert.equal(sql.prepare('SELECT scope FROM phone_grants WHERE id=?').get('fixture-id').scope,'read');
});
