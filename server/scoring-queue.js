import { randomUUID } from 'node:crypto';
import { judgeArtwork } from './judging.js';
const read=async(s,k)=>(await s.get(k))?.json();
const save=(s,k,v)=>s.put(k,JSON.stringify(v));
export function queuedScoring(entry){
 if(['queued','running'].includes(entry.aiScoring?.state))return entry.aiScoring;
 return {state:'queued',attempts:0,nextAttemptAt:Date.now(),token:randomUUID()};
}
// The durable entry contains the queue state. Network calls never hold the write lock.
export function startScoringQueue(store,config,{judge=judgeArtwork,intervalMs=5000}={}){
 let busy=false,stopped=false;
 async function tick(){
  if(busy||stopped)return;busy=true;
  try{
   let cursor,job;
   do{const page=await store.list({prefix:'entry/',cursor});
    for(const o of page.objects){const e=await read(store,o.key),q=e?.aiScoring;
     if(e?.reviewStatus==='accepted'&&!Number.isFinite(e.score)&&q&&((q.state==='queued'&&q.nextAttemptAt<=Date.now())||(q.state==='running'&&q.leaseUntil<Date.now()))){
      job=await store.lock('competition-write',async()=>{const current=await read(store,o.key),c=await read(store,'competition/'+e.competition),a=current?.aiScoring;
       if(!current||Number.isFinite(current.score)||current.reviewStatus!=='accepted'||c?.resultsPublished||!a||!((a.state==='queued'&&a.nextAttemptAt<=Date.now())||(a.state==='running'&&a.leaseUntil<Date.now())))return null;
       const token=randomUUID();await save(store,o.key,{...current,aiScoring:{...a,state:'running',token,attempts:(a.attempts||0)+1,leaseUntil:Date.now()+180000}});return {entry:current,competition:c,token};});
      if(job)break;
     }
    }cursor=page.truncated?page.cursor:undefined;
   }while(cursor&&!job);
   if(!job)return;
   let assessment,error;
   try{assessment=await judge(config,job.competition,await store.get('art/'+job.entry.id));}catch(e){error=e;}
   await store.lock('competition-write',async()=>{const key='entry/'+job.entry.id,e=await read(store,key),c=await read(store,'competition/'+job.entry.competition);
    if(!e||Number.isFinite(e.score)||e.reviewStatus!=='accepted'||c?.resultsPublished||e.aiScoring?.token!==job.token)return;
    if(error){const retry=e.aiScoring.attempts<3;await save(store,key,{...e,aiScoring:{...e.aiScoring,state:retry?'queued':'failed',nextAttemptAt:Date.now()+30000*e.aiScoring.attempts,error:String(error.message||'AI scoring failed.').slice(0,700)}});return;}
    const r=assessment.result;await save(store,key,{...e,status:r.eligible?'judged':'review',score:['creativity','composition','craftsmanship','theme'].reduce((n,k)=>n+r[k],0),feedback:r.feedback.slice(0,2000),rubric:r,aiProvider:assessment.provider,aiModel:assessment.model,judgedAt:new Date().toISOString(),aiScoring:{state:'completed',attempts:e.aiScoring.attempts}});
   });
  }catch(e){console.error('Background AI scoring failed:',e.name);}finally{busy=false;}
 }
 const timer=setInterval(()=>void tick(),intervalMs);timer.unref?.();
 return {tick,stop(){stopped=true;clearInterval(timer);}};
}
