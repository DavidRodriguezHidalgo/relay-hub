# Liberar espacio con un agente — diseño

Relay avisa cuando queda poco disco y lanza un agente que mide qué ocupa espacio en la máquina,
propone qué borrar y borra solo lo que el usuario aprueba, comando a comando.

## Por qué

El usuario abre una y otra vez una sesión de Claude llamada «Free up space» para lo mismo: vaciar
cachés de npm y pnpm, Docker, simuladores y worktrees viejos (la última liberó 1,4 GB solo del
almacén de npm). Quiere que Relay se encargue: que le avise a tiempo y que un agente haga el trabajo,
sin que se borre nada que no haya visto.

## Objetivos

1. **Aviso a tiempo**: Relay sabe cuánto disco libre queda y avisa una vez cuando baja del umbral.
2. **Un agente que propone**: mide sin borrar y entrega una lista de qué ocupa espacio y cuánto
   liberaría cada cosa.
3. **Nada se borra sin aprobación**: cada comando que borra pasa por una tarjeta de aprobación, salvo
   que el usuario tenga activado «Permitir todas las acciones» en Ajustes y el comando sea una forma de
   limpieza conocida (ver abajo).
4. **Un resumen al final**: cuánto se ha liberado.

## No objetivos

- Slots, bases de datos y worktrees de factorial (otro repo, con sus propias herramientas).
- Borrar sin preguntar, ni siquiera lo que se puede regenerar.
- Limpieza programada o periódica.
- Una lista fija de limpiezas con comandos propios de Relay (enfoque descartado, ver abajo).

## Anti-objetivos (sería un fracaso aunque funcione)

- Que un comando que borra se ejecute sin tarjeta porque las reglas normales lo dejan pasar
  (con «Permitir todas las acciones» desactivado).
- Que el agente toque documentos del usuario, `~/Library/Application Support`, claves o
  credenciales (`~/.ssh`, keychain, `~/.claude/sessions/*.key`), o cualquier cosa de factorial.
- Que medir llene la bandeja de tarjetas: leer no pide permiso.

## Enfoques

- **A. Lista fija con comandos de Relay**: rápido, previsible y sin tokens, pero no es agéntico y
  solo encuentra lo que ya conoce.
- **B. Un agente que mide, propone y borra con aprobación** (elegido por el usuario): encuentra cosas
  nuevas como hace hoy su sesión «Free up space». Es más lento, gasta tokens y cada vez puede proponer
  cosas distintas.
- **C. A con un botón para lanzar B**: lo recomendé; el usuario eligió B.

## Lo que se ha decidido

**Disparo.** Un objeto nuevo en la mesa, una papelera, que se enciende en ámbar (el mismo «te
espera» de la mesa) cuando el disco tiene menos de 20 GB libres. Al cruzar el umbral hacia abajo,
Relay manda una notificación del sistema una sola vez; no repite hasta que el disco vuelva a superar
el umbral y caiga otra vez. La papelera también está en «Vista lista». Pulsarla lanza el agente de
limpieza; si ya hay uno vivo, abre su conversación en lugar de lanzar otro.

**El agente.** Es un agente de Relay con una tarea nueva, `cleanup`, junto a `jira`, `pr-fix` y
`brief`. Sale en la mesa y en la lista como los demás, con su conversación. No necesita el repo de los
agentes ni crea rama ni worktree: trabaja en una carpeta vacía propia de Relay.

**Su encargo.** Primero mide sin borrar: cachés de npm y pnpm, Docker, simuladores de iOS sin usar,
worktrees de Relay de PRs ya fusionados, y lo que encuentre. Entrega una lista con lo que ocupa cada
cosa y lo que liberaría. Luego borra solo lo que el usuario apruebe. Al terminar dice cuánto ha
liberado. El encargo le prohíbe lo que nombran los anti-objetivos.

**Reglas de aprobación propias.** Hoy el motor solo pide permiso para `rm -rf`, comandos destructivos
de git y rutas fuera de la carpeta del agente, así que `docker system prune`, `pnpm store prune`,
`npm cache clean` o `xcrun simctl delete` pasarían sin tarjeta. Para el agente de limpieza hay un
clasificador propio con tres salidas:

