# La conversación de un agente — diseño

Amplía la oficina virtual (`2026-12-09-virtual-office-design.md`), que dejó fuera «leer el
historial completo de la conversación de un agente». Al pulsar el puesto de un agente se abre su
conversación entera, en directo, y desde ahí le escribes y contestas lo que te pregunta.

## Por qué

Hoy de un agente solo ves su estado, su última frase y su PR. Para saber qué ha hecho, por qué
se ha parado o qué ha cambiado hay que abrir su sesión en otra herramienta. Y solo le puedes
escribir cuando ha terminado o te necesita, desde una caja de feedback separada de lo que ha
dicho.

## Objetivos

1. **Leer todo lo que ha hecho un agente**, de principio a fin, desde la oficina.
2. **Verlo en directo** mientras trabaja.
3. **Escribirle desde la misma pantalla**, también mientras trabaja: el mensaje le llega cuando
   termina lo que está haciendo.
4. **Contestar sus preguntas y permisos** en la conversación, en el punto donde los hizo.

## No objetivos

- Las sesiones de Claude Code que no son de un agente de Relay (las de la terminal, la app de
  escritorio u otras). La oficina sigue sin lista de sesiones.
- Interrumpir al agente a mitad de turno con un mensaje. Tu mensaje espera a que termine.
- Editar o borrar mensajes ya enviados.
- Buscar dentro de una conversación, o en varias.

## Anti-objetivos (fallaría aunque funcione)

- Que leer la conversación obligue a recorrer muros de salida de comandos para encontrar lo que
  dijo el agente.
- Que un mensaje tuyo se pierda sin que lo sepas, o que parezca entregado cuando no lo está.
- Que una pregunta contestada en un sitio siga pendiente en el otro.
- Que la conversación se quede quieta mientras el agente trabaja y tengas que salir y entrar
  para ver lo nuevo.

## Lo que se ve

### Una pantalla propia

Al pulsar el puesto de un agente en la Zona de agentes, la conversación ocupa toda la ventana.
Arriba: «← Oficina» para volver, la clave y el título del agente, y su estado. La oficina no se
ve mientras tanto.

*(Decisión mía)* La cabecera también lleva lo que hoy muestra el panel del puesto: el enlace a
su PR, «CI rojo» si lo tiene, el motivo cuando está atascado, y los botones Retomar, Retirar y
Borrar carpeta en los estados en que hoy aparecen. El panel del puesto bajo la Zona de agentes
desaparece, y su caja de feedback con él: escribir desde la conversación la sustituye.

*(Decisión mía)* Una notificación de un agente que se pulsa abre su conversación.

### Qué hay en la conversación

De principio a fin, en orden:

- el encargo con que Relay arrancó al agente;
- lo que dice el agente, entero;
- tus mensajes y tus respuestas;
- cada acción del agente (un comando, un fichero leído o cambiado, una búsqueda) en **una línea
  con su resultado**, por ejemplo «$ pnpm test login · 1 failed» o «Editado src/login.ts ·
  +1 −1». Al pulsar la línea se despliega el detalle: la salida completa o el cambio.

*(Decisión mía)* El razonamiento interno del modelo no se muestra (la sesión no guarda su
texto).

### En directo

Mientras la pantalla está abierta, lo nuevo aparece según ocurre: mensajes, acciones y su
resultado. Si estás leyendo más arriba, no te mueve al final.

*(Decisión mía)* Al abrirla, empieza al final, en lo más reciente.

## Escribirle

Abajo hay una caja para escribir y «Enviar».

- **Si el agente ha terminado, te necesita, tiene el PR fusionado, está interrumpido o
  atascado**, el mensaje le llega al momento y el agente se pone a trabajar.
  *(Decisión mía)* Interrumpido y atascado se añaden a los estados de hoy: escribirle es otra
  forma de retomarlo, con tus palabras en vez del texto fijo de «Retomar».
