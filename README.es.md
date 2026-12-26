<img src="assets/pomuku.gif" alt="mascota de pomuku" width=15%>

🇬🇧 [English](README.md) · 🇮🇹 [Italiano](README.it.md) · 🇪🇸 Español

# pomuku

la fuente común de la que crece una familia de pequeñas web apps: un mismo kit de interfaz, inicio de sesión, capa de datos y backend compartidos, para que cada app solo tenga que ser ella misma.

**pomuku** es un organismo imaginario: una fruta llena de semillas. una fruta, muchas plantas posibles. *pom-* viene del latín *pomum* y del italiano *pomo* (fruta), y de la granada, una sola fruta que guarda cientos de semillas. *-uku* no significa nada; está ahí para que la palabra suene pequeña, blanda y un poco rara, más criatura que empresa. algo entre una planta, un organismo de laboratorio y una máquina de hacer crecer apps.

> estado: en uso. los paquetes están en npm como `@lndrstrll/pomuku-*`, y las cuatro apps, georgie, linkulino, flax y cibetti, funcionan sobre ellos. [arquitectura](docs/architecture.md) (en inglés) cuenta qué se construyó y por qué.

## la idea

pomuku no contiene las apps. las hace crecer.

```mermaid
%%{init: {'theme': 'dark'}}%%
flowchart TD
    P((pomuku))
    P --> G[📚 georgie<br/>la biblioteca de casa]
    P --> L[💰 linkulino<br/>gastos compartidos<br/>y viajes]
    P --> F[🧵 flax<br/>postulaciones laborales]
    P --> C[🦉 cibetti<br/>la cocina: despensa,<br/>recetas, compras]
    P -.-> N[la próxima]
```

cada semilla lleva los mismos genes (inicio de sesión, capa de datos, sincronización con la hoja, api) y crece con su propia forma: sus datos, sus páginas, sus colores, su mascota y su nombre. las semillas no tienen por qué parecerse. pueden especializarse, mutar, cruzarse, o quedarse en pequeños experimentos. una puede caer y descansar, archivada, mientras las otras siguen creciendo.

## cómo se traduce la metáfora

| en la fruta | en el código |
| --- | --- |
| la fruta | pomuku: este repo y los paquetes que publica |
| los genes | lo que hereda cada app: kit de interfaz, inicio de sesión, capa de datos, núcleo del backend, sincronización con la hoja, api y mcp |
| una semilla | el repo de una app: su modelo de datos, páginas, tema y palabras |
| la pulpa | una base de datos pequeña y rápida que cada app lee y escribe |
| la cáscara | una hoja de google tuya: abrila, editala en bloque, o llevátela |
| una rama nueva | la próxima app, nacida de la plantilla |

la cáscara importa. estas apps nacieron con una hoja de google como única base de datos, así los datos estaban siempre a la vista y nunca encerrados en una app. pomuku mantiene esa promesa y se saca el costo de encima: las apps hablan con su propia base de datos y responden en milisegundos, mientras la hoja sigue siendo una copia viva y editable, como mucho un minuto atrás.

## qué hereda cada semilla

- 🌱 un kit de interfaz (componentes, tokens del tema, estados de carga y de reintento) que cada app pinta a su manera
- 🔑 inicio de sesión: google hoy, y un método nuevo escrito una vez llega a todas las apps
- ⚡ una capa de datos que abre con lo que el dispositivo ya tiene y actualiza en segundo plano
- 🗄 un backend chico con una base sqlite en el medio
- 📄 sincronización en los dos sentidos con una hoja de google: la app escribe en su base y la hoja se pone al día en menos de un minuto; los cambios en bloque hechos en la hoja vuelven a entrar
- 🤖 una api rest y un endpoint mcp por app, para que un asistente o cualquier otra herramienta pueda leerla y actuar con su propio token de acceso
- 💬 [un bot de telegram](telegram/README.md) para todas las apps a la vez: un mensaje, una foto o una nota de voz se convierte en un libro, un gasto, una candidatura o una línea de la lista de la compra
- 🌍 english, italiano y español
- 🏠 para instalar por cuenta propia: cada app es un repo público que puedes clonar y hacer funcionar en tus propias cuentas, gratis: [instala la tuya](docs/deploy-your-own.es.md) lo explica paso a paso

## empezar una app nueva

```sh
npm create @lndrstrll/pomuku mi-app
```

crea el repo de una app nueva con todo funcionando desde el primer commit: su backend con un esquema, migraciones y pruebas, una app web sobre los paquetes compartidos, el script de sincronización de la hoja, readmes en english, italiano y español, y la configuración de una instancia dev y otra de producción en archivos que git ignora. [packages/create-app](packages/create-app/README.md) dice qué contiene, e [instala la tuya](docs/deploy-your-own.es.md) cómo ponerla en línea.

## en una frase

> pomuku es un organismo generativo para el software: una fuente común de la que crecen apps independientes y que cualquiera puede instalar, cada una con sus datos en una hoja de cálculo que es tuya.

## licencia

[MIT](LICENSE)
