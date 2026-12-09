import {models, cacheName, fileKey, hubURL, checksum} from './metadata.js';

export class ModelManager extends EventTarget {
  constructor(root) {
    super();
    this.root=root;
    this.records=new Map(models.map(model=>[model.id,{
      status:'Not Installed', downloaded:0,total:model.bytes,speed:0,error:'',source:null,
      installed:false,backend:null,loadMs:null,latencyMs:null,rtf:null,loaded:false,threads:null,fallback:null
    }]));
    this.jobs=new Map();
    this.parts=new Map();
    this.tail=Promise.resolve();
    this.initial=null;
    this.onUnload=null;
  }
  state(id){return this.records.get(id);}
  update(id,changes){
    Object.assign(this.state(id),changes);
    this.dispatchEvent(new CustomEvent('change',{detail:{id,...this.state(id)}}));
  }
  init(){
    if(!this.initial) this.initial=this.inspect().catch(error=>{
      for(const model of models) this.update(model.id,{error:'Model storage is unavailable. '+error.message});
      this.initial=null;
    });
    return this.initial;
  }
  async inspect(){
    const cache=await caches.open(cacheName(this.root));
    for(const model of models){
      const keys=await Promise.all(model.files.map(f=>cache.match(fileKey(this.root,model,f))));
      const valid=keys.map((r,i)=>r?.headers.get('X-Audio-SHA256')===model.files[i].sha256 && Number(r.headers.get('Content-Length'))===model.files[i].bytes);
      const downloaded=model.files.reduce((n,f,i)=>n+(valid[i]?f.bytes:0),0);
      const ready=valid.every(Boolean);
      const prior=await cache.match(this.marker(model.id));
      const old=prior&&await prior.text()!==model.version;
      this.update(model.id,{downloaded,installed:ready,status:ready?'Ready':old?'Update Available':downloaded?'Paused':'Not Installed'});
    }
  }
  marker(id){return new URL('__audio_model_versions__/'+id,this.root).href;}
  install(id){
    const model=models.find(item=>item.id===id);
    if(!model) return Promise.reject(Error('Unknown model.'));
    const previous=this.jobs.get(id);
    if(previous){
      return previous.controller.signal.aborted?previous.promise.then(()=>this.install(id)):previous.promise;
    }
    const job={controller:new AbortController(),pause:false};
    this.jobs.set(id,job);
    this.update(id,{status:'Queued',error:'',speed:0});
    job.promise=this.tail.then(async()=>{
      if(job.controller.signal.aborted) return;
      const perform=()=>this.download(model,job);
      if(navigator.locks) await navigator.locks.request(cacheName(this.root)+':'+id,{signal:job.controller.signal},perform);
      else await perform();
    }).catch(error=>{
      if(job.controller.signal.aborted) return;
      this.update(id,{status:'Failed',error:error.message||String(error),speed:0,installed:false});
      throw error;
    }).finally(()=>this.jobs.delete(id));
    this.tail=job.promise.catch(()=>{});
    return job.promise;
  }
  async download(model,job){
    await this.init();
    const {id}=model;
    const cache=await caches.open(cacheName(this.root));
    const signal=job.controller.signal;
    signal.throwIfAborted();
    const storage=await navigator.storage?.estimate?.().catch(()=>null);
    const remaining=model.bytes-this.state(id).downloaded;
    if(storage?.quota && storage.quota-storage.usage < remaining)
      throw Error('Insufficient browser storage. Remove another model or free disk space, then retry.');
    let complete=0;
    for(const file of model.files){
      signal.throwIfAborted();
      const key=fileKey(this.root,model,file);
      const cached=await cache.match(key);
      if(cached){
        this.update(id,{status:'Verifying',downloaded:complete,speed:0});
        if(await checksum(await cached.arrayBuffer())===file.sha256){
          complete+=file.bytes;
          continue;
        }
        await cache.delete(key);
      }
      let success=false,last;
      for(const [source,url] of [['Site mirror',key],['Hugging Face',hubURL(model,file)]]){
        signal.throwIfAborted();
        try{
          const partial=this.parts.get(key) || {chunks:[],bytes:0};
          this.parts.set(key,partial);
          const options={signal,credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'};
          if(partial.bytes) options.headers={Range:'bytes='+partial.bytes+'-'};
          const response=await fetch(url,options);
          if(!response.ok) throw Error(source+' returned HTTP '+response.status+'.');
          if(response.status===206){
            if(!response.headers.get('Content-Range')?.startsWith('bytes '+partial.bytes+'-'))
              throw Error('Download range did not match.');
          } else {partial.chunks=[]; partial.bytes=0;}
          if(!response.body) throw Error('The source returned no model data.');
          const reader=response.body.getReader();
          let lastUpdate=0;
          const start=performance.now(),offset=partial.bytes;
          this.update(id,{source,status:'Downloading',downloaded:complete+offset,speed:0});
          while(true){
            const {value,done}=await reader.read();
            if(done) break;
            partial.chunks.push(value);
            partial.bytes+=value.length;
            if(partial.bytes>file.bytes){await reader.cancel();throw Error('Unexpected file size.');}
            const now=performance.now();
            if(now-lastUpdate>160){
              lastUpdate=now;
              this.update(id,{downloaded:complete+partial.bytes,speed:(partial.bytes-offset)*1000/Math.max(1,now-start)});
            }
          }
          signal.throwIfAborted();
          this.update(id,{status:'Verifying',downloaded:complete+partial.bytes,speed:0});
          const blob=new Blob(partial.chunks);
          if(blob.size!==file.bytes || await checksum(await blob.arrayBuffer())!==file.sha256)
            throw Error('Model integrity verification failed.');
          signal.throwIfAborted();
          await cache.put(key,new Response(blob,{headers:{'Content-Length':String(blob.size),'X-Audio-SHA256':file.sha256}}));
          this.parts.delete(key);
          success=true;
          break;
        }catch(error){
          if(signal.aborted) throw error;
          this.parts.delete(key);
          if(error.name==='QuotaExceededError') throw Error('Browser storage is full. Free space and retry.');
          last=error;
        }
      }
      if(!success) throw Error('Both verified sources failed. '+(last?.message || 'Check your connection.'));
      complete+=file.bytes;
    }
    signal.throwIfAborted();
    const marker=await cache.match(this.marker(id));
    const oldRevision=marker && await marker.text();
    if(oldRevision && oldRevision!==model.version) await this.deleteRevision(cache,oldRevision);
    await cache.put(this.marker(id),new Response(model.version));
    this.update(id,{status:'Ready',installed:true,downloaded:complete,speed:0,error:''});
  }
  pause(id){
    const job=this.jobs.get(id);
    if(!job) return;
    job.pause=true;
    job.controller.abort();
    this.update(id,{status:'Paused',speed:0});
  }
  cancel(id){
    const model=models.find(m=>m.id===id);
    this.jobs.get(id)?.controller.abort();
    for(const f of model.files) this.parts.delete(fileKey(this.root,model,f));
    this.update(id,{status:this.state(id).installed?'Ready':'Not Installed',speed:0});
  }
  async deleteRevision(cache,revision){
    if(!/^[a-f0-9]{40}$/.test(revision)) return;
    const prefix=new URL('model-mirror/'+revision+'/',this.root).href;
    const keys=await cache.keys();
    for(const key of keys) if(key.url.startsWith(prefix)) await cache.delete(key);
  }
  async remove(id){
    const model=models.find(m=>m.id===id);
    this.cancel(id);
    await this.jobs.get(id)?.promise.catch(()=>{});
    this.onUnload?.(id);
    const cache=await caches.open(cacheName(this.root));
    for(const f of model.files) await cache.delete(fileKey(this.root,model,f));
    const previous=await cache.match(this.marker(id));
    if(previous) await this.deleteRevision(cache,await previous.text());
    await cache.delete(this.marker(id));
    this.update(id,{status:'Not Installed',installed:false,loaded:false,backend:null,loadMs:null,latencyMs:null,rtf:null,threads:null,fallback:null,downloaded:0,error:''});
  }
  async clear(){
    for(const model of models) await this.remove(model.id);
    await caches.delete(cacheName(this.root));
  }
}
