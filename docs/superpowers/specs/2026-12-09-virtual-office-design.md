# Oficina virtual — diseño

Relay Hub deja de ser una ventana para todas las sesiones de Claude Code y pasa a ser una
oficina virtual personal en el Mac: te avisa de tus reuniones para que nunca se te pase
una, te dice cuándo un PR te necesita, lista tus issues de Jira y te deja mandar agentes a
trabajar en ellas, contestarles y darles feedback, todo desde una sola pantalla con forma de
planta de oficina.

## Por qué

El usuario trabaja programando y no mira el calendario; las reuniones se le pasan porque
nada lo interrumpe a tiempo. Lo mismo ocurre con las reviews que le piden y con el CI que
falla en sus PRs: se entera tarde porque tiene que ir a buscarlo. Y quiere poder delegar
issues de Jira en agentes sin gestionar sesiones a mano.

La pantalla actual de tres columnas (lista de sesiones, historial, chat central) gira en
torno a las sesiones. La nueva gira en torno al día de trabajo: reunión, lo que te necesita,
agentes.

## Objetivos, por orden

1. **Que nunca se pase una reunión.** Es lo primero y lo que más pesa.
2. **Que los agentes sean de fiar.** Lanzar un agente sobre una issue, contestar lo que pida
   y darle feedback cuando termine tiene que funcionar siempre. Ningún aviso de un agente
   puede perderse.
3. **Enterarse a tiempo de los PRs:** review pedida y CI rojo.
4. **Ver las issues de Jira** asignadas, sin avisos.

## No objetivos (fuera de esta versión)

- Ver a los compañeros (presencia, quién está en reunión). Ayudaría, pero va después.
- Calendarios que no sean el de Google, y Teams.
- OAuth con Google.
- Leer el historial completo de la conversación de un agente.
- Todo lo que Relay hace hoy y no aparece aquí: chat central (orquestador), cambios a varias
  sesiones a la vez, lista de pendientes del panel izquierdo, Telegram, lista e historial de
  sesiones, tomar el control de una sesión abierta en la terminal. Se quitan.
- Oficina 3D, pixel art o metáforas que estorben la lectura.

## Anti-objetivos

Fracasa aunque técnicamente funcione si:

- No se puede lanzar un agente desde una issue, darle feedback o contestar lo que pide.
- Un agente se queda esperando una respuesta o un permiso y el usuario no se entera.
- Un agente interrumpido al salir de la app no se puede retomar donde estaba.
- Una reunión con enlace empieza y no ha saltado ningún aviso.

## La pantalla: planta de oficina

Una sola ventana que dibuja la oficina vista desde arriba, con tres zonas (la dirección C de
las maquetas, elegida por el usuario):

- **Sala de reuniones.** La próxima reunión. Apagada mientras falta tiempo; se ilumina y
  muestra una cuenta atrás cuando entra en la ventana de aviso. Botón **Entrar** que abre el
  enlace de la reunión (Meet o Zoom) en el navegador. Un evento sin enlace se muestra igual
  y avisa, sin botón.
- **Tu mesa.** Lo que te necesita: reviews que te piden, CI rojo en tus PRs, agentes
  esperando un permiso o una respuesta. Clic en un PR lo abre; los permisos y respuestas se
  resuelven allí mismo.
- **Zona de agentes.** Cada agente es un puesto con su issue (p. ej. FCT-1051) y su estado:
  trabajando, te necesita, terminado o atascado. Un puesto vacío **＋** abre la lista de
  issues de Jira para lanzar uno nuevo.

Estilo: limpio y con algo de personalidad: colores suaves, iconos o emojis para los
agentes, un brillo en la sala cuando toca reunión. Debe seguir leyéndose de un vistazo.

La maqueta de referencia está en
`.superpowers/brainstorm/95485-1796810288/content/layout.html` (opción C; no versionada).

## Reuniones

- **Fuente:** el Calendario del Mac (EventKit), donde el usuario ya tiene añadida su cuenta
  de Google del trabajo. La primera vez macOS pide permiso de calendario; no hay que
  configurar nada en Google.
