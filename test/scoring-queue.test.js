import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {FileStore} from '../server/storage.js';
import {startScoringQueue,queuedScoring} from '../server/scoring-queue.js';
import {adminRequest} from '../server/admin.js';
const result={eligible:true,creativity:25,composition:20,craftsmanship:20,theme:18,feedback:'Well composed.'};
test('review queues without calling provider; worker saves score without holding write lock',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'scoring-')),s=new FileStore(dir);await s.init();t.after(()=>rm(dir,{recursive:true,force:true}));
 const put=(k,v)=>s.put(k,JSON.stringify(v)),get=async k=>(await s.get(k))?.json();
 await put('competition/c',{id:'c',title:'Art'});await put('entry/e',{id:'e',competition:'c',status:'pending'});await s.put('art/e','image');
 const review=await adminRequest(new Request('http://test/api/admin/review',{method:'POST',body:JSON.stringify({id:'e',reviewStatus:'accepted',reason:'Qualified'})}),{BUCKET:s,identity:{admin:true}});
 assert.equal((await review.json()).aiJudgingQueued,true);assert.equal((await get('entry/e')).aiScoring.state,'queued');
 let release;const wait=new Promise(r=>release=r);let started;const ready=new Promise(r=>started=r);
 const worker=startScoringQueue(s,{}, {judge:async()=>{started();await wait;return{result,provider:'Test',model:'test'}}});t.after(()=>worker.stop());
 const running=worker.tick();await ready;assert.equal((await get('entry/e')).aiScoring.state,'running');
 await s.lock('competition-write',async()=>{const e=await get('entry/e');await put('entry/e',{...e,reviewReason:'Updated while scoring'});});release();await running;
 const scored=await get('entry/e');assert.equal(scored.score,83);assert.equal(scored.reviewReason,'Updated while scoring');assert.equal(scored.aiScoring.state,'completed');
});
test('queue recovers expired work, bounds retries and discards rejected entry results',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'scoring-')),s=new FileStore(dir);await s.init();t.after(()=>rm(dir,{recursive:true,force:true}));
 const put=(k,v)=>s.put(k,JSON.stringify(v)),get=async k=>(await s.get(k))?.json();await put('competition/c',{id:'c'});
 await put('entry/e',{id:'e',competition:'c',reviewStatus:'accepted',aiScoring:{state:'running',attempts:2,leaseUntil:0}});
 const fail=startScoringQueue(s,{}, {judge:async()=>{throw Error('Provider unavailable')}});await fail.tick();fail.stop();let e=await get('entry/e');assert.equal(e.aiScoring.state,'failed');assert.equal(e.aiScoring.attempts,3);assert.equal(e.score,undefined);
 e.aiScoring=queuedScoring(e);await put('entry/e',e);assert.equal(e.aiScoring.state,'queued');
 const worker=startScoringQueue(s,{}, {judge:async()=>{const e=await get('entry/e');await put('entry/e',{...e,reviewStatus:'rejected',aiScoring:{state:'cancelled'}});return{result,provider:'Test',model:'test'}}});await worker.tick();worker.stop();e=await get('entry/e');assert.equal(e.score,undefined);assert.equal(e.reviewStatus,'rejected');
});
