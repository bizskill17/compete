export function emailReady(c) {
  return Boolean(c.EMAIL_FROM && ((c.SMTP_HOST && c.SMTP_USER && c.SMTP_PASSWORD) || c.RESEND_API_KEY));
}
export async function sendEmail(c, {to, subject, text}) {
  if (!emailReady(c)) throw new Error('Email service not configured');
  if (c.SMTP_HOST && c.SMTP_USER && c.SMTP_PASSWORD) {
    const {default: nodemailer} = await import('nodemailer');
    const secure = String(c.SMTP_SECURE ?? 'true').toLowerCase() === 'true';
    const port = Number(c.SMTP_PORT || (secure ? 465 : 587));
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid SMTP port');
    const transporter = nodemailer.createTransport({host:c.SMTP_HOST,port,secure,requireTLS:!secure,auth:{user:c.SMTP_USER,pass:c.SMTP_PASSWORD},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000,disableFileAccess:true,disableUrlAccess:true});
    try {
      const result = await transporter.sendMail({from:c.EMAIL_FROM,to,subject,text});
      if (!result.accepted?.length) throw new Error('Email not accepted');
    } finally { transporter.close(); }
    return;
  }
  const response=await fetch('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+c.RESEND_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:c.EMAIL_FROM,to:[to],subject,text})});
  if(!response.ok)throw new Error('Email delivery failed');
}
