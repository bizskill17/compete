export const pageTitles={about:'About Compete',contact:'Contact Us',terms:'Terms & Conditions',privacy:'Privacy Policy',refund:'Cancellation & Refund Policy',guidelines:'Competition Guidelines',judging:'Judging & Evaluation Policy',prizes:'Prize Distribution Policy'};
export function validateWebsite(body){
 if(!body||typeof body!=='object')throw Error('Invalid website content.');
 const string=(v,max)=>{if(typeof v!=='string'||v.length>max)throw Error('Invalid or oversized website text.');return v.trim();};
 const out={headline:string(body.headline??'',160),intro:string(body.intro??'',600),contactEmail:string(body.contactEmail??'',254),contactPhone:string(body.contactPhone??'',60),seoTitle:string(body.seoTitle??'',100),seoDescription:string(body.seoDescription??'',250),pages:{},faq:[],sections:{}};
 if(out.contactEmail&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.contactEmail))throw Error('Enter a valid contact email.');
 for(const k of Object.keys(pageTitles))out.pages[k]=string(body.pages?.[k]??'',12000);
 for(const k of ['how','categories','stats','benefits','certificates','faq','cta'])out.sections[k]=body.sections?.[k]!==false;
 if(!Array.isArray(body.faq)||body.faq.length>20)throw Error('Maximum 20 FAQs.');
 out.faq=body.faq.map(x=>({question:string(x.question??'',200),answer:string(x.answer??'',1500)})).filter(x=>x.question&&x.answer);
 return out;
}
