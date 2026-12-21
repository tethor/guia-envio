# Backend con Cloudflare Workers + Lark Mail (correo a `envios@pocapay.com`)

El formulario hace `POST` a un Worker de Cloudflare (plan gratis) y el Worker envía un **correo real** con todos los datos y las imágenes adjuntas a `envios@pocapay.com`, usando el **SMTP de Lark Mail** (`smtp.larksuite.com:465`). Sin servicios de terceros: solo Cloudflare Workers + Lark, y el código es abierto y vive en este repo (`worker.js` + `smtp.js`).

## 1. Preparar Lark Mail

1. En el **Admin Console de Lark** (solo admin): activa el acceso de terceros:
   - Email / Mail → Security settings → **Allow members to access Lark Mail using third-party email clients** (en chino: 邮箱 → 安全设置 → 权限控制 → 第三方邮箱客户端登录).
   - Aplica a tu usuario o a toda la organización.
2. En la **app de escritorio de Lark** (no funciona en web ni móvil):
   - Foto de perfil → **Settings → Email → Third-party email client login → Set Up Now**.
   - Elige un dispositivo → **Generate** y copia la **contraseña dedicada**.
   - Ahí mismo aparecen los servidores:
     - SMTP: `smtp.larksuite.com`, SSL, puerto `465`
     - IMAP: `imap.larksuite.com`, SSL, puerto `993`
3. Verifica que el buzón `envios@pocapay.com` exista como usuario de Lark Mail (o usa tu dirección de Lark Mail como `SMTP_USER` y deja `MAIL_TO=envios@pocapay.com`; el correo se envía desde tu buzón y llega a `envios@pocapay.com`).

## 2. Actualizar el Worker en Cloudflare

1. Cloudflare → **Workers & Pages** → tu Worker (`guia-envio-lark`) → **Edit code**.
2. Borra el código anterior y pega todo el contenido de `worker/worker.js` (es un solo archivo, ya incluye el cliente SMTP). **Deploy**.
3. En **Settings → Variables and Secrets** agrega:

| Variable | Valor |
| --- | --- |
| `SMTP_USER` | `envios@pocapay.com` (o tu buzón de Lark Mail) |
| `SMTP_PASS` | contraseña dedicada de Lark (márcala como **Secret**) |
| `MAIL_TO` | `envios@pocapay.com` (opcional, es el default) |
| `MAIL_FROM` | opcional; default = `SMTP_USER` |
| `SMTP_HOST` | opcional; default `smtp.larksuite.com` |
| `SMTP_PORT` | opcional; default `465` (SSL) o `587` (STARTTLS) |
| `ALLOWED_ORIGIN` | `https://envios.pocapay.com` (o `*` para probar en local) |

Las variables `LARK_*` del bot pueden quedarse: si `SMTP_USER`/`SMTP_PASS` están definidos, el Worker manda correo; si no, usa el bot de Lark como respaldo.

### Opción B: AgentMail (si no puedes activar SMTP de Lark)

El Worker también soporta AgentMail (gratis 3,000 correos/mes, API con adjuntos). Variables:

| Variable | Valor |
| --- | --- |
| `AGENTMAIL_API_KEY` | API key de https://console.agentmail.to (Secret) |
| `AGENTMAIL_INBOX_ID` | ID del inbox, ej. `pocapay@agentmail.to` |
| `MAIL_TO` | `envios@pocapay.com` (default) |

Límite de AgentMail: 6 MB por correo completo (adjuntos + cuerpo), por eso en este modo el Worker acepta máx. 4 MB de imágenes en total. Prioridad: SMTP de Lark → AgentMail → bot de Lark.

## 3. Probar

```bash
curl -X POST 'https://guia-envio-lark.nestormoreno14.workers.dev/' \
  -H 'Origin: https://envios.pocapay.com' -H 'Accept: application/json' \
  -F 'Nombre completo=Prueba POCAPAY GO' \
  -F 'Lista de productos=Prueba (ignorar)' \
  -F 'attachments[]=@logo.png;type=image/png'
```

Debe responder `{"ok":true}` y llegar el correo a `envios@pocapay.com` con el texto y `logo.png` adjunto.

## Notas

- El formulario ya apunta al Worker (`FORM_ENDPOINT` en `index.html`); no hay que tocar el HTML.
- Imágenes: el navegador redimensiona a 1600 px y recomprime a WEBP (~82%) las fotos de más de 350 KB antes de enviarlas; GIF se envía tal cual. Límite final: 5 imágenes, 4 MB en total (tope de AgentMail: 6 MB por correo). Con SMTP de Lark el Worker acepta hasta 5 MB c/u y 20 MB totales si amplías los límites en `index.html`.
- El Worker habla SMTP sobre TLS con `cloudflare:sockets` (el puerto 25 está bloqueado en Workers, pero 465/587 sí funcionan).
- Plan gratis de Cloudflare Workers: 100,000 peticiones/día. Lark Mail no cobra por SMTP.
- Si el admin no puede activar el acceso de terceros, la alternativa oficial de Lark es la **Mail API** (`POST /open-apis/mail/v1/user_mailboxes/:id/messages/send`, con `user_access_token` OAuth y scope `mail:user_mailbox.message:send`, adjuntos en base64url). Requiere flujo OAuth + refresh token, por eso no es la opción por defecto.
- Si el correo empieza a fallar por tamaño/CPU en el plan gratis, baja el máximo de imágenes en `index.html` y `worker.js` o pasa a Workers Paid ($5/mes, 5 min de CPU).
