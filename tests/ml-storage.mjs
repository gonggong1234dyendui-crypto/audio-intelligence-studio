/** Runs inside an isolated browser profile. Fault injection affects only the test tab. */
export async function storageChecks(){
  const results=[];
  const {manager,models}=ml;
  const id='segmentation', model=models.find(m=>m.id===id);
  const req=window.fetch.bind(window), root=new URL('./',document.baseURI);
  const cache=await caches.open('audio-intelligence-models:'+root.pathname);
  const key=f=>new URL('model-mirror/'+model.version+'/'+f.path,root).href;
  const test=async(name,fn)=>{
    try{const value=await fn();if(value!==true)throw Error('Unexpected result: '+JSON.stringify(value));results.push({test:name,passed:true});}
    catch(e){results.push({test:name,error:e.message});}
    finally{window.fetch=req;}
  };
  await test('Both sources unavailable',async()=>{
    window.fetch=async()=>new Response(null,{status:503});
    await manager.install(id).catch(()=>{});
    return manager.state(id).status==='Failed' && !manager.state(id).installed;
  });
  await test('Actual Hugging Face CORS failover',async()=>{
    window.fetch=async(url,opts)=>String(url).startsWith(root.origin)?new Response(null,{status:503}):req(url,opts);
    await manager.install(id);
    return manager.state(id).installed && manager.state(id).source==='Hugging Face';
  });
  await test('Reuse with all fetches disabled',async()=>{
    window.fetch=async()=>{throw Error('A cached model made a network request.');};
    await manager.install(id);
    return manager.state(id).installed;
  });
  await test('Cache detection in a new manager',async()=>{
    const fresh=new manager.constructor(root);await fresh.init();
    return fresh.state(id).installed && fresh.state(id).downloaded===model.bytes;
  });
  await test('Same-length corrupt model with preserved header detected and repaired',async()=>{
    const f=model.files[0], response=await cache.match(key(f)), data=new Uint8Array(await response.arrayBuffer());
    data[0]^=0xff;
    await cache.put(key(f),new Response(data,{headers:response.headers}));
    let requests=0;window.fetch=(...args)=>{requests++;return req(...args);};
    await manager.install(id);
    const digest=await crypto.subtle.digest('SHA-256',await(await cache.match(key(f))).arrayBuffer());
    return requests===1 && Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')===f.sha256;
  });
  await test('Delete installed model',async()=>{
    await manager.remove(id);return !manager.state(id).installed && !(await cache.match(key(model.files[0])));
  });
  await test('Insufficient allocated quota',async()=>{
    const descriptor=Object.getOwnPropertyDescriptor(navigator.storage,'estimate');
    Object.defineProperty(navigator.storage,'estimate',{configurable:true,value:async()=>({quota:100,usage:99})});
    try{await manager.install(id).catch(()=>{});return manager.state(id).error.includes('Insufficient');}
    finally{if(descriptor)Object.defineProperty(navigator.storage,'estimate',descriptor);else delete navigator.storage.estimate;}
  });
  await test('Pause in transfer, then resume using byte range',async()=>{
    // Slow the first ONNX response to make cancellation timing reproducible.
    let sent=false,rangeSeen=false;
    const weight=model.files.at(-1);
    window.fetch=async(url,opts)=>{
      if(!String(url).endsWith('.onnx'))return req(url,opts);
      const bytes=new Uint8Array(await(await req(url)).arrayBuffer());
      if(opts.headers?.Range){
        rangeSeen=true;
        const start=Number(opts.headers.Range.match(/\d+/)[0]);
        return new Response(bytes.slice(start),{status:206,headers:{'Content-Range':'bytes '+start+'-'+(bytes.length-1)+'/'+bytes.length}});
      }
      const stream=new ReadableStream({start(controller){
        controller.enqueue(bytes.subarray(0,32768));
        setTimeout(()=>{
          manager.pause(id);sent=true;
          controller.error(new DOMException('Aborted','AbortError'));
        },15);
      }});
      return new Response(stream);
    };
    await manager.install(id);
    if(!sent||manager.state(id).status!=='Paused')return false;
    await manager.install(id);
    return rangeSeen && manager.state(id).installed && !!(await cache.match(key(weight)));
  });
  await test('Changed revision can be recognized and replaced',async()=>{
    await manager.remove(id);
    await cache.put(manager.marker(id),new Response('previous-version'));
    const fresh=new manager.constructor(root);await fresh.init();
    const recognized=fresh.state(id).status==='Update Available';
    await fresh.install(id);
    return recognized && (await(await cache.match(manager.marker(id))).text())===model.version;
  });
  await test('Queued job can be cancelled',async()=>{
    await manager.remove(id);
    const promise=manager.install(id);manager.cancel(id);await promise;
    return !manager.state(id).installed && manager.state(id).status==='Not Installed';
  });
  return results;
}
