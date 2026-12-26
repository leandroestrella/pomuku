🇬🇧 [English](README.md) · 🇮🇹 [Italiano](README.it.md) · 🇪🇸 Español

# {{app}}

Una pequeña app web construida sobre [pomuku](https://github.com/leandroestrella/pomuku):
inicio de sesión con Google, una base de datos rápida propia y una hoja de
cálculo de Google que es tuya, sincronizada con ella en ambos sentidos.

```
server/        el backend: un Cloudflare Worker con una base de datos D1
  src/schema.ts    el modelo de datos; cada tabla refleja una pestaña de la hoja
  src/worker.ts    la app: las rutas de pomuku más las propias de la app
  src/testing.ts   el backend tal como lo ejecutan las pruebas
  migrations/      las tablas de la base de datos, generadas a partir del esquema
web/           la app web: Vite y React, sobre los paquetes ui, auth, data e i18n de pomuku
apps-script/   el script de la hoja: su menú Sync, subido con clasp
```

## Pruébala

Necesitas Node 22.18 o posterior.

```bash
cd server && npm install && npm test
cd ../web && npm install && npm run dev
```

Sin la dirección de un backend la app web funciona con datos de ejemplo,
guardados en la página: sin Cloudflare, sin Google, sin guardar nada. Instala
`server/` antes que `web/`: la app web toma los tipos de las filas y la
validación de los formularios de `server/src/schema.ts`.

## Dos instancias: dev y producción

Como toda app sobre pomuku, esta funciona dos veces: una instancia **dev** sobre
una copia de la hoja, que el desarrollo y las pruebas pueden romper, y la de
**producción** sobre la hoja real. Cada una tiene su worker, su base de datos,
su hoja y su secreto. La configuración real está en archivos que git ignora,
creados junto con la app:

| | dev | producción |
| --- | --- | --- |
| worker y base de datos | `{{app}}-dev` | `{{app}}` |
| configuración del worker | `server/wrangler.dev.local.jsonc` | `server/wrangler.local.jsonc` |
| secreto de la sincronización | `server/.dev.vars` | `server/.prod.vars` |
| configuración de la app web | `web/.env.development.local` | `web/.env.production.local` |
| proyecto del script de la hoja | `apps-script/.clasp.json` | `apps-script/.clasp.prod.json` |

`server/wrangler.jsonc` queda en el repositorio con todos los valores vacíos: es
de donde copia quien clona, y lo que leen las pruebas y `npm run build`.

Los pasos de abajo son para quien ya lo hizo antes. La guía de pomuku,
[instala la tuya](https://github.com/leandroestrella/pomuku/blob/master/docs/deploy-your-own.es.md),
recorre cada página y cada clic, para una sola instancia, y dice qué comprobar
después de cada paso.

### 1. Cloudflare

Necesitas una cuenta de Cloudflare; basta el plan gratuito.

```bash
cd server
npx wrangler login
npx wrangler d1 create {{app}}-dev     # imprime un database_id para wrangler.dev.local.jsonc
npx wrangler d1 create {{app}}         # y uno para wrangler.local.jsonc
```

### 2. El inicio de sesión con Google

En [Google Cloud](https://console.cloud.google.com/apis/credentials), un
**ID de cliente OAuth** de tipo *aplicación web*, con los orígenes de la app web
como orígenes de JavaScript autorizados (`http://localhost:5173` para dev, la
dirección del sitio para producción). El ID de cliente es público: va tanto en
la configuración del worker como en la de la app web.

### 3. La configuración

En cada `wrangler.*local.jsonc`:

| Ajuste | Valor |
| --- | --- |
| `database_id` | de `d1 create` |
| `GOOGLE_CLIENT_ID` | el ID de cliente OAuth |
| `ALLOWED_ORIGINS` | los orígenes de la app web, separados por comas: `http://localhost:5173` para dev, el del sitio para producción |
| `ADMIN_EMAILS` | tu propio email: admin incluso con la pestaña `Users` vacía |
| `SHEET_ID` | el ID de la hoja de la instancia, de su dirección |

Copia `web/.env.example` a `web/.env.development.local` y a
`web/.env.production.local`, con la dirección del worker de cada instancia y el
ID de cliente. `npm run dev` lee el primero, `npm run build` el segundo.

### 4. El despliegue

```bash
npm run migrate:dev && npm run deploy:dev    # la instancia dev
npm run migrate && npm run deploy            # la de producción
```

Cada despliegue imprime la dirección del worker. Después construye la app web
con `cd ../web && npm run build` y pon `web/dist/` en cualquier hosting
estático.

### 5. La hoja

Crea dos hojas de cálculo, una copia dev y la real, cada una con una pestaña
`Items` (encabezados `ID`, `Name`, `Note`, `Done`, `Archived`) y una pestaña
`Users` (`Email`, `Name`, `Language`, `Role`); en una hoja vacía las crea la app
sola, `Users` con tu primer inicio de sesión e `Items` con el primer elemento
guardado. Las columnas se encuentran por su encabezado, así que pueden ir en
cualquier orden, y puede haber otras al lado.
Después, para cada una:

1. **Una cuenta de servicio.** En Google Cloud, un proyecto con la **Google
   Sheets API** y la **Google Drive API** activadas, y una cuenta de servicio
   con una clave JSON. Una sola cuenta puede servir a las dos hojas.
2. **Comparte la hoja** con el email de la cuenta de servicio, como **editor**.
3. **Los secretos del worker:**

   ```bash
   npx wrangler secret put GOOGLE_SERVICE_ACCOUNT -c wrangler.dev.local.jsonc   # pega todo el JSON de la clave
   npx wrangler secret put SYNC_SECRET -c wrangler.dev.local.jsonc              # el de .dev.vars
   ```

   y lo mismo con `-c wrangler.local.jsonc` y `.prod.vars` para producción.
4. **El script de la hoja.** Copia `apps-script/.clasp.example.json` a
   `apps-script/.clasp.json` con el ID del proyecto de Apps Script de la hoja
   dev (Extensiones → Apps Script → Configuración del proyecto), y a
   `.clasp.prod.json` con el de la real. `cd apps-script && npm install && npm run login`,
   después `npm run push` (dev) y `npm run push:prod`. En cada proyecto,
   define dos propiedades del script (Configuración del proyecto → Propiedades
   del script): `SYNC_URL` (`https://<la dirección del worker>/api/v1/sync`) y
   `SYNC_SECRET`. Recarga la hoja: aparece un menú **Sync**.
5. **Sync → Sync now.** Con filas ya en la hoja esta es la primera
   importación; una fila sin `ID` recibe uno, escrito de vuelta en la hoja.

A partir de ahí un guardado en la app llega a la hoja unos segundos después, y
un cambio en la hoja llega a la app con el siguiente "Sync now" o cuando alguien
vuelve a abrirla. Un valor que la app no puede aceptar aparece en una pestaña
`Validation` hasta que se corrige. El
[readme del servidor](https://github.com/leandroestrella/pomuku/tree/master/packages/server#the-sheet)
de pomuku describe las reglas de la sincronización.

## Hacerla tuya

- **Los datos:** cambia `server/src/schema.ts`, después `npm run migrations` en
  `server/` escribe la siguiente migración; `npm run migrate:dev` y
  `npm run migrate` la aplican. Las migraciones solo añaden: una columna que el
  esquema ya no tiene se queda en la base de datos.
- **Los endpoints propios de la app:** en `server/src/worker.ts`, junto a
  `/summary`.
- **Las páginas:** `web/src/App.tsx`; las palabras, en English, Italiano y
  Español, en `web/src/strings.ts`; los colores en `web/src/index.css`; la
  mascota en `web/public/mascot.svg`.
- **Lo que la página carga de otros sitios:** la página compilada lleva una content
  security policy, así que el navegador rechaza cualquier script, imagen o petición
  que no sea de la app, de su backend o del inicio de sesión con Google. Algo nuevo
  se admite en `web/vite.config.ts`: `pomukuVite({ root: import.meta.dirname, csp:
  { img: ['https:'], connect: ['https://api.example.com'] } })`. `npm run dev` no
  tiene ninguna policy: compruébalo con `npm run build` y `npm run preview`.

## Comandos

```bash
# en server/
npm run dev            # el worker en localhost:8787, sobre una base de datos local (antes `npm run migrate:local`)
npm test               # todo el backend sobre un D1 local, contra una hoja guardada en memoria
npm run typecheck
npm run build          # empaqueta el worker sin desplegarlo
npm run migrations     # tras cambiar src/schema.ts: escribe el archivo de la siguiente migración
npm run migrate:dev    # aplica las migraciones a la base de datos dev; `migrate` para producción
npm run deploy:dev     # despliega el worker dev; `deploy` para producción

# en web/
npm run dev            # sobre el backend de .env.development.local, o con datos de ejemplo
npm test
npm run build          # con el backend de .env.production.local, en dist/
```

## Al día con pomuku

La app depende de los paquetes de pomuku en npm. Para pasar a una nueva versión,
lee su changelog, después `npm install @lndrstrll/pomuku-server@<versión>` en
`server/` y lo mismo para los paquetes `@lndrstrll/pomuku-*` en `web/`, y ejecuta
las pruebas. Un cambio en el script de la hoja se copia de
`server/node_modules/@lndrstrll/pomuku-server/sheet-script/Code.js` a
`apps-script/sync.js` (debajo de su primer comentario) y se sube de nuevo.

## Usar la app desde un asistente

El worker tiene un endpoint MCP, para que un asistente lea y cambie los datos
de la app con herramientas, en `https://<la dirección del worker>/api/v1/mcp`.
Un admin le crea un token de acceso (`POST /api/v1/tokens`, con un nombre y un
scope `read` o `write`), y el asistente lo envía con cada solicitud. Para
Claude Code:

```sh
claude mcp add --transport http {{app}} https://<la dirección del worker>/api/v1/mcp --header "Authorization: Bearer pmt_…"
```

Cada cambio que hace queda en el historial con el nombre del token, borrar una
fila pide confirmación, y cada token tiene un límite de 60 solicitudes por
minuto y 5.000 filas escritas por día. `https://<la dirección del worker>/api/v1/openapi.json`
describe toda la api para cualquier otra herramienta. El README del paquete de
servidor tiene los detalles.
