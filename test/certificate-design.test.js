import {test} from 'node:test';
import assert from 'node:assert/strict';
import {certificateHtml} from '../server/certificate.js';
test('certificate contains escaped dynamic details, official logo and stable unique kind identifiers',()=>{
 const input={entry:{id:'entry-one',name:'A <B>',competitionTitle:'Art & Design'},branding:{name:'Compete',logo:true,updatedAt:'2026-12-10'},title:'Certificate of Participation',date:'10 December 2026'};
 const html=certificateHtml(input);
 assert.match(html,/A &lt;B&gt;/);assert.match(html,/Art &amp; Design/);assert.match(html,/\/api\/branding\/logo/);assert.match(html,/CMP-[0-9A-F]{16}-P/);assert.match(html,/A4 landscape/);
 const winner=certificateHtml({...input,winner:true,rank:2,title:'Certificate of Achievement'});assert.match(winner,/rank 2/);assert.match(winner,/CMP-[0-9A-F]{16}-A/);
});

test('certificate brand follows display choice and falls back to name without logo',()=>{
 const input={entry:{id:'sample',name:'Artist'},branding:{name:'HaiDum',logo:true},title:'Certificate',date:'19 December 2026'};
 for(const [mode,logo,name] of [['logo',true,false],['name',false,true],['both',true,true]]){
  const html=certificateHtml({...input,branding:{...input.branding,displayMode:mode}});
  assert.equal(html.includes('<img class="logo"'),logo);assert.equal(html.includes('<div class="wordmark">HaiDum'),name);
 }
 assert.match(certificateHtml({...input,branding:{name:'HaiDum',logo:false,displayMode:'logo'}}),/<div class="wordmark">HaiDum/);
});
