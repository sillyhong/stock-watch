type MailKind = 'STOCK' | 'REUTERS';

function required(key: string): string {
  const value = process.env[key];
  if (!value || !value.trim()) throw new Error(`Missing mail configuration: ${key}`);
  return value;
}

export function getMailTransportOptions(kind: MailKind) {
  return {
    service: required(`${kind}_SMTP_SERVICE`).trim(),
    auth: {
      user: required(`${kind}_SMTP_USER`).trim(),
      pass: required(`${kind}_SMTP_PASSWORD`),
    },
  };
}

export function getMailAddresses(kind: MailKind) {
  return {
    from: required(`${kind}_SENDER_EMAIL`).trim(),
    to: required(`${kind}_RECIPIENT_EMAIL`).trim(),
  };
}

// Never propagate an SMTP response, envelope or credentials into app logs or APIs.
export function sanitizeMailError(error: unknown): Error {
  const allowed = new Set(['EAUTH', 'ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EENVELOPE', 'EMESSAGE', 'ECONFIG', 'EDNS', 'ECONNREFUSED', 'ETLS', 'EPROTOCOL', 'ESTREAM']);
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? (error as { code?: unknown }).code
    : undefined;
  return new Error(typeof code === 'string' && allowed.has(code) ? `邮件发送失败 (${code})` : '邮件发送失败');
}