- **Si está trabajando**, el mensaje aparece en la conversación marcado «le llega cuando
  termine» y le llega cuando acaba su turno. Al llegarle pierde la marca.
- **Si la sesión acaba antes de entregarlo** (Relay se cierra, el agente se retira), el mensaje
  queda marcado como no entregado, no desaparece.
  *(Decisión mía)* Relay guarda en su propia base de datos los mensajes que esperan, porque el
  fichero de la sesión solo tiene los que llegaron. Tras reiniciar Relay, uno que no llegó se
  ve como «No le llegó» con «Reenviar»; un agente retirado no lo ofrece.
- **Escribirle a un interrumpido o atascado** sigue la misma sesión, como hoy «Retomar».
- **Un agente retirado** conserva su conversación para leerla, sin caja para escribir. La
  conversación está en el fichero de la sesión de Claude Code (`~/.claude/projects/…`), que
  no se borra con «Borrar carpeta».
- **Un agente que no llegó a tener sesión** no tiene conversación: la pantalla lo dice, también
  si llegas a ella desde una notificación.

*(Mi suposición, sin confirmar)* Varios mensajes escritos mientras trabaja se entregan juntos al
terminar el turno, si el motor lo permite; si no, uno detrás de otro.

## Preguntas y permisos

Una pregunta del agente (con sus opciones) o una petición de permiso («¿puedo ejecutar X?")
aparece en la conversación en el punto en que la hizo, con los mismos botones que hoy en Tu
mesa. Sigue también en Tu mesa, para que no se te pase si no tienes la conversación abierta.
Contestada en cualquiera de los dos sitios, desaparece de ambos y en la conversación queda tu
respuesta.

Si escribes un mensaje libre mientras hay una pregunta o un permiso pendiente, **se envía
igual** y lo pendiente sigue pendiente, en la conversación y en Tu mesa. Si la sesión está
parada esperando esa respuesta, el mensaje se ve como «le llega cuando termine» hasta que se
le entrega; no se pierde.

*(Decisión mía)* Al releer una conversación pasada, una pregunta muestra las respuestas que
dio el usuario, que quedan en el fichero de la sesión. Un permiso no deja rastro propio: se ve
en la línea de su acción, que se ejecutó o fue denegada.

## Lo que ya existe y se reutiliza

- El motor lee la conversación de una sesión (`RelayEngine.getTranscript`, que devuelve
  `TranscriptEntry[]` con bloques de texto, uso de herramientas y su resultado). Hoy no llega a
  la ventana.
- Mientras Relay mueve una sesión, el motor emite cada entrada nueva (`RunnerEvent` de tipo
  `entry`) y el estado de los mensajes enviados (`queue`, con `pending`, `done` y `dropped`). La
  ventana ya recibe esos eventos.
- El envío a una sesión admite el modo `queue` (`SessionRunner.send`), que entrega el mensaje
  cuando termina el turno en curso. Los agentes hoy se escriben en modo `steer`.
- Las preguntas y permisos de un agente ya se guardan como esperas (`AgentWait`) y se contestan
  con `answerAgentWait`; Tu mesa ya los muestra.

## Restricciones

- Todo el texto de la interfaz en español.
- Ningún test, e2e ni captura llega a GitHub, Jira, el calendario, el llavero o la cuenta de
  Claude reales, ni arranca un agente real.
- No se desactiva ninguna regla de lint.

## Para quien lo construya

- Cómo se resume cada acción en su línea según la herramienta, y qué cuenta como su resultado.
- Cómo se juntan, en la conversación, las entradas leídas del fichero de la sesión y las que
  llegan en directo, sin repetir ni perder ninguna.
- Si el estado del agente pasa a «Trabajando» cuando le llega un mensaje que esperaba, y cómo
  se juzga el final de ese turno, igual que hoy con el feedback.
- Si la conversación entera viaja de una vez a la ventana o por partes, y dónde se resume cada
  acción, mientras una sesión larga no congele la pantalla.
