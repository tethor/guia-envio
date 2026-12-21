/**
 * Worker de Cloudflare (plan gratis) que recibe el formulario de envios
 * y manda un correo con todos los datos e imagenes a envios@pocapay.com
 * usando Lark Mail (SMTP de Lark), sin servicios de terceros.
 *
 * Variables de entorno (Settings -> Variables and Secrets):
 *   SMTP_USER        Tu buzon de Lark Mail (ej. envios@pocapay.com)
 *   SMTP_PASS        Contrasena dedicada de cliente de terceros de Lark (secreto)
 *   SMTP_HOST        Opcional: smtp.larksuite.com (default)
 *   SMTP_PORT        Opcional: 465 (default, SSL) o 587 (STARTTLS)
 *   MAIL_FROM        Opcional: remitente (default: SMTP_USER)
 *   MAIL_FROM_NAME   Opcional: POCAPAY GO
 *   MAIL_TO          Opcional: envios@pocapay.com (default)
 *   ALLOWED_ORIGIN   Opcional: https://envios.pocapay.com (default)
 *
 * Opcion alternativa: AgentMail (https://agentmail.to) - gratis 3,000 correos/mes.
 *   AGENTMAIL_API_KEY   API key de AgentMail (secreto)
 *   AGENTMAIL_INBOX_ID  ID del inbox (ej. pocapay@agentmail.to)
 *   (limite de AgentMail: 6 MB por correo, asi que max. ~4 MB en imagenes)
 *
 * Respaldo: si no hay SMTP_USER/SMTP_PASS pero si LARK_*, envia el resumen
 * y las imagenes a un chat de Lark como bot (modo anterior).
 */

import { connect } from 'cloudflare:sockets';


const LARK_API = 'https://open.larksuite.com/open-apis';

const MAX_IMAGES = 5;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 20 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

const FIELDS = [
  'Nombre completo',
  'Lista de productos',
  'Destinatario',
  'Calle y n\u00famero',
  'Colonia',
  'Ciudad',
  'Estado',
  'C\u00f3digo postal',
  'Tel\u00e9fono o contacto',
  'Referencia',
];

export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || 'https://envios.pocapay.com',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Accept',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== 'POST') {
      return json({ error: 'Method not allowed' }, 405, cors);
    }

    let form;
    try {
      form = await request.formData();
    } catch (_) {
      return json({ error: 'Invalid form data' }, 400, cors);
    }

    const value = name => String(form.get(name) || '').trim();
    if (!value('Nombre completo') || !value('Lista de productos')) {
      return json({ error: 'Missing required fields' }, 400, cors);
    }

    const images = form.getAll('attachments[]').filter(
      f => typeof f === 'object' && f && f.size > 0
    );
    if (images.length > MAX_IMAGES) {
      return json({ error: `Too many images (max ${MAX_IMAGES})` }, 400, cors);
    }

    let totalBytes = 0;
    for (const img of images) {
      if (!ALLOWED_IMAGE_TYPES.includes(img.type)) {
        return json({ error: 'Only JPG, PNG, WEBP or GIF images are allowed' }, 400, cors);
      }
      if (img.size > MAX_IMAGE_BYTES) {
        return json({ error: 'Image too large (max 5 MB)' }, 400, cors);
      }
      totalBytes += img.size;
    }
    if (totalBytes > MAX_TOTAL_IMAGE_BYTES) {
      return json({ error: 'Images too large in total (max 20 MB)' }, 400, cors);
    }

    try {
      if (env.SMTP_USER && env.SMTP_PASS) {
        await sendEmail(env, value, images);
      } else if (env.AGENTMAIL_API_KEY && env.AGENTMAIL_INBOX_ID) {
        if (totalBytes > 4 * 1024 * 1024) {
          return json({ error: 'Images too large in total for AgentMail (max 4 MB)' }, 400, cors);
        }
        await sendAgentMail(env, value, images);
      } else if (env.LARK_APP_ID && env.LARK_APP_SECRET && env.LARK_RECEIVE_ID) {
        await sendToLark(env, value, images);
      } else {
        return json({ error: 'Missing SMTP configuration' }, 500, cors);
      }
      return json({ ok: true }, 200, cors);
    } catch (err) {
      return json({ error: err && err.message ? err.message : 'Send error' }, 502, cors);
    }
  },
};

