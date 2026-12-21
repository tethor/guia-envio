/**
 * Worker de Cloudflare (plan gratis) que recibe el formulario de envíos
 * y manda los datos + imágenes a un chat de Lark usando la API de bot.
 *
 * Variables de entorno (Settings → Variables and Secrets):
 *   LARK_APP_ID       App ID de la app de Lark
 *   LARK_APP_SECRET   App Secret de la app de Lark
 *   LARK_RECEIVE_ID   ID del destino (chat_id por defecto, o email/open_id)
 *   LARK_RECEIVE_TYPE Opcional: chat_id (default) | email | open_id | user_id
 *   ALLOWED_ORIGIN    Opcional: https://envios.pocapay.com (default)
 */

const LARK_API = 'https://open.larksuite.com/open-apis';
const MAX_IMAGES = 5;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // límite de Lark para imágenes

const FIELDS = [
  'Nombre completo',
  'Lista de productos',
  'Destinatario',
  'Calle y número',
  'Colonia',
  'Ciudad',
  'Estado',
  'Código postal',
  'Teléfono o contacto',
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
    for (const img of images) {
      if (!String(img.type || '').startsWith('image/')) {
        return json({ error: 'Only images are allowed' }, 400, cors);
      }
      if (img.size > MAX_IMAGE_BYTES) {
        return json({ error: 'Image too large (max 10 MB)' }, 400, cors);
      }
    }

    if (!env.LARK_APP_ID || !env.LARK_APP_SECRET || !env.LARK_RECEIVE_ID) {
      return json({ error: 'Missing Lark configuration' }, 500, cors);
    }

    try {
      const token = await getTenantToken(env);

      const lines = ['📦 Nueva solicitud de envío – POCAPAY GO', ''];
      for (const label of FIELDS) {
        const v = value(label);
        if (v) lines.push(`${label}: ${v}`);
      }
      if (images.length) {
        lines.push('', `🖼️ ${images.length} imagen${images.length === 1 ? '' : 'es'} adjunta${images.length === 1 ? '' : 's'}`);
      }

      await sendMessage(token, env, 'text', { text: lines.join('\n') });

      for (const img of images) {
        const imageKey = await uploadImage(token, img);
        await sendMessage(token, env, 'image', { image_key: imageKey });
      }

      return json({ ok: true }, 200, cors);
    } catch (err) {
      return json({ error: err && err.message ? err.message : 'Lark error' }, 502, cors);
    }
  },
};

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

async function uploadImage(token, file) {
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

async function sendMessage(token, env, msgType, content) {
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
