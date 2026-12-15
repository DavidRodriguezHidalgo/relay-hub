# La mesa de neón en la lluvia — diseño

La oficina de Relay pasa de tarjetas planas a una escena 3D: tu mesa en un apartamento a oscuras,
con neón magenta y cian y un ventanal a una ciudad lluviosa, donde cada cosa del día es un objeto.
Inspirado en la sensación de Clayday (github.com/YaraDebian/clay-studio), no en su aspecto: aquí es
una mesa cyberpunk, no un taller.

Boceto elegido: `2026-12-15-neon-desk-mockup.html`, opción «Neón en la lluvia»
(`data-choice="lluvia"`). Ábrelo en un navegador; las otras dos opciones de ese archivo se
descartaron.

## Por qué

El usuario quiere abrir Relay por la mañana y entender el día de un vistazo, en un sitio acogedor.
Hoy la oficina es una lista de tarjetas que hay que leer. Lo que le atrae es la sensación, no
funciones nuevas.

## Objetivos

1. **Ver el día de un vistazo**: qué reunión viene, qué PR tiene el CI en rojo, qué agente o
   sesión te espera, sin leer texto. El estado se ve por la luz y el color.
2. **Una escena acogedora**: apartamento a oscuras, neón magenta y cian, halo LED tras los monitores
   y bajo la mesa, dos monitores, teclado iluminado, cascos, planta, mechs que brillan según su
   estado, y un ventanal a una ciudad con carteles luminosos bajo la lluvia, con reflejos sobre la
   mesa, como en el boceto.
3. **Llegar a cada cosa desde su objeto**: al pulsar un objeto se abre lo mismo que hoy.
4. **La vista de tarjetas de hoy sigue a un clic** como «Vista lista».

## No objetivos

- Fuentes de datos nuevas (Slack, correo, plan del día, limpieza del Mac). Solo lo que Relay ya
  sabe.
- Moverse libremente por la escena (andar, girar la cámara a mano). Cámara fija con, como mucho,
  un leve movimiento.
- Modelos 3D externos, texturas o sonidos.
- Personalizar la mesa (mover objetos, elegir colores).

## Anti-objetivos (fallaría aunque funcione)

- Que el estado no se entienda sin pasar el ratón por encima o leer letra pequeña.
- Que algo que hoy se puede hacer desde la oficina deje de poderse hacer.
- Que la escena gaste batería o CPU con la ventana oculta o sin cambios.
- Que con teclado o lector de pantalla no se llegue a nada: para eso está «Vista lista».
- Que copie el aspecto de Clayday.

## Lo que hay en la mesa

Cada objeto refleja datos que la oficina ya tiene (`Floor.tsx` recibe todo esto hoy):

| Objeto | Datos | Estado por la luz | Al pulsarlo |
| --- | --- | --- | --- |
| Calendario de mesa | `meetings` | la próxima reunión resaltada; la que está en curso, más viva | abre la sala de reuniones (`MeetingRoom`) en un panel |
| Carpetas en un archivador | `prs.prs` | cada carpeta lleva «#número título» y una pestaña de luz corta al principio de su fila: roja, ámbar, verde o azul; post-it rojo «CI» al final de la fila en las de CI rojo; la tira de la base solo se enciende cuando no se pueden leer los PRs | panel con la fila del PR de `DeskPrs`, con «Arreglar con agente» / «Ver agente» |
| Mechs | `agents` | brillo de trabajo mientras trabajan; ámbar y brazo levantado cuando te esperan; verde al terminar | abre la conversación del agente (`onSelectAgent`) |
| Base de mechs vacía | — | — | lanzar agente (`IssuePicker`) |
| Ventanas en el monitor | `sessions` y `activityOf` | color según Trabajando / Te espera / Abierta, parada / Falló | abre la sesión (`onSelectSession`) |
| Bandeja de entrada | `waits` y permisos de sesiones | una nota por cosa pendiente; vacía si nada | panel con `DeskWaits` y `ApprovalsDrawer` |
| Ventanal a la ciudad | la hora real | la ciudad y la lluvia de día, al atardecer o de noche según el reloj; los neones siempre encendidos | — |

Cuando hay más cosas de las que caben (por ejemplo, 12 sesiones), la escena muestra las más
urgentes y un indicador «+N»; el resto está en el panel o en «Vista lista».

Un objeto con atención pendiente (CI rojo, te espera) tiene que verse desde la posición de la
cámara sin moverla.

## Vistas

- **Mesa** es la vista por defecto de la oficina.
- **Vista lista** es el `Floor` de hoy, sin cambios. Un botón visible cambia entre las dos, y la
  elección se recuerda entre aperturas.
- Los paneles que abren los objetos reutilizan los componentes de hoy (`MeetingRoom`, `DeskPrs`,
  `DeskWaits`, `ApprovalsDrawer`, `IssuePicker`); no se reescriben.

## Restricciones

- Electron 44, React 19, Vite 7, Tailwind 4. three.js entra como dependencia empaquetada, no desde
  un CDN: la app funciona sin conexión.
- La escena no puede depender de WebGL en los tests de Vitest (jsdom no lo tiene). Lo que decide
  qué se ve (qué objetos, qué estado, qué color) se separa de lo que lo dibuja y se prueba aparte.
- Si WebGL no está disponible, la oficina abre en «Vista lista» y lo dice.
- La escena se para cuando la ventana no está visible, y solo anima mientras algo se mueve
  (un agente trabajando, el vapor de la taza); con `prefers-reduced-motion` no anima.
- Los e2e actuales buscan las regiones «Tu mesa», «Zona de agentes» y «Sesiones»: tienen que
  seguir pasando, cambiando a «Vista lista» si hace falta.