- **Enlace:** se busca en la URL, la ubicación y la descripción del evento un enlace de
  `meet.google.com` o `zoom.us`. Google escribe ahí el enlace de Meet en los eventos que
  sincroniza al Mac.
- **Qué cuenta como reunión:** eventos con hora (no de día completo) que no hayas rechazado.
- **Cuándo avisa:** notificación del Mac unos minutos antes, con el título; otra al empezar.
  Al hacer clic en la notificación se abre el enlace. Un botón **Entrar** dentro de la
  notificación solo si la app firmada lo permite; no es requisito.
- **Lectura de EventKit:** con un pequeño helper en Swift empaquetado con su propio permiso
  de calendario, para que funcione tanto con `pnpm dev` como con la app compilada y sin
  firmar.
- **Refresco:** el calendario se lee cada minuto, así que si te mueven una reunión se ve
  enseguida (con el retraso que tenga la sincronización del Mac con Google, normalmente un
  par de minutos). Si en la práctica ese retraso hace perder avisos, el siguiente paso es
  OAuth con Google.

## PRs

- Conexión: el `gh` que el usuario ya tiene con sesión iniciada, como hoy.
- **CI rojo** en cualquiera de tus PRs abiertos → notificación + elemento en tu mesa.
- **Review pedida** en un PR de otra persona → notificación + elemento en tu mesa.
- Hoy `PrWatcher` vigila un PR por sesión cada 5 minutos; hay que ampliarlo para vigilar
  todos tus PRs abiertos y los PRs con review pedida a ti, estén ligados a un agente o no.
  `GhClient.listMyPrs()` ya existe.
- Cuando un agente tiene PR, su CI rojo se refleja también en su puesto.

## Jira

- Conexión: el `acli` que el usuario ya tiene autenticado (sitio
  `factorialmakers.atlassian.net`). Sin tokens que pegar.
- Lista: issues asignadas a ti que no estén cerradas
  (`assignee = currentUser() AND statusCategory != Done`), las más recientes primero.
- Solo se listan; no hay avisos de Jira.

## Agentes

Es la parte que tiene que ser a prueba de balas.

- **Lanzar.** Desde el **＋**, eliges una issue y, opcionalmente, escribes una línea de
  instrucciones («solo backend»). El agente arranca en una rama y carpeta nuevas (worktree)
  del repo configurado en ajustes, con la clave de la issue en el nombre de la rama, y
  recibe la clave, el título y la descripción de la issue. Usa el modelo de ajustes.
- **Te necesita.** Dos casos, ambos con notificación del Mac y resueltos desde el puesto sin
  abrir nada más:
  - **Permiso** (force push, salir de su carpeta, …): aprobar o denegar. Reutiliza la cola
    de aprobaciones y sus reglas.
  - **Pregunta** (el agente no sabe cómo seguir): contestar escribiendo. Hoy el motor no
    trata la herramienta de preguntar al usuario del agente; hay que llevar esas preguntas a
    la interfaz.
  Clic en la notificación abre la app con ese agente seleccionado.
- **Terminado.** El puesto muestra un resumen de lo que hizo y su PR, y avisa. Desde ahí se
  le da feedback: el mensaje va a la misma sesión, que sigue en su rama con su PR, y avisa
  otra vez al terminar.
- **Atascado.** Si falla (sin uso, sin sesión iniciada, crash), el puesto lo dice y por qué,
  usando la clasificación de fallos que ya existe. Sobrevive a cerrar la app.
- Un aviso de agente no se pierde: lo que espera tu respuesta sigue en tu mesa hasta que lo
  resuelves, aunque cierres la notificación o la ventana.
- **Qué se le pide.** Resolver la issue, hacer commit, push de su rama y abrir un PR en
  borrador con la clave de la issue en el título. El `git push` normal a su propia rama no
  pide permiso; un force push sí (reglas actuales).