- **Denegar sin tarjeta** cualquier herramienta (Bash, Read, Glob, Grep, Edit, Write) que toque una ruta
  prohibida: `~/Documents`, `~/Desktop`, `~/Downloads`, `~/Pictures`, `~/Movies`, `~/Music`,
  `~/.ssh`, `~/.gnupg`, `~/.claude/sessions`, el keychain, `~/code/factorial` y sus worktrees, las
  credenciales (`~/.aws`, `~/.config/gh`, `~/.netrc`, `~/.docker/config.json`, `~/.kube`, `~/.npmrc`), y todo
  `~/Library` salvo `~/Library/Caches`, `~/Library/Developer` y `~/Library/Logs`. Así tampoco mide
  carpetas protegidas por la privacidad de macOS, que harían saltar diálogos del sistema. *(Mi
  decisión: en código, no solo en el encargo, para que un clic descuidado no baste.)*
- **Permitir sin tarjeta** `Read`, `Glob` y `Grep` fuera de esas rutas, y los comandos de medir que
  Relay conoce (`df`, `du`, `ls`, `docker system df`, `pnpm store path`, `xcrun simctl list`,
  `git worktree list`, `gh pr view`…), aunque lean fuera de su carpeta.
- **Pedir aprobación** para cualquier otro comando, y para `Edit` y `Write`. En estas tarjetas no se
  ofrece «permitir siempre»: cada borrado se aprueba una vez.

**«Permitir todas las acciones».** Con el ajuste activado, el agente de limpieza se salta la tarjeta
solo con las formas de limpieza que Relay entiende por completo: `rm`/`rmdir` de rutas absolutas (o con
`~`/`$HOME`) dentro de las carpetas de cachés (`~/Library/Caches`, `~/Library/Developer`,
`~/Library/Logs`, `~/.npm`, `~/.pnpm-store`, `~/.cache`, `~/.yarn/cache`, `~/Library/pnpm/store` y la
carpeta de limpieza de Relay; nunca una de ellas entera, ni con `..` en la ruta), los comandos de limpieza de cada herramienta (`docker system|image|builder|container
prune`, sin volúmenes, que pueden guardar bases de datos locales; `npm cache clean --force`, `npm cache
verify`, `pnpm store prune`, `yarn cache clean`, `brew cleanup`, `xcrun simctl delete unavailable`),
`git worktree prune` y `git worktree remove` sin `--force` de un worktree de agente retirado. Todo ello
sin `cd`, variables, envoltorios (`sudo`, `env`, `xargs`…), intérpretes ni redirecciones salvo a
/dev/null. Cualquier otro comando sigue pidiendo tarjeta aunque el ajuste esté activado. Borrar, mover,
copiar o cambiar en bloque una carpeta que es o contiene una carpeta protegida (`rm -rf ~`, `mv ~/code …`,
`chmod -R … ~`), una ruta cuyo `..` sigue un enlace hasta una carpeta protegida, una ruta que sube con `..` tras un comodín o cuyo comodín alcanza un enlace a una
carpeta protegida, se deniega siempre, con el ajuste o sin él, igual que cualquier ruta prohibida: no son
una tarjeta, son un límite. *(Decisión del usuario.)*



**Worktrees de Relay.** El agente solo propone worktrees de agentes retirados de la mesa; nunca el de
un agente que siga en la mesa, aunque su PR esté fusionado, ni uno que no pertenezca a ningún agente. Los
borra con `git worktree remove` sin `--force`, que se niega si hay cambios sin guardar, tras su
tarjeta. *(Mi decisión.)*

**Ciclo de vida.** Un agente de limpieza cuenta como vivo mientras no esté retirado: pulsar la
papelera abre su conversación. Uno que haya terminado (`done`) se retira al pulsar la papelera de
nuevo y se lanza otro. Al retirarlo, Relay borra su carpeta vacía. *(Mi decisión.)*

**Medir el disco.** Con `fs.statfs` de Node sobre el volumen del directorio del usuario, cada pocos
minutos y al volver la ventana.

## Lo que queda al constructor

- La forma y el sitio de la papelera en la escena, y su aspecto en «Vista lista».
- El intervalo de medición del disco.
- La lista exacta de comandos de medir permitidos, siempre que ninguno pueda borrar ni escribir, y
  cómo trata tuberías y subshells (`commands()` y `normalize()` ya las separan).
- Los campos de la tarea `cleanup` y si usa el espacio libre o el disponible de `statfs`.
- El texto del encargo, dentro de lo decidido arriba.
