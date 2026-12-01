import { logEvent } from './_security.js';

export interface OutboundEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  previewUrl?: string;
}

export async function sendTransactionalEmail(mail: OutboundEmail): Promise<{ delivered: boolean }> {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim() || 'ShadRox <no-reply@shadrox.cyou>';

  if (resendKey) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from,
          to: [mail.to],
          subject: mail.subject,
          html: mail.html,
          text: mail.text
        })
      });
      if (!response.ok) {
        logEvent('warn', 'email_delivery_failed', { status: response.status, subject: mail.subject });
        return { delivered: false };
      }
      return { delivered: true };
    } catch (error) {
      logEvent('error', 'email_delivery_error', { error, subject: mail.subject });
      return { delivered: false };
    }
  }

  // In development/test without a mail provider, emit a structured log entry without secrets.
  logEvent('info', 'email_dev_preview', {
    to: mail.to,
    subject: mail.subject,
    ...(process.env.NODE_ENV !== 'production' && mail.previewUrl ? { previewUrl: mail.previewUrl } : {})
  });
  return { delivered: false };
}
