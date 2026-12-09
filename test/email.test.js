import {test} from 'node:test';
import assert from 'node:assert/strict';
import {emailReady,sendEmail} from '../server/email.js';
test('email readiness requires sender and complete provider credentials',()=>{
 assert.equal(emailReady({}),false);
 assert.equal(emailReady({EMAIL_FROM:'a@example.com',SMTP_HOST:'smtp.example.com',SMTP_USER:'a@example.com'}),false);
 assert.equal(emailReady({EMAIL_FROM:'a@example.com',SMTP_HOST:'smtp.example.com',SMTP_USER:'a@example.com',SMTP_PASSWORD:'secret'}),true);
 assert.equal(emailReady({EMAIL_FROM:'a@example.com',RESEND_API_KEY:'test'}),true);
});
test('unconfigured email fails without a network request',async()=>{
 await assert.rejects(sendEmail({}, {to:'a@example.com',subject:'test',text:'test'}),/not configured/);
});
