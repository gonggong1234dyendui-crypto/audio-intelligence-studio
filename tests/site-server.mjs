import http from 'node:http';
import { stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { resolve, sep, extname } from 'node:path';

// Serve a production build under a Pages-style subpath with ordinary static headers.
export async function serveBuild(port=0) {
  const base='/audio-intelligence-studio/';
  const root=resolve('dist');
  const types={'.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.html':'text/html','.css':'text/css','.webp':'image/webp','.svg':'image/svg+xml','.wav':'audio/wav','.json':'application/json'};
  const server=http.createServer(async (req,res)=>{
    try {
      const url=new URL(req.url,'http://127.0.0.1');
      if(!url.pathname.startsWith(base)||!['GET','HEAD'].includes(req.method)) {res.writeHead(404).end();return;}
      const path=resolve(root,decodeURIComponent(url.pathname.slice(base.length)||'index.html'));
      if(!path.startsWith(root+sep)) {res.writeHead(404).end();return;}
      const file=await stat(path);
      if(!file.isFile()) {res.writeHead(404).end();return;}
      res.writeHead(200,{'Content-Type':types[extname(path)]||'application/octet-stream','Content-Length':file.size});
      if(req.method==='HEAD') res.end();
      else createReadStream(path).on('error',()=>res.destroy()).pipe(res);
    }catch {res.writeHead(404).end();}
  });
  await new Promise((ok,bad)=>server.once('error',bad).listen(port,'127.0.0.1',ok));
  return {url:'http://127.0.0.1:'+server.address().port+base,close:()=>new Promise(ok=>server.close(ok))};
}
if(process.argv.includes('--serve')) {
  const instance=await serveBuild(Number(process.env.PORT)||43178);
  console.log(instance.url);
}