- Datos de prueba en capturas y vídeos; nunca datos reales del usuario.

## Enfoques

- **A. Escena 3D con three.js en Relay** (elegido). La más acogedora: profundidad, luz y brillo
  que cambian con el estado y la hora. Lo más caro de hacer y mantener, y necesita «Vista lista»
  para la accesibilidad.
- **B. Mesa ilustrada en 2D (SVG y CSS) en Relay.** Más barata, accesible por sí misma, pero sin
  profundidad. Se descartó: el usuario quiere la sensación del 3D.
- **C. Un artefacto aparte, como Clayday.** No toca la app, pero duplica datos y obliga a abrir
  dos sitios. Se descartó.

El usuario eligió A, y después el ambiente «Neón en la lluvia» frente a otros (madera cálida,
nórdico, nocturno con flexo, RGB neón, blanco con RGB suave, arcade retro, taller de hacker,
hologramas limpios).

## Decidido por el usuario

- Lo que importa es la sensación de una mesa acogedora que se entienda de un vistazo.
- Escena 3D (enfoque A).
- Ambiente «Neón en la lluvia».
- La mesa es la vista principal; las tarjetas siguen a un clic como «Vista lista».
- La interfaz (escena, materiales, animación) la construye un agente con el modelo Fable.
- El GIF del README se regraba sobre la mesa dentro de este trabajo (`e2e/readme-gif.spec.ts`,
  con datos de prueba).

## Propuesto por mí (sin objeción del usuario)

- Los objetos y su correspondencia de la tabla de arriba.
- Al pulsar un objeto se abre lo mismo que hoy.
- La ventana sigue la hora real aunque el cuarto sea oscuro.

## Decisiones de construcción (mías, tras la revisión)

- **Todo estado de hoy tiene su luz.** Agentes: `starting` y `working` brillan en movimiento;
  `needs-you`, `stuck` e `interrupted` van en ámbar con el brazo levantado (las tres piden algo de
  ti); `done` y `merged` en verde; `retired` no aparece. El aviso «CI rojo» del puesto de un agente
  es un post-it rojo en su mech, y el agente enfocado (`focusedId`) se marca igual que al pasar el
  ratón. PRs: cada carpeta lleva «#número título», sin el nombre del repo, y una pestaña de luz
  corta al principio de su fila: CI rojo en rojo latiendo, con un post-it «CI» al final de la fila;
  `ci-running` en ámbar parpadeando despacio; verde en verde; `review-requested` con una luz azul.
  Calendario: sin acceso o con error, una luz de aviso en el calendario que abre el panel con el
  mismo mensaje de hoy. Errores de PRs: la tira de la base del archivador se enciende en ámbar, y
  solo entonces.
  Con nada pendiente, la bandeja vacía.
- **Urgencia y «+N».** Orden: te espera (agentes `needs-you`/`stuck`/`interrupted`, sesiones
  «Te espera», permisos), luego fallos (CI rojo, sesiones «Falló»), luego trabajando, luego el
  resto; dentro de cada grupo, lo más reciente primero. Caben 6 mechs, 6 carpetas, 6 ventanas
  repartidas en los dos monitores y 5 notas en la bandeja. Lo que no cabe sale como «+N» en ese
  objeto, y su panel lista todo, también lo oculto.
- **Paneles.** Un solo panel a la vez, lateral, sobre la escena. Reciben los mismos datos y
  callbacks que `Floor`: el filtro de permisos que ya son esperas de un agente pasa a una función
  compartida que usan `Floor` y la mesa. Un clic de notificación (`focusAgent`) cierra el panel y
  abre la conversación, como hoy cierra el selector.
- **Conversaciones.** Abrir un agente o una sesión cambia la oficina por su conversación, como
  hoy. La escena 3D se queda montada (oculta y parada) mientras tanto, para no recrear el contexto
  WebGL; al volver, la mesa aparece sin panel abierto.
- **Vista recordada** en `localStorage`, como el tema (`theme.ts`). Sin WebGL al arrancar, o si el
  contexto se pierde y no se recupera, se muestra «Vista lista» con un aviso, sin cambiar la vista
  guardada.
- **Accesibilidad y tests.** Cada objeto de la escena tiene un botón real del DOM encima (invisible,
  con su nombre accesible y foco visible), así que teclado, lector de pantalla y e2e funcionan
  también en la mesa. Los e2e de hoy cambian a «Vista lista» con un paso explícito; un e2e nuevo
  comprueba la mesa.
- **three.js** a la última versión estable, como dependencia de `apps/desktop`, cargada solo al
  mostrar la mesa (import dinámico).
- **Parar la escena**: con `visibilitychange` y con el aviso `windowShown` que el proceso principal
  manda al minimizar, ocultar, restaurar o mostrar la ventana, porque una ventana minimizada no
  siempre queda marcada como oculta; también mientras hay una conversación abierta. Mientras anima
  dibuja como mucho 30 fotogramas por segundo. `prefers-reduced-motion` se sigue mientras la app
  está abierta: al activarse, la escena se para con todas las luces fijas. La luz de la hora se
  recalcula una vez por minuto con un único fotograma.

## Lo que queda para quien lo construya

- La geometría, los materiales y la animación exactos, partiendo del boceto. La luz bajo el borde
  de la mesa debe ser un halo suave, no un rectángulo plano de color.
- Cómo se dibujan los paneles sobre la escena (lateral, flotante) mientras reutilicen los
  componentes de hoy.
- Cómo se marca el objeto bajo el ratón y cómo se muestra el «+N».