/* -- CORREO VIA LARK MAIL (SMTP) -- */

async function sendEmail(env, value, images) {
  const from = env.MAIL_FROM || env.SMTP_USER;
  const fromName = env.MAIL_FROM_NAME || 'POCAPAY GO';
  const to = env.MAIL_TO || 'envios@pocapay.com';
  const subject = 'Nueva solicitud de env\u00edo \u2013 ' + value('Nombre completo');

  const fields = FIELDS.map(label => [label, value(label)]).filter(([, v]) => v !== '');

  const attachments = [];
  for (const img of images) {
    attachments.push({
      filename: img.name || 'imagen',
      contentType: img.type || 'application/octet-stream',
      bytes: new Uint8Array(await img.arrayBuffer()),
    });
  }

  await sendSmtpMail(connect, {
    host: env.SMTP_HOST || 'smtp.larksuite.com',
    port: Number(env.SMTP_PORT || 465),
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    from,
    fromName,
    to,
    subject,
    html: buildHtml(fields, images.length),
    text: buildText(fields, images.length),
    attachments,
  });
}

 async function sendAgentMail(env, value, images) {
  const to = env.MAIL_TO || 'envios@pocapay.com';
  const subject = 'Nueva solicitud de env\u00edo \u2013 ' + value('Nombre completo');
  const fields = FIELDS.map(label => [label, value(label)]).filter(([, v]) => v !== '');

  const attachments = [];
  for (const img of images) {
    attachments.push({
      filename: img.name || 'imagen',
      content_type: img.type || 'application/octet-stream',
      content: toBase64(new Uint8Array(await img.arrayBuffer())),
    });
  }

  const payload = {
    to: [to],
    subject,
    html: buildHtml(fields, images.length),
    text: buildText(fields, images.length),
  };
  if (attachments.length) payload.attachments = attachments;

  const url = `https://api.agentmail.to/v0/inboxes/${encodeURIComponent(env.AGENTMAIL_INBOX_ID)}/messages/send`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.AGENTMAIL_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error('AgentMail: ' + (detail || res.status).slice(0, 300));
  }
}

function buildText(fields, imageCount) {
  const lines = ['Nueva solicitud de env\u00edo \u2013 POCAPAY GO', ''];
  for (const [label, v] of fields) {
    lines.push(`${label}: ${v}`, '');
  }
  if (imageCount) {
    lines.push(`${imageCount} imagen${imageCount === 1 ? '' : 'es'} adjunta${imageCount === 1 ? '' : 's'} en este correo.`);
  }
  return lines.join('\n');
}

