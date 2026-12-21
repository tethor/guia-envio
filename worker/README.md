# Backend gratis con Lark + Cloudflare Worker

Alternativa 100% gratis (sin tarjeta) a los servicios de formularios: el botón del formulario hace `POST` a un Worker de Cloudflare, y el Worker manda los datos y las fotos a un chat de Lark con la API oficial de bots.

- Cloudflare Workers plan gratis: 100,000 peticiones/día.
- Lark API: sin costo.
- El `App Secret` vive solo en el Worker, nunca en el HTML.

## 1. Crear la app de bot en Lark

1. Entra a https://open.larksuite.com/app → **Create app** (Custom App).
2. En **Features** activa **Bot**.
3. En **Permissions & Scopes** agrega:
   - `im:message` (enviar mensajes; o `im:message:send_as_bot`)
   - `im:resource` (subir imágenes)
   - `im:chat:readonly` (opcional, solo si vas a listar chats para obtener el `chat_id`)
4. En **Versions** crea una versión y publícala (si eres admin del workspace, apruébala tú).
5. Copia **App ID** y **App Secret** de **Credentials & Basic Info**.

## 2. Elegir el destino

**Opción A — chat de grupo (recomendada)**
1. Agrega el bot al grupo: ajustes del grupo → **Bots** → **Add bot**.
2. Obtén el `chat_id` (`oc_...`):

```bash
# 1) tenant_access_token
curl -X POST https://open.larksuite.com/open-apis/auth/v3/tenant_access_token/internal \
  -H "Content-Type: application/json" \
  -d '{"app_id":"cli_xxx","app_secret":"xxx"}'

# 2) chats donde está el bot
curl "https://open.larksuite.com/open-apis/im/v1/chats?page_size=20" \
  -H "Authorization: Bearer t-xxx"
```

Usa `LARK_RECEIVE_ID = oc_...` y deja `LARK_RECEIVE_TYPE` sin definir (por defecto `chat_id`).

**Opción B — directo a tu correo/usuario de Lark**
- Asegúrate de que la app esté disponible para tu usuario (Version Management → Availability).
- `LARK_RECEIVE_TYPE = email`
- `LARK_RECEIVE_ID = tu-correo@de-lark.com`

## 3. Desplegar el Worker

> **Importante:** no uses la pantalla "Cargar e implementar / arrastre sus archivos estáticos": ese cargador es para sitios estáticos (Pages/Workers Assets) y no para el código del Worker. `worker.js` es un módulo de Worker (`export default { fetch }`).

**Ruta A — editor del dashboard (sin instalar nada)**
1. Entra a https://dash.cloudflare.com → **Workers & Pages** → **Create** → **Worker** (plantilla "Hello World" / "Create Worker").
2. Ponle nombre y **Deploy**.
3. Abre **Edit code**, borra el código de ejemplo, pega todo `worker/worker.js` y **Deploy**.
4. En **Settings → Variables and Secrets** agrega las variables de la tabla de abajo.

**Ruta B — wrangler desde el repo**
```bash
cd worker
npx wrangler login
npx wrangler deploy
npx wrangler secret put LARK_APP_ID
npx wrangler secret put LARK_APP_SECRET
npx wrangler secret put LARK_RECEIVE_ID
# opcionales:
npx wrangler secret put LARK_RECEIVE_TYPE
npx wrangler secret put ALLOWED_ORIGIN
```
`wrangler.toml` ya está en `worker/`; si el nombre `guia-envio-lark` ya existe en tu cuenta, cámbialo.

**Variables (en Settings → Variables and Secrets si usas la Ruta A):**

| Variable | Valor |
| --- | --- |
| `LARK_APP_ID` | `cli_...` |
| `LARK_APP_SECRET` | secreto (márcalo como Secret) |
| `LARK_RECEIVE_ID` | `oc_...` o tu correo |
| `LARK_RECEIVE_TYPE` | opcional: `chat_id` (default) o `email` |
| `ALLOWED_ORIGIN` | `https://envios.pocapay.com` (o `*` para probar en local) |

Copia la URL del Worker (`https://tu-worker.tu-subdominio.workers.dev` o `https://guia-envio-lark.<tu-subdominio>.workers.dev`).

## 4. Conectar el formulario

En `index.html`:

```js
const FORM_ENDPOINT = 'https://tu-worker.tu-subdominio.workers.dev';
```

Haz commit y push. Al enviar el formulario, el bot publica en Lark el resumen y luego cada imagen.

## Notas

- Límites de Lark: imágenes de hasta 10 MB (el formulario ya limita a 5 MB), 5 QPS al mismo chat.
- Si el tenant tiene DLP activo, Lark puede bloquear mensajes con teléfonos/correos en texto plano (error 230028); en ese caso usa Basin o un Worker que envíe correo.
- Para probar en local con `file://`, pon `ALLOWED_ORIGIN = *` temporalmente.
- `worker.js` no tiene dependencias: se puede versionar y auditar en este repo.
