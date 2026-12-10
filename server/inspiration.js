import {randomUUID} from 'node:crypto';
export function planInspiration(value,prior=[]){
 if(value===undefined)return {keys:prior,uploads:[]};
 if(!Array.isArray(value)||value.length>10)throw Error('Upload up to 10 inspiration images.');
 const keys=[],uploads=[],seen=new Set();let total=0;
 for(const item of value){
  if(typeof item==='string'){if(!prior.includes(item)||seen.has(item))throw Error('Invalid existing inspiration image.');keys.push(item);seen.add(item);continue;}
  if(!item||typeof item.data!=='string'||item.data.length>6990510||!['image/jpeg','image/png','image/webp'].includes(item.type)||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(item.data))throw Error('Select JPG, PNG or WebP inspiration images.');
  const bytes=Buffer.from(item.data,'base64');
  const valid=item.type==='image/jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:item.type==='image/png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
  total+=bytes.length;if(!valid||!bytes.length||bytes.length>5*1024*1024||total>4*1024*1024)throw Error('Invalid inspiration image or total upload exceeds 4 MB. Reduce image size.');
  const key='inspiration/'+randomUUID();keys.push(key);uploads.push({key,bytes,type:item.type});
 }
 return {keys,uploads};
}
export async function storeInspiration(store,plan){const written=[];try{for(const item of plan.uploads){await store.put(item.key,item.bytes,{httpMetadata:{contentType:item.type}});written.push(item.key);}}catch(e){await Promise.allSettled(written.map(k=>store.delete(k)));throw e;}return written;}
