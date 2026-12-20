import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { createGzip } from 'node:zlib';
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, sep, extname } from 'node:path';

const root = fileURLToPath(new URL('../site/', import.meta.url)).replace(/[\\/]$/, '');
const port = Number(process.env.NRSC_PORT || 8080);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.glb': 'model/gltf-binary',
  '.webp': 'image/webp', '.json': 'application/json'
};

const server = createServer(async (request, response) => {
  try {
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
    if (!file.startsWith(root + sep)) {
      response.writeHead(403).end();
      return;
    }
    const { size, mode, mtimeMs } = await stat(file);
    if ((mode & 0o170000) !== 0o100000) {
      response.writeHead(404).end();
      return;
    }
    const ext=extname(file);
    const text=['.js','.css','.html','.json'].includes(ext);
    const gzip=text && /\bgzip\b/.test(request.headers['accept-encoding']||'');
    const immutable=/[.][a-f0-9]{16}[.](bin|webp)$/.test(file);
    const etag='W/"'+size+'-'+Math.trunc(mtimeMs)+'"';
    const headers={
      'Content-Type':types[ext]||'application/octet-stream',
      'X-Content-Type-Options':'nosniff',
      'Cache-Control':immutable?'public, max-age=31536000, immutable':'no-cache',
      'ETag':etag
    };
    if(text) headers.Vary='Accept-Encoding';
    if(request.headers['if-none-match']===etag) {
      response.writeHead(304,headers).end();
      return;
    }
    if(gzip) headers['Content-Encoding']='gzip';
    else headers['Content-Length']=size;
    response.writeHead(200,headers);
    if(request.method==='HEAD') return response.end();
    const stream=createReadStream(file).on('error',()=>response.destroy());
    if(gzip) stream.pipe(createGzip({level:5})).on('error',()=>response.destroy()).pipe(response);
    else stream.pipe(response);
  } catch (error) {
    response.writeHead(error instanceof URIError ? 400 : 404).end();
  }
});

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE'
    ? `Port ${port} is in use. Set NRSC_PORT to another port and run again.`
    : error.message);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => console.log(`Outreach Grounds — http://127.0.0.1:${port}`));