function buildHtml(fields, imageCount) {
  const rows = fields.map(([label, v]) => `
    <tr>
      <td style="padding:10px 14px;border-bottom:1px solid #FFE1EC;font-weight:700;color:#C0507A;white-space:nowrap;vertical-align:top;">${escapeHtml(label)}</td>
      <td style="padding:10px 14px;border-bottom:1px solid #FFE1EC;color:#1a1a1a;">${escapeHtml(v).replace(/\n/g, '<br>')}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html lang="es"><body style="margin:0;padding:24px;background:#FFF5F9;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;">
  <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #FFB0CC;border-radius:16px;overflow:hidden;">
    <div style="background:#FF3E82;color:#ffffff;padding:18px 22px;font-size:18px;font-weight:800;">
      \ud83d\udce6 Nueva solicitud de env\u00edo \u2013 POCAPAY GO
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:14px;">${rows}</table>
    <div style="padding:16px 22px;color:#888;font-size:12px;">
      ${imageCount ? `${imageCount} imagen${imageCount === 1 ? '' : 'es'} adjunta${imageCount === 1 ? '' : 's'} en este correo.` : 'Sin im\u00e1genes adjuntas.'}
      <br>Enviado desde el formulario de env\u00edos de POCAPAY GO.
    </div>
  </div>
</body></html>`;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* -- RESPALDO: BOT DE LARK -- */

async function sendToLark(env, value, images) {
  const token = await getTenantToken(env);

  const lines = ['\ud83d\udce6 Nueva solicitud de env\u00edo \u2013 POCAPAY GO', ''];
  for (const label of FIELDS) {
    const v = value(label);
    if (v) lines.push(`${label}: ${v}`);
  }
  if (images.length) {
    lines.push('', `\ud83d\uddbc\ufe0f ${images.length} imagen${images.length === 1 ? '' : 'es'} adjunta${images.length === 1 ? '' : 's'}`);
  }

  await sendLarkMessage(token, env, 'text', { text: lines.join('\n') });

  for (const img of images) {
    const imageKey = await uploadLarkImage(token, img);
    await sendLarkMessage(token, env, 'image', { image_key: imageKey });
  }
}

async function getTenantToken(env) {
  const res = await fetch(`${LARK_API}/auth/v3/tenant_access_token/internal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ app_id: env.LARK_APP_ID, app_secret: env.LARK_APP_SECRET }),
  });
  const data = await res.json();
  if (!res.ok || data.code !== 0) {
    throw new Error('Lark auth: ' + (data.msg || res.status));
  }
  return data.tenant_access_token;
}

async function uploadLarkImage(token, file) {
  const body = new FormData();
  body.append('image_type', 'message');
  body.append('image', file, file.name || 'imagen');

  const res = await fetch(`${LARK_API}/im/v1/images`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body,
  });
  const data = await res.json();
  if (!res.ok || data.code !== 0) {
    throw new Error('Lark image: ' + (data.msg || res.status));
  }
  return data.data.image_key;
}

async function sendLarkMessage(token, env, msgType, content) {
  const type = env.LARK_RECEIVE_TYPE || 'chat_id';
  const res = await fetch(`${LARK_API}/im/v1/messages?receive_id_type=${encodeURIComponent(type)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      receive_id: env.LARK_RECEIVE_ID,
      msg_type: msgType,
      content: JSON.stringify(content),
    }),
  });
  const data = await res.json();
  if (!res.ok || data.code !== 0) {
    throw new Error('Lark message: ' + (data.msg || res.status));
  }
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

/* -- CLIENTE SMTP (Worker-native, sin dependencias) -- */

async function sendSmtpMail(connect, opts) {
  const {
    host,
    port = 465,
    user,
    pass,
    from,
    fromName = 'POCAPAY GO',
    to,
    subject,
    html,
    text,
    attachments = [],
  } = opts;

  let socket = connect(
    { hostname: host, port },
    { secureTransport: port === 465 ? 'on' : 'starttls' }
  );
  await socket.opened;
  let session = new SmtpSession(socket);

  try {
    let res = await session.readResponse();
    expect(res, 220, 'greeting');

    res = await session.command('EHLO pocapay.com');
    expect(res, 250, 'EHLO');

    if (port !== 465 && /STARTTLS/i.test(res.lines.join('\n'))) {
      res = await session.command('STARTTLS');
      expect(res, 220, 'STARTTLS');
      const secureSocket = socket.startTls();
      await secureSocket.opened;
      socket = secureSocket;
      session = new SmtpSession(socket);
      res = await session.command('EHLO pocapay.com');
      expect(res, 250, 'EHLO (TLS)');
    }

    await authenticate(session, res.lines.join('\n'), user, pass);

    res = await session.command(`MAIL FROM:<${from}>`);
    expect(res, 250, 'MAIL FROM');

    res = await session.command(`RCPT TO:<${to}>`);
    if (res.code !== 250 && res.code !== 251) {
      throw smtpError('RCPT TO', res);
    }

    res = await session.command('DATA');
    expect(res, 354, 'DATA');

    const message = buildMime({ from, fromName, to, subject, html, text, attachments });
    await session.writeData(message);
    res = await session.readResponse();
    expect(res, 250, 'mensaje');

    try {
      await session.command('QUIT');
    } catch (_) { /* el servidor puede cerrar antes */ }

    return true;
  } finally {
    try {
      await socket.close();
    } catch (_) { /* ya cerrado */ }
  }
}

async function authenticate(session, ehloText, user, pass) {
  const caps = ehloText.toUpperCase();
  let res;

  if (caps.includes('PLAIN')) {
    res = await session.command('AUTH PLAIN ' + btoa('\0' + user + '\0' + pass));
    if (res.code === 235) return;
  }

  res = await session.command('AUTH LOGIN');
  if (res.code !== 334) throw smtpError('AUTH LOGIN', res);

  res = await session.command(btoa(user));
  if (res.code !== 334) throw smtpError('AUTH usuario', res);

  res = await session.command(btoa(pass));
  if (res.code !== 235) throw smtpError('AUTH contrase\u00f1a', res);
}

class SmtpSession {
  constructor(socket) {
    this.reader = socket.readable.getReader();
    this.writer = socket.writable.getWriter();
    this.decoder = new TextDecoder();
    this.encoder = new TextEncoder();
    this.buffer = '';
  }

  async readResponse() {
    const lines = [];
    for (;;) {
      let idx;
      while ((idx = this.buffer.indexOf('\n')) === -1) {
        const { value, done } = await this.reader.read();
        if (done) throw new Error('SMTP: conexi\u00f3n cerrada');
        this.buffer += this.decoder.decode(value, { stream: true });
      }
      const line = this.buffer.slice(0, idx).replace(/\r$/, '');
      this.buffer = this.buffer.slice(idx + 1);
      lines.push(line);
      if (/^\d{3}(?: |$)/.test(line)) {
        return { code: parseInt(line.slice(0, 3), 10), lines };
      }
    }
  }

  async command(cmd) {
    await this.writer.write(this.encoder.encode(cmd + '\r\n'));
    return this.readResponse();
  }

  async writeData(message) {
    const normalized = message.replace(/\r?\n/g, '\r\n');
    const stuffed = normalized.replace(/(^|\r\n)\./g, '$1..');
    await this.writer.write(this.encoder.encode(stuffed + '\r\n.\r\n'));
  }
}

function expect(res, code, step) {
  if (res.code !== code) throw smtpError(step, res);
}

function smtpError(step, res) {
  const detail = res.lines && res.lines.length ? res.lines[res.lines.length - 1] : '';
  return new Error(`SMTP ${step}: ${res.code} ${detail}`.trim());
}

/* -- MIME -- */

function buildMime({ from, fromName, to, subject, html, text, attachments = [] }) {
  const mixedBoundary = '----=_POCAPAY_' + randomId();
  const altBoundary = '----=_POCAPAY_ALT_' + randomId();
  const headers = [
    `From: ${formatAddress(fromName, from)}`,
    `To: <${to}>`,
    `Subject: =?UTF-8?B?${toBase64(new TextEncoder().encode(subject))}?=`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomId()}@pocapay.com>`,
    'MIME-Version: 1.0',
  ];

  const altPart = [
    `--${altBoundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(toBase64(new TextEncoder().encode(text || ''))),
    `--${altBoundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(toBase64(new TextEncoder().encode(html || ''))),
    `--${altBoundary}--`,
  ].join('\r\n');

  if (!attachments.length) {
    return [
      ...headers,
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      '',
      altPart,
      '',
    ].join('\r\n');
  }

  const parts = [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`,
    '',
    `--${mixedBoundary}`,
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    '',
    altPart,
  ];

  for (const att of attachments) {
    const filename = sanitizeFilename(att.filename);
    const asciiName = filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
    const type = att.contentType || 'application/octet-stream';
    parts.push(
      '',
      `--${mixedBoundary}`,
      `Content-Type: ${type}; name="${asciiName}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      '',
      wrap76(toBase64(att.bytes))
    );
  }

  parts.push('', `--${mixedBoundary}--`, '');
  return parts.join('\r\n');
}

function formatAddress(name, email) {
  const safeName = String(name || '').replace(/[\r\n"]/g, '');
  if (!safeName) return `<${email}>`;
  const ascii = /^[\x20-\x7E]*$/.test(safeName);
  const encoded = ascii ? `"${safeName}"` : `=?UTF-8?B?${toBase64(new TextEncoder().encode(safeName))}?=`;
  return `${encoded} <${email}>`;
}

function sanitizeFilename(name) {
  const base = String(name || 'imagen').split(/[\\/]/).pop();
  return base.replace(/[\r\n"\\]/g, '_').slice(0, 120) || 'imagen';
}

function wrap76(b64) {
  return b64.replace(/.{1,76}/g, '$&\r\n').replace(/\r\n$/, '');
}

function randomId() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function toBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
