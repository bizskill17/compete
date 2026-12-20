import { randomBytes } from 'node:crypto';
import { emailReady, sendEmail } from './email.js';
const read=async(s,k)=>(await s.get(k))?.json();
const write=(s,k,v)=>s.put(k,JSON.stringify(v));
const list=async(s,p)=>{const all=[];let cursor;do{const page=await s.list({prefix:p,cursor});for(const entry of page.objects)all.push({key:entry.key,value:await read(s,entry.key)});cursor=page.truncated?page.cursor:undefined;}while(cursor);return all.filter(x=>x.value);};
const json=(body,status=200)=>Response.json(body,{status});
const safeId=x=>typeof x==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(x);
const active=r=>!!(r&&(r.paid||r.joined)&&r.cancelled!==true);
export async function physicalRequest(request,env){
 const s=env.BUCKET,u=new URL(request.url),path=u.pathname,person=env.identity,admin=person?.admin;
 if(path==='/api/physical/registration'&&request.method==='GET'){
  if(!person)return json({error:'Sign in required.'},401);
  const cid=u.searchParams.get('competition');if(!safeId(cid))return json({error:'Invalid competition.'},400);
  const c=await read(s,'competition/'+cid),r=await read(s,'registration/'+cid+'/'+person.id);
  if(!c||!r)return json({error:'Registration not found.'},404);
  return json({competition:{title:c.title,sessionDate:c.sessionDate,venue:c.venue,venueAddress:c.venueAddress,reportingTime:c.reportingTime,startTime:c.startTime,ageGroups:c.ageGroups||[],instructions:c.instructions},registration:active(r)?{code:r.code||('CMP-'+person.id.slice(0,8).toUpperCase()),name:r.participantName||person.name,school:r.school||'',ageGroup:r.ageGroup||'',timeSlot:r.timeSlot||'',category:c.category,checkedInAt:r.checkedInAt||null,payment:r.paid?'Paid':'Free',created:r.created}:null});
 }
 if(path==='/api/physical/register'&&request.method==='POST'){
  if(!person)return json({error:'Sign in required.'},401);
  const b=await request.json(),cid=String(b.competition||'');if(!safeId(cid))return json({error:'Invalid competition.'},400);
  const c=await read(s,'competition/'+cid);if(!c||c.judgingMode!=='physical'||c.status!=='open'||(c.registrationOpens&&Date.now()<Date.parse(c.registrationOpens+'T00:00:00+05:30'))||Date.now()>Date.parse(c.deadline+'T23:59:59+05:30'))return json({error:'Registration is closed.'},409);
  const name=String(b.participantName||'').trim(),mobile=String(b.mobile||'').trim(),school=String(b.school||'').trim(),className=String(b.className||'').trim(),guardian=String(b.guardian||'').trim(),ageGroup=String(b.ageGroup||'').trim(),timeSlot=String(b.timeSlot||'').trim(),dob=String(b.dob||'').trim(),consent=b.consent===true,notifyConsent=b.notifyConsent===true;
  if((c.ageGroups||[]).length&&!dob)return json({error:'Enter date of birth to verify the age group.'},400);if(dob&&c.sessionDate){const birth=new Date(dob+'T12:00:00+05:30'),event=new Date(c.sessionDate+'T12:00:00+05:30');if(Number.isNaN(birth.getTime())||birth>event)return json({error:'Date of birth must precede the event date.'},400);const age=Number(c.sessionDate.slice(0,4))-Number(dob.slice(0,4))-(c.sessionDate.slice(5)<dob.slice(5)?1:0),range=ageGroup.match(/(\d+)\s*[-–]\s*(\d+)/);if(range&&(age<Number(range[1])||age>Number(range[2])))return json({error:'Date of birth does not match the selected age group.'},400);if(age<18&&!guardian)return json({error:'Enter a parent or guardian name for a minor participant.'},400);}if(!name||name.length>100||!/^[0-9]{10}$/.test(mobile)||school.length>120||className.length>40||guardian.length>120||!consent||(dob&&!/^\d{4}-\d{2}-\d{2}$/.test(dob))||((c.ageGroups||[]).length&&!(c.ageGroups||[]).includes(ageGroup))||((c.timeSlots||[]).length&&!(c.timeSlots||[]).includes(timeSlot)))return json({error:'Enter valid participant information and confirm guardian/participant consent.'},400);
  const key='registration/'+cid+'/'+person.id,prior=await read(s,key);
  if(active(prior))return json({error:'You are already registered.'},409);
  if(c.capacity>0){const existing=await list(s,'registration/'+cid+'/');if(existing.filter(x=>!x.value.cancelled&&(x.value.consent||active(x.value))).length>=c.capacity)return json({error:'Registration capacity is full.'},409);}
  const updated={...prior,code:prior?.code||('CMP-'+randomBytes(6).toString('hex').toUpperCase()),participantName:name,mobile,school,className,guardian,ageGroup,timeSlot,dob,consent:true,notifyConsent,created:prior?.created||new Date().toISOString(),cancelled:false};
  if(c.fee===0){updated.joined=true;updated.free=true;}await write(s,key,updated);
  if(active(updated)&&updated.notifyConsent&&emailReady(env)){try{await sendEmail(env,{to:person.email,subject:'Compete registration confirmed — '+c.title,text:'Your registration is confirmed.\nCompetition: '+c.title+'\nRegistration ID: '+updated.code+'\nDate: '+(c.sessionDate||'')+'\nVenue: '+(c.venue||'')+'\nReporting: '+(c.reportingTime||'')+'\nPresent your QR entry pass at the venue.'});updated.confirmationSentAt=new Date().toISOString();await write(s,key,updated);}catch{}}
  return json({registered:active(updated),requiresPayment:c.fee>0,code:updated.code});
 }
 if(path==='/api/admin/physical/registrations'&&request.method==='GET'){
  if(!admin)return json({error:'Administrator access required.'},403);
  const cid=u.searchParams.get('competition');if(cid&&!safeId(cid))return json({error:'Invalid competition.'},400);
  const regs=await list(s,cid?'registration/'+cid+'/':'registration/');
  const competitions=await list(s,'competition/'),people=await list(s,'account/');
  const comps=new Map(competitions.map(x=>[x.value.id,x.value])),users=new Map(people.map(x=>[x.value.id,x.value]));
  return json({registrations:regs.map(({key,value:r})=>{const segments=key.split('/'),competition=segments[1],uid=segments[2],c=comps.get(competition),a=users.get(uid);return {competition,uid,title:c?.title||'',name:r.participantName||a?.name||'',mobile:r.mobile||a?.mobile||'',school:r.school||'',className:r.className||'',ageGroup:r.ageGroup||'',timeSlot:r.timeSlot||'',code:r.code||'',payment:r.paid?'Paid':r.joined?'Free':'Pending',checkedInAt:r.checkedInAt||'',attendanceStatus:r.attendanceStatus||'',cancelled:!!r.cancelled,confirmed:active(r)};}).filter(r=>comps.get(r.competition)?.judgingMode==='physical')});
 }
 if(path==='/api/checkin/lookup'&&request.method==='GET'){if(!admin&&!person?.volunteer)return json({error:'Check-in access required.'},403);const code=String(u.searchParams.get('code')||'').trim().toUpperCase();if(!/^[A-Z0-9-]{5,40}$/.test(code))return json({error:'Invalid code.'},400);const row=(await list(s,'registration/')).find(x=>x.value.code===code);if(!row)return json({error:'Pass not found.'},404);const competition=row.key.split('/')[1];if(person.volunteer&&person.assignedCompetition!==competition)return json({error:'Not assigned to this event.'},403);const c=await read(s,'competition/'+competition),v=row.value;return json({code,name:v.participantName,competition:c?.title||'',payment:v.paid?'Paid':v.joined?'Free':'Pending',checkedInAt:v.checkedInAt||null,valid:active(v)});} 
 if(path==='/api/admin/physical/reminders'&&request.method==='POST'){
  if(!admin)return json({error:'Administrator access required.'},403);
  if(!emailReady(env))return json({error:'Configure the email service first.'},503);
  const b=await request.json(),cid=String(b.competition||'');if(!safeId(cid))return json({error:'Select a competition.'},400);
  const c=await read(s,'competition/'+cid);if(!c||c.judgingMode!=='physical')return json({error:'Invalid physical competition.'},400);
  const registrations=(await list(s,'registration/'+cid+'/')).filter(x=>active(x.value)&&x.value.notifyConsent&&!x.value.reminderSentAt).slice(0,5),accounts=await list(s,'account/'),users=new Map(accounts.map(x=>[x.value.id,x.value]));
  let sent=0;for(const row of registrations){const uid=row.key.split('/')[2],person=users.get(uid);if(!person?.email)continue;try{await sendEmail(env,{to:person.email,subject:'Event reminder — '+c.title,text:'Your upcoming competition: '+c.title+'\nEvent date: '+(c.sessionDate||'')+'\nVenue: '+(c.venue||'')+'\nAddress: '+(c.venueAddress||'')+'\nReporting: '+(c.reportingTime||'')+'\nRegistration ID: '+row.value.code+'\nPlease bring your QR entry pass.'});await write(s,row.key,{...row.value,reminderSentAt:new Date().toISOString()});sent++;}catch{}}
  return json({sent,remaining:(await list(s,'registration/'+cid+'/')).filter(x=>active(x.value)&&x.value.notifyConsent&&!x.value.reminderSentAt).length});
 }
 if(path==='/api/admin/physical/manual'&&request.method==='POST'){
  if(!admin)return json({error:'Administrator access required.'},403);
  const b=await request.json(),cid=String(b.competition||'');if(!safeId(cid))return json({error:'Choose a competition.'},400);
  const c=await read(s,'competition/'+cid);if(!c||c.judgingMode!=='physical')return json({error:'Choose a physical competition.'},400);
  const input=Array.isArray(b.participants)?b.participants:[b],paid=b.paid===true;
  if(input.length<1||input.length>50)return json({error:'Add 1–50 participants per batch.'},400);
  const normalized=input.map(v=>({name:String(v.name||'').trim(),mobile:String(v.mobile||'').trim(),school:String(v.school||'').trim(),ageGroup:String(v.ageGroup||'').trim(),timeSlot:String(v.timeSlot||'').trim(),className:String(v.className||'').trim(),guardian:String(v.guardian||'').trim()}));
  if(normalized.some(v=>!v.name||v.name.length>100||!/^[0-9]{10}$/.test(v.mobile)||v.school.length>120||v.className.length>40||v.guardian.length>120||((c.ageGroups||[]).length&&!(c.ageGroups||[]).includes(v.ageGroup))||((c.timeSlots||[]).length&&!(c.timeSlots||[]).includes(v.timeSlot))))return json({error:'Check names, 10-digit mobile numbers and valid age groups.'},400);
  const existing=await list(s,'registration/'+cid+'/');
  if(c.capacity>0&&existing.filter(x=>!x.value.cancelled&&(x.value.consent||active(x.value))).length+normalized.length>c.capacity)return json({error:'Competition does not have enough available seats.'},409);
  const dup=new Set(existing.map(x=>String(x.value.participantName||'').toLowerCase()+'|'+x.value.mobile));
  if(normalized.some(v=>{const key=v.name.toLowerCase()+'|'+v.mobile;if(dup.has(key))return true;dup.add(key);return false;}))return json({error:'Duplicate participant and mobile combination found.'},409);
  const created=[];for(const v of normalized){const uid='walkin-'+randomBytes(12).toString('hex'),code='CMP-'+randomBytes(6).toString('hex').toUpperCase(),now=new Date().toISOString(),reg={code,participantName:v.name,mobile:v.mobile,school:v.school,ageGroup:v.ageGroup,timeSlot:v.timeSlot,className:v.className,guardian:v.guardian,created:now,manual:true,offlinePayment:paid,paid:c.fee>0&&paid,joined:c.fee===0,free:c.fee===0};await write(s,'registration/'+cid+'/'+uid,reg);created.push({code,name:v.name});}
  return json({count:created.length,created});
 }
 if(path==='/api/admin/physical/cancel'&&request.method==='POST'){if(!admin)return json({error:'Organizer access required.'},403);const b=await request.json(),code=String(b.code||'').trim().toUpperCase(),reason=String(b.reason||'').trim();if(!/^[A-Z0-9-]{5,40}$/.test(code)||reason.length<5||reason.length>250)return json({error:'Enter a valid ID and reason (5–250 characters).'},400);const row=(await list(s,'registration/')).find(x=>x.value.code===code);if(!row)return json({error:'Registration not found.'},404);if(row.value.paid)return json({error:'Paid registrations require a separate refund process.'},409);if(row.value.checkedInAt)return json({error:'Checked-in registrations cannot be cancelled.'},409);await write(s,row.key,{...row.value,cancelled:true,cancelReason:reason,cancelledAt:new Date().toISOString()});return json({ok:true});}
 if((path==='/api/admin/physical/checkin'||path==='/api/checkin/mark')&&request.method==='POST'){
  if(!admin&&!person?.volunteer)return json({error:'Check-in access required.'},403);
  const b=await request.json(),code=String(b.code||'').trim().toUpperCase(),status=b.status||'present';
  if(!/^[A-Z0-9-]{5,40}$/.test(code)||!['present','absent'].includes(status))return json({error:'Enter a valid entry code and status.'},400);
  const rows=await list(s,'registration/'),row=rows.find(x=>x.value.code===code);
  if(!row)return json({error:'Registration code not found.'},404);
  if(person.volunteer&&person.assignedCompetition!==row.key.split('/')[1])return json({error:'Not assigned to this event.'},403);
  if(!active(row.value))return json({error:'Registration is unpaid or cancelled.'},409);
  if(status==='present'&&row.value.checkedInAt)return json({error:'Participant already checked in.'},409);if(status==='absent'&&!admin)return json({error:'Only an organizer can mark someone absent.'},403);
  const updated={...row.value,checkedInAt:status==='present'?new Date().toISOString():null,attendanceStatus:status==='present'?'Present':'Absent',checkInBy:person.email};await write(s,row.key,updated);if(status==='present'){const segments=row.key.split('/'),cid=segments[1],uid=segments[2],c=await read(s,'competition/'+cid),id=cid+'_'+uid,old=await read(s,'entry/'+id);if(c?.judgingMode==='physical'&&!old){await write(s,'entry/'+id,{id,uid,competition:cid,name:updated.participantName,title:c.title,competitionTitle:c.title,ageGroup:updated.ageGroup||'',school:updated.school||'',created:new Date().toISOString(),status:'pending',reviewStatus:'pending',attendanceVerified:true,certificate:'CMP-'+randomBytes(5).toString('hex').toUpperCase()});}}return json({ok:true,code,status,checkedInAt:updated.checkedInAt});
 }
 return json({error:'Not found.'},404);
}
