const nodemailer = require('nodemailer');

const {
  SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_SECURE,
  MAIL_FROM, NOTIFY_EMAIL
} = process.env;

const enabled = Boolean(SMTP_HOST && NOTIFY_EMAIL);

const transport = enabled
  ? nodemailer.createTransport({
      host: SMTP_HOST,
      port: Number(SMTP_PORT) || 587,
      secure: SMTP_SECURE === 'true',
      auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined
    })
  : null;

if (!enabled) {
  console.log('[mail] SMTP_HOST or NOTIFY_EMAIL not set. Submissions are saved to the database but not emailed.');
}

const LABELS = {
  contact: 'Contact form',
  query: 'Question from the FAQ',
  careers: 'Careers application'
};

async function notify(kind, data) {
  if (!enabled) return false;
  const lines = Object.entries(data)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k[0].toUpperCase() + k.slice(1)}: ${v}`);
  await transport.sendMail({
    from: MAIL_FROM || SMTP_USER,
    to: NOTIFY_EMAIL,
    replyTo: data.email,
    subject: `[Leadplane] ${LABELS[kind] || kind}: ${data.name || data.email}`.replace(/[\r\n]+/g, ' '),
    text: lines.join('\n\n')
  });
  return true;
}

module.exports = { notify, enabled };