- **Terminado o te necesita.** Cada vez que el agente acaba un turno, avisa. Si ese turno
  dejó un PR abierto y no termina en pregunta, el puesto pasa a «terminado»; en cualquier
  otro caso, a «te necesita» con su último mensaje. Así una pregunta escrita como texto
  normal no se toma por «terminado». El resumen es el último mensaje del agente.
- **Salir de la planta.** Cuando su PR se fusiona, el puesto se marca como hecho y lo
  retiras con un clic. Retirarlo no borra nada; borrar su carpeta (worktree) es una acción
  aparte que pide confirmación. Nunca se borra solo.
- **Límites.** Una issue no puede tener dos agentes activos a la vez. Puede haber varios
  agentes en el mismo repo a la vez, sin tope.

## Qué se aprovecha de Relay

- La app de escritorio (Electron + React + Vite) y sus notificaciones del Mac.
- El motor: arranque de sesiones con el Agent SDK, worktrees, envío de mensajes a una
  sesión, cola y reglas de aprobaciones, clasificación de fallos, persistencia en
  `SessionStore`, elección de modelo, comprobación de actualizaciones.
- La vigilancia de PRs vía `gh`, ampliada como se describe arriba.
- Sentry/telemetría tal como están.

Se borra el código de lo que queda fuera (orquestador, bulk, todos, Telegram, lista e
historial de sesiones, tomar el control) y sus tests, y el README se reescribe para el
producto nuevo.

## Siempre en marcha

- La app se abre sola al iniciar sesión en el Mac y vive en la barra de menús; cerrar la
  ventana no la cierra. Así los avisos de reunión llegan aunque no haya ventana abierta.
- Los agentes corren dentro de la app, como hoy. Salir con Cmd+Q los para (decidido por el
  usuario); no hace falta un proceso aparte.
- Los permisos y preguntas pendientes se guardan en disco. Al volver a abrir la app, los
  agentes que estaban trabajando o esperando aparecen como «interrumpido».
- **Retomar es obligatorio, no opcional** (lo pidió el usuario). Un clic en **Retomar**
  continúa la misma conversación del agente (misma sesión, rama y carpeta), sin empezar de
  cero. Si estaba esperando una pregunta o un permiso, esa espera se vuelve a mostrar en su
  puesto para contestarla. Retomar nunca se hace solo: lo decide el usuario, agente a agente.

## Ajustes

- Repo donde trabajan los agentes (p. ej. `~/code/factorial`).
- Modelo de los agentes (lo que ya existe).
- Minutos de antelación del aviso de reunión.
- Estado de las conexiones: Calendario del Mac (permiso concedido o no), `gh`, `acli`, con
  qué hacer si alguna falla.

## Decisiones tomadas por mí, no por el usuario

- Leer el calendario del Mac en lugar de OAuth (el usuario pidió algo automático; confirmó
  que su cuenta de Google está en el Calendario del Mac).
- Jira por `acli`; GitHub por `gh`.
- Avisar a falta de unos minutos y otra vez al empezar.
- No avisar de eventos rechazados ni de día completo.
- Las issues de Jira se abren desde el **＋** de la zona de agentes, no ocupan sitio fijo.
- Un único repo configurado para todos los agentes.
- Mantener el nombre Relay Hub.
- EventKit mediante un helper en Swift; el clic en la notificación abre la reunión, y el botón
  dentro de la notificación es opcional.
- Los agentes abren ellos mismos un PR en borrador; todo fin de turno sin PR cuenta como
  «te necesita».
- Retirar un agente no borra su carpeta; borrarla pide confirmación.
- Una issue, un agente activo como mucho; sin tope de agentes por repo.
- Arranque al iniciar sesión y vida en la barra de menús.

## Lo que queda a criterio de quien lo construya
- La disposición exacta de la planta y los detalles visuales, siempre dentro de la dirección C.
- Intervalos exactos de sondeo de PRs y Jira.
- Cómo se borra lo que sobra, en uno o varios pasos.
