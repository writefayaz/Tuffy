import nodemailer from 'nodemailer';

// Outgoing mail. Each installation supplies its own SMTP server in the environment; with
// none set, Tuffy sends no email and records no notifications.

export interface MailSettings {
  host: string;
  port: number;
  /** True for a connection that is encrypted from the start (usually port 465). */
  secure: boolean;
  user?: string;
  password?: string;
  from: string;
  /** The public address of this installation, used for links in emails. */
  appUrl: string;
}

export function mailSettings(env: Record<string, string | undefined> = process.env): MailSettings | null {
  if (!env.SMTP_HOST || !env.MAIL_FROM || !env.APP_URL) return null;
  const port = Number(env.SMTP_PORT) || 587;
  return {
    host: env.SMTP_HOST,
    port,
    secure: env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : port === 465,
    user: env.SMTP_USER || undefined,
    password: env.SMTP_PASSWORD || undefined,
    from: env.MAIL_FROM,
    appUrl: env.APP_URL.replace(/\/+$/, ''),
  };
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export type SendMail = (settings: MailSettings, mail: Mail) => Promise<void>;

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const sendWithSmtp: SendMail = async (settings, mail) => {
  const transport = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    auth: settings.user ? { user: settings.user, pass: settings.password ?? '' } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  try {
    await transport.sendMail({
      from: settings.from,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      // The same words as the text, with line breaks and links kept. Everything is escaped.
      html: `<div style="font-family:sans-serif;font-size:14px;line-height:1.5">${escape(mail.text)
        .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')
        .replace(/\n/g, '<br>')}</div>`,
    });
  } finally {
    transport.close();
  }
};

let sender: SendMail = sendWithSmtp;

export function sendMail(settings: MailSettings, mail: Mail): Promise<void> {
  return sender(settings, mail);
}

/** Tests replace the sender with a stand-in, or leave it to use a local test mail server. */
export function setSenderForTests(stub: SendMail | null): void {
  sender = stub ?? sendWithSmtp;
}
