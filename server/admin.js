import { validateWebsite } from './website.js';
import { emailReady, sendEmail } from './email.js';
import { publishResults } from './participant.js';
import { generateCompetitionDraft } from './competition-ai.js';
import { randomUUID } from 'node:crypto';
import { aiProvider } from './judging.js';
import { queuedScoring } from './scoring-queue.js';
import { emailKey, hashPassword } from './auth.js';
const read = async (store, key) => (await store.get(key))?.json();
const save = (store, key, value) => store.put(key, JSON.stringify(value));
async function list(store, prefix) {
  const result = []; let cursor;
  do { const page = await store.list({ prefix, cursor });
    result.push(...await Promise.all(page.objects.map(o => read(store, o.key))));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return result.filter(Boolean);
}
const reply = (body, status = 200) => Response.json(body, { status });
const cleanUser = ({ id, name, email, role, assignedCompetition, disabled, created, photoKey, photoUpdatedAt }) => ({ id, name, email, role, assignedCompetition:assignedCompetition||'',disabled: !!disabled, created, photo:!!photoKey, photoUpdatedAt:photoUpdatedAt||'' });
export async function adminRequest(request, env) {
  if (!env.identity?.admin) return reply({ error: 'Administrator access required.' }, 403);
  const path = new URL(request.url).pathname, store = env.BUCKET;
  if(path.startsWith('/api/admin/participant-photo/')&&request.method==='GET'){
    const id=path.slice('/api/admin/participant-photo/'.length);if(!/^[a-zA-Z0-9-]{1,80}$/.test(id))return reply({error:'Photo not found.'},404);
    const account=(await list(store,'account/')).find(a=>a.id===id),photo=account?.photoKey?await store.get(account.photoKey):null;
    if(!photo)return reply({error:'Photo not found.'},404);
    return new Response(await photo.arrayBuffer(),{headers:{'Content-Type':photo.httpMetadata.contentType,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  }
  if(path==='/api/admin/website'&&request.method==='GET')return reply(await read(store,'settings/website')||{});
  if (path === '/api/admin/overview' && request.method === 'GET') {
    const [competitions, categories, accounts, entries, registrations, storedBranding] = await Promise.all([
      ...['competition/', 'category/', 'account/', 'entry/', 'registration/'].map(p => list(store, p)), read(store,'settings/branding')]);
    const users = new Map(accounts.map(a => [a.id, a]));
    // Older order objects store their ID only in the storage key.
    const keyedPayments = []; let cursor;
    do { const page = await store.list({ prefix: 'order/', cursor });
      for (const object of page.objects) { const o = await read(store, object.key), id = object.key.slice(6);
        const reg = registrations.find(r => r.order === id);
        keyedPayments.push({ id, competition: o.competition, amount: o.amount, email: users.get(o.uid)?.email || '', paid: !!reg?.paid, payment: reg?.payment || '' }); }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return reply({ competitions, categories, participants: accounts.map(cleanUser), entries, payments: keyedPayments, branding: storedBranding||{name:'compete.',logo:false,updatedAt:''},
      ready: { email: emailReady(env), payments: !!(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET), ai: !!aiProvider(env), aiProvider: aiProvider(env), webhook: !!env.RAZORPAY_WEBHOOK_SECRET, database: !!env.DB_NAME },
      stats: { participants: accounts.filter(a => a.role === 'participant').length, registered: registrations.filter(r=>r.paid||r.joined).length,checkedIn:registrations.filter(r=>r.checkedInAt).length,active: competitions.filter(c => c.status === 'open').length,
        pending: entries.filter(e => !e.reviewStatus).length, collected: keyedPayments.filter(p => p.paid).reduce((sum, p) => sum + p.amount, 0) } });
  }
  if (request.method !== 'POST') return reply({ error: 'Not found' }, 404);
  const body = await request.json();
  if(path==='/api/admin/website'){
    let content;try{content=validateWebsite(body);}catch(e){return reply({error:e.message},400);}
    await save(store,'settings/website',content);return reply(content);
  }
  if(path==='/api/admin/test-email'){
    if(!emailReady(env))return reply({error:'Email service is not configured.'},503);
    const key='settings/test-email-rate', now=Date.now(), prior=await read(store,key);
    if(prior?.until>now)return reply({error:'Please wait one minute before sending another test.'},429);
    await save(store,key,{until:now+60000});
    try {await sendEmail(env,{to:env.identity.email,subject:'Compete – Test Email',text:'Your Compete email service is working.'});return reply({ok:true});}
    catch {console.error('Admin test email delivery failed');return reply({error:'Email delivery failed. Check SMTP settings and runtime logs.'},502);}
  }
  if(path==='/api/admin/branding'){
    const name=String(body.name||'').trim();
    if(!name||name.length>60)return reply({error:'Enter a website name of 1–60 characters.'},400);
    let prior=await read(store,'settings/branding')||{name:'compete.',logo:false,updatedAt:''},logo=prior.logo===true;
    const modes=['logo','name','both'];
    if(body.displayMode!==undefined&&!modes.includes(body.displayMode))return reply({error:'Select a valid branding display option.'},400);
    const displayMode=body.displayMode??(modes.includes(prior.displayMode)?prior.displayMode:((body.logo===null?false:body.logo!==undefined||logo)?'logo':'name'));
    if(body.logo!==undefined){
      if(body.logo===null){await store.delete('branding/logo');logo=false;}
      else{
        const upload=body.logo;
        if(!upload||typeof upload.data!=='string'||upload.data.length>6990510||!['image/jpeg','image/png','image/webp','image/svg+xml'].includes(upload.type)||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(upload.data))return reply({error:'Select a PNG, JPG, WebP or SVG logo up to 5 MB.'},400);
        const bytes=Buffer.from(upload.data,'base64');
        if(!bytes.length||bytes.length>5*1024*1024)return reply({error:'Select a logo up to 5 MB.'},400);
        await store.put('branding/logo',bytes,{httpMetadata:{contentType:upload.type}});logo=true;
      }
    }
    const branding={name,logo,displayMode,updatedAt:new Date().toISOString()};await save(store,'settings/branding',branding);return reply(branding);
  }
  if(path==='/api/admin/results')return publishResults(store,body);
  if (path === '/api/admin/generate') {
    if (body.kind === 'text' && body.id) {
      if (typeof body.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(body.id)) return reply({error:'Invalid competition.'},400);
      const competitions = await list(store, 'competition/');
      if (!competitions.some(c=>c.id===body.id)) return reply({error:'Competition not found.'},404);
      if ((await list(store,'entry/')).some(e=>e.competition===body.id) || (await list(store,'order/')).some(o=>o.competition===body.id)) return reply({error:'Rules and description are locked because entries or orders exist.'},409);
    }
    // Durable per-admin limit; only the quota gate is locked, not provider calls.
    const allowed = await store.lock('ai-quota/'+env.identity.id, async()=>{
      const key='ai-quota/'+env.identity.id, now=Date.now();
      let quota=await read(store,key); if(!quota || quota.until<now) quota={until:now+60000,count:0};
      if(quota.count>=12)return false; quota.count++;await save(store,key,quota);return true;
    });
    if(!allowed)return reply({error:'Please wait a minute before generating more AI drafts.'},429);
    try { return reply(await generateCompetitionDraft(env,body)); } catch(error) { return reply({error:error.message},error.status||503); }
  }
  if (path === '/api/admin/delete') {
    const { kind, id } = body;
    if (!['category', 'competition', 'participant', 'entry'].includes(kind) || typeof id !== 'string' || id.length > 200 || !/^[a-zA-Z0-9_-]+$/.test(id)) return reply({ error: 'Invalid delete request.' }, 400);
    if (kind === 'entry') {
      const entry = await read(store, 'entry/' + id);
      if (!entry) return reply({ error: 'Entry not found.' }, 404);
      if((await read(store,'competition/'+entry.competition))?.resultsPublished)return reply({error:'Unpublish results before deleting an entry.'},409);
      await store.delete('art/' + entry.id);
      await store.delete('entry/' + entry.id);
      return reply({ ok: true });
    }
    if (kind === 'category') {
      const category = await read(store, 'category/' + id);
      if (!category) return reply({ error: 'Category not found.' }, 404);
      if ((await list(store, 'competition/')).some(c => c.category === category.name)) return reply({ error: 'This category is used by a competition. Deactivate it instead.' }, 409);
      await store.delete('category/' + id); return reply({ ok: true });
    }
    const [entries, orders] = await Promise.all(['entry/', 'order/'].map(prefix => list(store, prefix)));
    if (kind === 'competition') {
      if (!await read(store, 'competition/' + id)) return reply({ error: 'Competition not found.' }, 404);
      if (entries.some(e => e.competition === id) || orders.some(o => o.competition === id)) return reply({ error: 'This competition has entries or payment orders. Close it instead.' }, 409);
      // Registration keys include the competition ID even when records have no orders.
      if ((await store.list({ prefix: 'registration/' + id + '/' })).objects.length) return reply({ error: 'This competition has registrations. Close it instead.' }, 409);
      const competition = await read(store, 'competition/' + id); await store.delete('competition/' + id); if (competition.thumbnail) await store.delete(competition.thumbnail); if (competition.cardImage) await store.delete(competition.cardImage); if (competition.inspiration?.length) await Promise.allSettled(competition.inspiration.map(k=>store.delete(k))); return reply({ ok: true });
    }
    const account = (await list(store, 'account/')).find(a => a.id === id);
    if (!account) return reply({ error: 'Participant not found.' }, 404);
    if (account.role === 'admin') return reply({ error: 'Administrator accounts cannot be deleted here.' }, 403);
    if (entries.some(e => e.uid === id) || orders.some(o => o.uid === id)) return reply({ error: 'This participant has entries or payment orders. Suspend the account instead.' }, 409);
    let cursor;
    do {
      const page = await store.list({ prefix: 'registration/', cursor });
      if (page.objects.some(o => o.key.endsWith('/' + id))) return reply({ error: 'This participant has registrations. Suspend the account instead.' }, 409);
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    const key = emailKey(account.email);
    return store.lock(key, async () => {
      const current = await read(store, key);
      if (!current || current.id !== id || current.role === 'admin') return reply({ error: 'Participant could not be deleted.' }, 409);
      let cursor;
      do {
        const page = await store.list({ prefix: 'session/', cursor });
        for (const object of page.objects) {
          const session = await read(store, object.key);
          if (session?.accountKey === key) await store.delete(object.key);
        }
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      await store.delete(key);if(current.photoKey)await store.delete(current.photoKey);
      return reply({ ok: true });
    });
  }
  if (path === '/api/admin/category') {
    const name = String(body.name || '').trim();
    if (!name || name.length > 50 || (body.id && !/^[a-zA-Z0-9-]{1,80}$/.test(body.id))) return reply({ error: 'Enter a category name of 1–50 characters.' }, 400);
    const categories = await list(store, 'category/');
    if (categories.some(c => c.id !== body.id && c.name.toLowerCase() === name.toLowerCase())) return reply({ error: 'This category already exists.' }, 409);
    const old = body.id ? await read(store, 'category/' + body.id) : null;
    if (body.id && !old) return reply({ error: 'Category not found.' }, 404);
    if (old && old.name !== name && (await list(store, 'competition/')).some(c => c.category === old.name)) return reply({ error: 'This category is in use. Deactivate it or create another category instead of renaming it.' }, 409);
    const category = { id: old?.id || randomUUID(), name, active: body.active !== false };
    await save(store, 'category/' + category.id, category); return reply(category);
  }
  if (path === '/api/admin/participant') {
    const email = String(body.email || '').trim().toLowerCase(), name = String(body.name || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !name || name.length > 100) return reply({ error: 'Enter a name and valid email address.' }, 400);
    const key = emailKey(email);
    return store.lock(key, async () => {
      const old = await read(store, key);
      if (body.id) {
        if (!old || old.id !== body.id || old.role === 'admin') return reply({ error: 'Participant not found or cannot be edited here.' }, 404);
        const role=body.role==='volunteer'?'volunteer':'participant',assignedCompetition=role==='volunteer'?String(body.assignedCompetition||''):'';if(role==='volunteer'&&(!/^[a-zA-Z0-9-]{1,80}$/.test(assignedCompetition)||!(await read(store,'competition/'+assignedCompetition))))return reply({error:'Choose a valid assigned competition.'},400);const changed = !!body.disabled !== !!old.disabled||role!==old.role||assignedCompetition!==(old.assignedCompetition||'');
        const user = { ...old, name,role,assignedCompetition,disabled: !!body.disabled, authVersion: (old.authVersion || 1) + (changed ? 1 : 0) };
        await save(store, key, user); return reply(cleanUser(user));
      }
      if (old || email === String(env.ADMIN_EMAIL || '').trim().toLowerCase()) return reply({ error: 'This email is already used or reserved.' }, 409);
      if (typeof body.password !== 'string' || body.password.length < 4 || body.password.length > 20) return reply({ error: 'Use a password of 4–20 characters.' }, 400);
      const role=body.role==='volunteer'?'volunteer':'participant',assignedCompetition=role==='volunteer'?String(body.assignedCompetition||''):'';if(role==='volunteer'&&(!/^[a-zA-Z0-9-]{1,80}$/.test(assignedCompetition)||!(await read(store,'competition/'+assignedCompetition))))return reply({error:'Choose a valid assigned competition.'},400);const user = { id: randomUUID(), email, name, passwordHash: await hashPassword(body.password), role,assignedCompetition,authVersion: 1, created: new Date().toISOString() };
      await save(store, key, user); return reply(cleanUser(user));
    });
  }
  if(path==='/api/admin/physical-score'){
    const entry=await read(store,'entry/'+String(body.id));
    if(!entry)return reply({error:'Entry not found.'},404);
    const competition=await read(store,'competition/'+entry.competition);
    if(!competition||competition.judgingMode!=='physical')return reply({error:'This entry is not in a physical judging competition.'},400);
    if(competition.resultsPublished)return reply({error:'Unpublish results before editing scores.'},409);if(!entry.attendanceVerified)return reply({error:'Check-in is required before scoring.'},409);
    if(!Array.isArray(body.scores)||body.scores.length!==competition.criteria.length)return reply({error:'Enter a score for each judging criterion.'},400);
    const scores=body.scores.map((v,i)=>Number(v)),maxTotal=competition.criteria.reduce((n,x)=>n+x.max,0);
    if(scores.some((v,i)=>!Number.isFinite(v)||v<0||v>competition.criteria[i].max))return reply({error:'Scores must be within each criterion maximum.'},400);
    const score=Math.round(scores.reduce((a,b)=>a+b,0)*100/maxTotal);
    const feedback=String(body.feedback||'').trim().slice(0,1000);
    const judge=env.identity.email,record={judge,score,scores,feedback,updatedAt:new Date().toISOString()},judgeScores=[...(entry.judgeScores||[]).filter(x=>x.judge!==judge),record],average=Math.round(judgeScores.reduce((sum,x)=>sum+x.score,0)/judgeScores.length);const updated={...entry,reviewStatus:'accepted',status:'judged',score:average,judgeScores,physicalScores:competition.criteria.map((criterion,i)=>({name:criterion.name,score:scores[i],max:criterion.max})),feedback,scoredBy:judge,scoredAt:new Date().toISOString(),reviewedAt:new Date().toISOString()};
    await save(store,'entry/'+entry.id,updated);return reply(updated);
  }
  if (path === '/api/admin/review') {
    const entry = await read(store, 'entry/' + String(body.id));
    if (!entry) return reply({ error: 'Entry not found.' }, 404);
    if((await read(store,'competition/'+entry.competition))?.resultsPublished)return reply({error:'Unpublish results before changing a review.'},409);
    if (!['accepted', 'rejected'].includes(body.reviewStatus)) return reply({ error: 'Choose accept or reject.' }, 400);
    const reason = String(body.reason || '').trim().slice(0, 1000);
    if (!reason) return reply({ error: 'Enter a reason.' }, 400);
    let updated = { ...entry, reviewStatus: body.reviewStatus, reviewReason: reason, reviewedAt: new Date().toISOString() };
    await save(store, 'entry/' + entry.id, updated);
    if(body.reviewStatus==='accepted'&&!Number.isFinite(updated.score)){
      updated={...updated,aiScoring:queuedScoring(updated)};
      await save(store,'entry/'+entry.id,updated);
      return reply({...updated,aiJudgingQueued:true});
    }
    if(body.reviewStatus==='rejected'&&updated.aiScoring){updated={...updated,aiScoring:{state:'cancelled'}};await save(store,'entry/'+entry.id,updated);}
    return reply(updated);
  }
  return reply({ error: 'Not found' }, 404);
}
