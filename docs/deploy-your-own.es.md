🇬🇧 [English](deploy-your-own.md) · 🇮🇹 [Italiano](deploy-your-own.it.md) · 🇪🇸 Español

# instala la tuya

cómo hacer funcionar una app sobre pomuku en tus propias cuentas, gratis: una de las cuatro que existen (georgie, linkulino, flax, cibetti), o una nueva creada con la plantilla. calcula una hora o dos. casi todo es pasar, una sola vez, por las páginas de google y de cloudflare.

lo que tendrás al final:

| parte | qué es | dónde vive |
| --- | --- | --- |
| el backend | un worker con una base de datos | tu cuenta de cloudflare, plan gratuito |
| la hoja | tus datos, para leer y editar | tu google drive |
| la app web | una carpeta de archivos estáticos | cualquier host estático; esta guía usa cloudflare pages, también gratuito |

no hay nada que programar: ningún cron, ningún activador por tiempo. lo que guardas va enseguida a la hoja, y la hoja se mira cuando alguien abre la app o pide una sincronización. la única excepción es linkulino, que ya trae en su configuración una tarea mensual que recrea los gastos recurrentes; la ejecuta cloudflare, y no hay nada que configurar.

## antes de empezar

- node 22.18 o posterior, y git
- una cuenta de [cloudflare](https://dash.cloudflare.com/sign-up), con el email confirmado. no hace falta tarjeta
- una cuenta de google

elige un nombre para tu app: letras minúsculas, cifras y guiones, como `my-app`. donde aquí abajo leas `my-app`, pon el tuyo.

ten a mano estos valores a medida que los reúnas. solo los dos últimos son secretos:

| valor | del paso |
| --- | --- |
| la dirección de la app web | 2 |
| el client id del inicio de sesión | 3 |
| el id de la hoja | 4 |
| el id de la base de datos | 5 |
| la dirección del worker | 5 |
| el archivo de clave de la cuenta de servicio | 3 |
| el secreto de sincronización | 5 |

## 1. consigue el código

**una app nueva:**

```sh
npm create @lndrstrll/pomuku my-app
cd my-app
```

**una app que existe:** haz un fork de su repo en github y clona tu fork. para georgie:

```sh
git clone https://github.com/<tú>/georgie my-app
cd my-app
```

en un fork, haz estas dos cosas antes de seguir:

- deja apagadas las github actions (en un fork nuevo ya lo están). los workflows suben al hosting del original, y solo funcionan con una configuración tuya.
- abre `web/index.html` y borra el `<script>` que está bajo el comentario "PostHog analytics", o tus visitas acabarán en las estadísticas del original. si la página tiene las líneas `og:url` y `og:image`, pon en ellas tu dirección.

después, en una app nueva o en un fork:

```sh
(cd server && npm install)
(cd web && npm install && npm run dev)
```

la app se abre en `http://localhost:5173` con datos de ejemplo. instala `server` antes que `web`: la app web usa su código. cuando la hayas visto, detenla con ctrl+c.

## 2. reserva la dirección de la app web

google y el backend necesitan saber dónde estará la app web, así que se elige primero. con cloudflare pages:

```sh
cd server
npx wrangler login
npx wrangler pages project create my-app --production-branch main
```

muestra la dirección, `https://my-app.pages.dev`, o una algo distinta si el nombre estaba ocupado. anótala exactamente, sin barra final.

con un host propio, usa su dirección (`https://app.example.com`) y omite el último comando. tiene que ser https: lo exige el inicio de sesión con google.

## 3. google: un inicio de sesión y un robot

los dos viven en un proyecto. créalo en [console.cloud.google.com](https://console.cloud.google.com/projectcreate), y comprueba que sea el seleccionado arriba en cada página que sigue.

**el inicio de sesión** es lo que usa el botón para entrar en la app.

1. abre [google auth platform](https://console.cloud.google.com/auth/overview) y pulsa **empezar**: cualquier nombre para la app, tu email, público **externo**.
2. en **público**, pulsa **publicar app**. mientras está en pruebas solo puede entrar quien añadas a mano a esa lista. la app solo le pide a google nombre y email, así que no hay ninguna revisión que esperar.
3. en **clientes**, crea un cliente de tipo **aplicación web**. en **orígenes autorizados de javascript** añade la dirección del paso 2 y `http://localhost:5173`. deja vacíos los uri de redireccionamiento.
4. copia el **client id** (termina en `.apps.googleusercontent.com`). es público. el client secret no se usa.

**el robot** es una cuenta de servicio: lee y escribe la hoja en nombre del backend, sin que nadie haya iniciado sesión.

1. habilita dos api: [google sheets](https://console.cloud.google.com/apis/library/sheets.googleapis.com) y [google drive](https://console.cloud.google.com/apis/library/drive.googleapis.com). a drive solo se le pregunta cuándo cambió la hoja por última vez.
2. en [cuentas de servicio](https://console.cloud.google.com/iam-admin/serviceaccounts), crea una. no necesita ningún rol en el proyecto.
3. ábrela, y después **claves → agregar clave → crear clave nueva → json**. se descarga un archivo. trátalo como una contraseña: guárdalo fuera de la carpeta del repo.
4. copia el email de la cuenta (termina en `.iam.gserviceaccount.com`).

si google dice que una política impide crear claves, el proyecto pertenece a una organización que las prohíbe. usa una cuenta de google personal, o pregunta a quien administre la organización.

## 4. la hoja

1. crea una [hoja vacía](https://sheets.new) y ponle nombre.
2. **compártela** con el email de la cuenta de servicio, como **editor**. déjala privada para todos los demás.
3. copia su id: la parte larga de la dirección, entre `/d/` y `/edit`.

no hay ninguna plantilla que copiar: la app crea sola sus pestañas, encabezados incluidos. la pestaña `Users` aparece tras tu primer inicio de sesión, y cada una de las demás con lo primero que guardes en ella. algunas apps quieren además algo escrito a mano; mira [cada app](#lo-que-añade-cada-app).

## 5. el backend

en `server/`, crea tu archivo de configuración. una app nueva ya lo tiene; en un fork:

```sh
cp wrangler.jsonc wrangler.local.jsonc
```

crea la base de datos, con el nombre que `database_name` tiene en ese archivo (en un fork, el de la app: `georgie`, por ejemplo):

```sh
npx wrangler d1 create my-app
```

muestra un `database_id`. si te ofrece añadirlo a la configuración, di que no y cópialo tú. completa `wrangler.local.jsonc`, que git ignora:

| ajuste | valor |
| --- | --- |
| `database_id` | el que acaba de mostrar |
| `GOOGLE_CLIENT_ID` | el client id del paso 3 |
| `ALLOWED_ORIGINS` | la dirección de la app web del paso 2, y después `,http://localhost:5173` |
| `ADMIN_EMAILS` | el email de tu cuenta de google. así entra la primera persona |
| `SHEET_ID` | el id del paso 4 |

cualquier otro ajuste es propio de la app, y puede quedarse como está. en un fork, `name` y `database_name` ya tienen el nombre de la app: déjalos.

después crea las tablas y pon en línea el worker:

```sh
npm run migrate
npm run deploy
```

en una cuenta nueva, el primer deploy te hace elegir un nombre `workers.dev`. luego muestra la dirección del worker, `https://my-app.<tu-nombre>.workers.dev`.

ahora los dos secretos. una app nueva tiene el secreto de sincronización en `server/.prod.vars`, después de `SYNC_SECRET=`; para un fork, crea uno con `openssl rand -hex 32`. el primer comando lee el archivo de clave, el segundo te pide pegar el secreto:

```sh
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT -c wrangler.local.jsonc < ~/Downloads/<el archivo de clave>.json
npx wrangler secret put SYNC_SECRET -c wrangler.local.jsonc
```

**comprueba:** `https://<la dirección del worker>/api/v1/health` se abre en el navegador y dice `"ok":true`.

cuando la app funcione, mueve el archivo de clave a un lugar seguro o bórralo. siempre puedes crear otra.

## 6. la app web

en `web/`, copia `.env.example` a `.env.production.local`, que git ignora, y complétalo. los dos valores son públicos:

```sh
VITE_API_URL=https://<la dirección del worker>
VITE_GOOGLE_CLIENT_ID=<el client id>
```

la dirección va sin `/api/v1` y sin barra final. después compila, y sube la carpeta `dist`:

```sh
npm run build
npx wrangler pages deploy dist --project-name my-app --branch main
```

en un host propio, sube en cambio el contenido de `dist/` a la carpeta del sitio, archivos ocultos incluidos (las apps traen un `.htaccess` para apache). cualquier ruta que no sea un archivo tiene que responder con `index.html`, o recargar una página da un 404; cloudflare pages lo hace solo.

estos valores quedan escritos en la build. si uno cambia, compila y sube de nuevo.

**comprueba:** abre la dirección de la app web y entra con la cuenta puesta en `ADMIN_EMAILS`. unos segundos después la hoja tiene una pestaña `Users` contigo dentro.

## 7. el menú de sincronización de la hoja

la app ya envía sus cambios a la hoja, y mira la hoja cuando alguien la abre. esto añade un menú para hacerlo al momento, después de editar la hoja.

1. en la hoja, **extensiones → apps script**. reemplaza lo que haya con todo el script de sincronización de la app: `apps-script/sync.js`, o `sheet-script/Code.js` en flax. guarda.
2. **configuración del proyecto → propiedades de la secuencia de comandos**, añade dos:

   | propiedad | valor |
   | --- | --- |
   | `SYNC_URL` | `https://<la dirección del worker>/api/v1/sync` |
   | `SYNC_SECRET` | el secreto de sincronización del paso 5 |

3. recarga la hoja. a los pocos segundos aparece un menú **Sync**. elige **Sync → Sync now**.

la primera vez google pide permiso y avisa de que no ha verificado la app. la app es el script que acabas de pegar: **configuración avanzada → ir a (no seguro)**, y permite. después elige otra vez **Sync now**.

**comprueba:** un pequeño mensaje en la hoja dice qué se tomó de ella. cambia una celda, sincroniza y recarga la app: el cambio está ahí.

**Sync → Sync by itself after edits** es opcional: hace que las ediciones lleguen a la app alrededor de un minuto después, sin que nadie lo pida.

## 8. deja entrar a otras personas

añade una fila por persona en la pestaña `Users`, con el email de su cuenta de google, y sincroniza. `admin` en `Role` permite gestionar personas y tokens de acceso; vacío es un miembro. quien puede editar la hoja puede cambiar esta pestaña, así que comparte la hoja solo con quien pueda decidir quién entra.

## lo que añade cada app

todo lo anterior es igual para todas. estas son las diferencias:

| app | antes de usarla | opcional |
| --- | --- | --- |
| una app nueva | nada | |
| [georgie](https://github.com/leandroestrella/georgie) | la pestaña `Zones` (tus categorías) y la pestaña `Lists` (dueños e idiomas), como en su [guía de la hoja](https://github.com/leandroestrella/georgie/blob/master/docs/sheet-setup.md) | [portadas en tu propio host](https://github.com/leandroestrella/georgie/blob/master/cpanel/README.md) |
| [linkulino](https://github.com/leandroestrella/linkulino) | en la pestaña `Users`, `A` y `B` en `Persona` para las dos personas que comparten gastos; algunas [categorías](https://github.com/leandroestrella/linkulino/blob/master/docs/sheet-setup.md#categorie) | |
| [flax](https://github.com/leandroestrella/flax) | [un host de archivos con php](https://github.com/leandroestrella/flax/blob/master/cpanel/README.md) para las cartas y tu perfil | [una clave para los borradores automáticos](https://github.com/leandroestrella/flax/blob/master/docs/ai-generation.md) |
| [cibetti](https://github.com/leandroestrella/cibetti) | una hoja construida por su propio script en lugar de una vacía: sigue los pasos 1 a 3 de [su guía](https://github.com/leandroestrella/cibetti/blob/master/docs/deployment.md#first-time-setup) y después [prepara la hoja](https://github.com/leandroestrella/cibetti/blob/master/server/README.md#connecting-the-sheet). su script ya queda en su sitio: en el paso 7 define solo las dos propiedades | [fotos en tu propio host](https://github.com/leandroestrella/cibetti/blob/master/cpanel/README.md), [importar recetas](https://github.com/leandroestrella/cibetti/blob/master/docs/recipe-import.md) |

las guías de las apps están en inglés.

## cuando algo no funciona

| lo que ves | lo que suele ser |
| --- | --- |
| la app muestra datos de ejemplo | la build no tenía `VITE_API_URL`. completa `web/.env.production.local`, compila y sube de nuevo |
| google dice `origin_mismatch`, o el botón no aparece | la dirección de la app web no está entre los orígenes de javascript del cliente, letra por letra. un cambio ahí tarda unos minutos |
| google dice que el acceso está bloqueado | el inicio de sesión sigue en pruebas (paso 3) |
| "not on the allowlist" | el email no está en `ADMIN_EMAILS` ni en la pestaña `Users`. después de cambiar la configuración, otra vez `npm run deploy` |
| la consola del navegador menciona cors | en `ALLOWED_ORIGINS` falta la dirección exacta de la app web: `https://`, sin barra final |
| todas las peticiones fallan con un error 500 | faltan las tablas: `npm run migrate` |
| a la hoja no llega nada | la hoja no está compartida con la cuenta de servicio como editor, una de las dos api no está habilitada, o `SHEET_ID` está mal. `npx wrangler tail -c wrangler.local.jsonc` muestra la respuesta de google mientras guardas algo |
| "the sync did not finish" en la hoja | `SYNC_URL` no termina en `/api/v1/sync`, o los dos secretos son distintos |
| algo no se carga, y la consola del navegador menciona una content security policy | la página compilada solo carga de sí misma, del inicio de sesión de google y del backend para el que se compiló. si la dirección del backend cambió, compila y sube de nuevo; cualquier otra cosa se admite en `csp`, en `web/vite.config.ts` |
| aparece una pestaña `Validation` (`Sync problems` en cibetti) | enumera las celdas que la app no pudo tomar, y por qué. corrígelas y sincroniza |

## después

- **cuánto cuesta:** nada, para una casa. el plan gratuito de cloudflare permite 100.000 peticiones y 100.000 filas escritas al día, y guardar algo escribe unas 10. más allá, las peticiones fallan hasta la medianoche utc; no se cobra nada.
- **actualizar:** en un fork, une los cambios del original, y después en `server/` ejecuta `npm install`, `npm run migrate` y `npm run deploy`, y en `web/` `npm install`, compila y sube. primero el backend. una app nueva pasa a una versión nueva de pomuku como dice su readme.
- **una segunda copia para hacer pruebas:** repite los pasos con otra hoja, otra base de datos y otro archivo de configuración (`wrangler.dev.local.jsonc`, con su propio `name`). una app nueva ya trae ese archivo y sus comandos (`npm run deploy:dev`).
- **escribirle desde telegram:** [el bot](../telegram/README.md) funciona con georgie, linkulino, flax y cibetti, las que tengas.
- **irse:** la hoja es una copia completa de tus datos, y sigue siendo tuya. `npx wrangler delete -c wrangler.local.jsonc` retira el worker, `npx wrangler d1 delete my-app` borra la base de datos para siempre.

**por qué no hay un botón "deploy to cloudflare":** el botón copia una carpeta de un repo y la pone en línea. una app es un backend y una app web que comparten código, y no funciona hasta que existe la parte de google: el botón ahorraría dos comandos y dejaría una copia sin su app web.
