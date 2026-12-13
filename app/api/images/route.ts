import {isSvgAttachment,rasterContentType} from '../../../lib/attachment-preview';
import { getBoardPrincipal, authFailure } from '../../authentication';
import { AuthError, requirePermission, type AuthPrincipal } from '../../../lib/auth';
import { database, imageStorage } from '../../../lib/db';
import { BoardService, AppError } from '../../../lib/service';
import { execute } from '../../../lib/operations';
import { base64 } from '../../../lib/safety';
import { boundedBytes, IMAGE_LIMIT } from '../../../lib/image';

export const dynamic = 'force-dynamic';
const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer' };

async function authenticated(request: Request, permission: 'read' | 'write'): Promise<AuthPrincipal> {
  const principal = await getBoardPrincipal(request);
  if (!principal) throw new AuthError(401, 'sign_in_required', 'Sign in to access images');
  requirePermission(principal, permission);
  const origin = request.headers.get('origin');
  if ((origin && origin !== new URL(request.url).origin) || (principal.kind === 'browser' && request.headers.get('sec-fetch-site') === 'cross-site')) {
    throw new AuthError(403, 'origin_mismatch', 'Request origin is not allowed');
  }
  if (permission === 'write' && principal.kind === 'browser' && origin !== new URL(request.url).origin) {
    throw new AuthError(403, 'origin_mismatch', 'Upload origin is not allowed');
  }
  return principal;
}

function failure(request: Request, error: unknown): Response {
  const response = authFailure(request, error);
  for (const [name, value] of Object.entries(privateHeaders)) response.headers.set(name, value);
  return response;
}

export async function GET(request: Request) {
  try {
    const principal = await authenticated(request, 'read');
    const service = new BoardService(database(), principal.ownerId, imageStorage());
    const id = new URL(request.url).searchParams.get('id') || '';
    const { metadata, object } = await service.activity.image(id);
    if(new URL(request.url).searchParams.get('preview')==='1') {
      // SVG remains an <img> resource, never markup inserted into the app. The
      // sandbox and CSP also protect someone navigating directly to this URL.
      if(isSvgAttachment(metadata)) {
        return new Response(object.body,{headers:{...privateHeaders,'Content-Type':'image/svg+xml','Content-Length':String(metadata.size),'Content-Disposition':'inline','Content-Security-Policy':"sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"}});
      }
      await object.body.cancel();
      const prefix=await service.activity.image(id,{offset:0,length:Math.min(32,metadata.size)});
      const contentType=rasterContentType(new Uint8Array(await prefix.object.arrayBuffer()));
      if(!contentType)throw new AppError(415,'preview_unavailable','This file is available as a download');
      const fresh=await service.activity.image(id);
      return new Response(fresh.object.body,{headers:{...privateHeaders,'Content-Type':contentType,'Content-Length':String(metadata.size),'Content-Disposition':'inline','Content-Security-Policy':"sandbox; default-src 'none'"}});
    }
    return new Response(object.body, { headers: { ...privateHeaders, 'Content-Type': metadata.contentType, 'Content-Length': String(metadata.size), 'Content-Disposition': metadata.contentType==='image/png'?'inline; filename="task-image.png"':`attachment; filename="attachment"; filename*=UTF-8''${encodeURIComponent(metadata.filename)}`, 'Content-Security-Policy': "sandbox; default-src 'none'" } });
  } catch (error) { return failure(request, error); }
}

export async function POST(request: Request) {
  try {
    const principal = await authenticated(request, 'write');
    if (request.headers.get('content-type') !== 'image/png' || !request.body) throw new AppError(400, 'invalid_image', 'Upload a normalized PNG image');
    const bytes = await boundedBytes(request.body, IMAGE_LIMIT);
    let filename: string;
    try { filename = decodeURIComponent(request.headers.get('x-file-name') || 'image.png'); }
    catch { throw new AppError(400, 'invalid_image', 'Image filename is not valid'); }
    const service = new BoardService(database(), principal.ownerId, imageStorage());
    const result = await execute(service,'upload_attachment',{taskId:request.headers.get('x-task-id')||'',requestKey:request.headers.get('x-upload-key')||'',filename,contentType:'image/png',dataBase64:base64(bytes)});
    return Response.json(result, { headers: privateHeaders });
  } catch (error) { return failure(request, error); }
}

async function unsupported(request: Request) {
  try {
    await authenticated(request, 'read');
    return new Response(null, { status: 405, headers: { ...privateHeaders, Allow: 'GET, POST' } });
  } catch (error) { return failure(request, error); }
}
export const HEAD = unsupported;
export const PUT = unsupported;
export const PATCH = unsupported;
export const DELETE = unsupported;
export const OPTIONS = unsupported;
