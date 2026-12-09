import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile, mkdtemp, rm, copyFile, rename, cp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

const root=fileURLToPath(new URL('../',import.meta.url));
const hash=b=>createHash('sha256').update(b).digest('hex');
const runtime={
  'transformers.min.js':'13746ae88695b62e431fc5ebe3beb10a080d2081406047670639ce8c10a9ba25',
  'ort-wasm-simd-threaded.jsep.mjs':'08fb86ec433c78bfb032c5d84a68b8e8e5a8d81268fa39e24314179a5767a5b9',
  'ort-wasm-simd-threaded.jsep.wasm':'c46655e8a94afc45338d4cb2b840475f88e5012d524509916e505079c00bfa39',
  'TRANSFORMERS-LICENSE.txt':'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'
};
async function verified(path, digest) {
  try {return hash(await readFile(path))===digest;} catch {return false;}
}
async function fetchVerified(url,expected) {
  let last;
  for(let attempt=0;attempt<3;attempt++){
    try {
      const res=await fetch(url,{signal:AbortSignal.timeout(180000)});
      if(!res.ok) throw new Error('HTTP '+res.status);
      const bytes=Buffer.from(await res.arrayBuffer());
      if(hash(bytes)!==expected) throw new Error('Unexpected SHA-256');
      return bytes;
    } catch(error){last=error; }
  }
  throw new Error('Download failed for '+url,{cause:last});
}
const dir=resolve(root,'public/vendor/ml');
await mkdir(dir,{recursive:true});
if(!(await Promise.all(Object.entries(runtime).map(([p,d])=>verified(join(dir,p),d)))).every(Boolean)){
  const temp=await mkdtemp(join(tmpdir(),'audio-intelligence-runtime-'));
  try{
    const archive=join(temp,'runtime.tgz');
    await writeFile(archive,await fetchVerified('https://registry.npmjs.org/@huggingface/transformers/-/transformers-3.7.6.tgz','0b03136a48827faf23397821e313694cf6f28863f749f85a1a67cfb8086de9dd'));
    for(const [name,digest] of Object.entries(runtime)){
      const path=name.endsWith('.txt')?'package/LICENSE':'package/dist/'+name;
      execFileSync('tar',['-xf',archive,'-C',temp,path]);
      if(!await verified(join(temp,path),digest)) throw Error('Unexpected runtime file: '+name);
      await copyFile(join(temp,path),join(dir,name));
    }
  }finally{await rm(temp,{force:true,recursive:true});}
}
await cp(resolve(root,'docs/model-licenses'),join(dir,'licenses'),{recursive:true});
const models=JSON.parse(await readFile(resolve(root,'src/ml/models.json'),'utf8'));
for(const model of models){
  for(const file of model.files){
    const path=resolve(root,'public/model-mirror',model.version,file.path);
    if(await verified(path,file.sha256)) continue;
    console.log('Preparing '+model.id+' / '+file.path);
    const bytes=await fetchVerified('https://huggingface.co/'+model.repo+'/resolve/'+model.version+'/'+file.path,file.sha256);
    await mkdir(dirname(path),{recursive:true});
    await writeFile(path+'.partial',bytes);
    await rename(path+'.partial',path);
  }
}
console.log('Local runtime and pinned model mirror verified.');
