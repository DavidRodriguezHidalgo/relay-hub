# Tus PRs en la mesa, agentes que arreglan el CI y agentes sin issue — diseño

Amplía la oficina virtual (`2026-12-09-virtual-office-design.md`). Tu mesa pasa a mostrar
todos tus PRs abiertos, no solo los que tienen el CI rojo, y desde un PR con el CI rojo puedes
mandar un agente que lo arregle: empuja el arreglo a la rama del PR, espera al CI y lo
reintenta hasta que esté verde.

## Por qué

Hoy un PR tuyo solo aparece en Tu mesa cuando su CI falla, así que no ves de un vistazo
qué tienes abierto. Y cuando falla, arreglarlo es siempre lo mismo: abrir el run, buscar el
check que de verdad falló (el que se ve suele ser un agregador como «Merge Gatekeeper»), leer
el log, arreglar, empujar y esperar. Eso se puede delegar en un agente sin salir de la mesa.

## Objetivos

1. **Ver todos tus PRs abiertos** en Tu mesa, con su estado de CI.
2. **Un botón para arreglar el CI rojo con un agente**, sin preparar nada a mano.
3. **El agente termina el trabajo:** empuja a la rama del PR, vigila el CI y reintenta hasta
   que está verde, o se para y te pregunta.
4. **Lanzar agentes sin issue de Jira**, con un encargo escrito por ti.

## No objetivos

- PRs asignados a ti (`assignee`) que no abriste tú.
- Arreglar con agente un PR de otra persona o un PR con review pedida.
- Arreglar conflictos de merge o comentarios de review; solo el CI.
- Agentes en repos distintos del repo de agentes de Ajustes.

## Anti-objetivos (fallaría aunque funcione)

- El agente escribe en GitHub más allá de sus commits: comentarios, reviews, cambiar el
  estado del PR, re-lanzar runs ajenos.
- El agente hace `git push --force` o reescribe commits que ya están en la rama.
- El agente reintenta sin fin o pierde el tiempo con un fallo que no está en el código.

Estos límites se le dan en el prompt; la app no los bloquea (decisión del usuario).

## Tu mesa

- **Tus PRs:** todos los PRs abiertos que abriste tú (`author:@me`, ya se piden hoy en
  `gh-client.ts`). Cada uno lleva su estado de CI: **CI rojo**, **CI en curso** o **CI verde**
  (sin checks cuenta como verde).
- *(decisión mía)* El estado sale del `statusCheckRollup` de cada PR: en curso si está
  `PENDING`/`EXPECTED`, verde si `SUCCESS` o sin checks; si falla, se aplica la consulta de
  checks requeridos de hoy y, si ningún requerido falla, cuenta como verde.
- La regla de «CI rojo» no cambia: un check requerido que falla, o cualquier check que falla
  si ninguno es requerido.
- **Reviews pedidas:** como hoy.
- Orden *(decisión mía)*: primero tus PRs con CI rojo, luego el resto de tus PRs, luego las
  reviews pedidas; dentro de cada grupo, el actualizado más recientemente en GitHub va primero.
- Las notificaciones no cambian: solo avisan el CI rojo (cuando cambia el commit) y la review
  pedida. Un PR verde o en curso no avisa.
- Un PR con agente arreglándolo muestra que tiene un agente y, al pulsarlo, lleva a su puesto
  en la Zona de agentes en vez de ofrecer el botón.

## «Arreglar con agente»

- Aparece en tus PRs con **CI rojo**. Solo se lanza si el repo del PR (`owner/name`) es el
  `origin` del repo de agentes de Ajustes; si no, el lanzamiento se rechaza antes de crear nada
  y el PR muestra el motivo bajo el botón *(decisión mía: comprobarlo al pulsar evita leer el
  `origin` en cada sondeo)*.
- Un agente por PR, igual que uno por issue. Si el PR ya tiene un agente no retirado, no se
  lanza otro.
- El agente es un agente más de la Zona de agentes: mismo puesto, mismos estados, mismas
  preguntas y permisos, mismo feedback, mismo «retirar». Su puesto muestra el PR
  (`owner/name#número` y título) en lugar de una issue de Jira.
- **Dónde trabaja** *(decisión mía)*: un worktree nuevo del repo de agentes, en una rama
  local propia `agent/pr-<número>-<id>` creada desde `origin/<headRefName>` recién traída, con
  `origin/<headRefName>` como upstream. Empuja con `git push origin HEAD:<headRefName>`. Así no
  toca tu rama local del PR (exista o esté sacada en otro checkout) y cada lanzamiento tiene su
  propia rama y carpeta.
- **PRs desde un fork** *(decisión mía)*: sin botón (`isCrossRepository`), con el motivo.
- **Relanzar** *(decisión mía, como con las issues)*: mientras el PR tenga un agente no
  retirado, el PR lleva a su puesto, donde se le da feedback (p. ej. «el CI ha vuelto a
  fallar»). Retirado, se puede lanzar otro, con su propia rama y carpeta.
- **Qué se le pide** (primer mensaje):
  - El PR (repo, número, título, rama) y los checks que fallan según la mesa.
  - Que encuentre el fallo real: los checks agregadores no dicen nada, hay que leer los logs
    del run (`gh run view --log-failed`, `gh pr checks`).
  - Que lo arregle, haga commit y `git push` a la rama del PR. Nunca `--force`, nunca
    reescribir lo que ya está empujado. Si la rama remota avanzó, `git pull --rebase` de
    sus propios commits sin empujar todavía, o pregunta.
  - Que después espere al CI del nuevo commit (`gh pr checks --watch`) y, si sigue rojo,
    vuelva a empezar.
  - **Límite: 3 rondas** de arreglo y push. Si tras la tercera sigue rojo, o si ve que el fallo
    no está en el código (test inestable, runner que no arranca, check que pide una
    aprobación, permisos), para y te pregunta con la herramienta de preguntas.
  - Que no escriba en GitHub nada más que sus pushes.
- **Cuándo termina:** cuando todos los checks del último commit están verdes, termina el
  turno con un resumen de qué falló y qué cambió. El puesto pasa a «terminado» y avisa, como
  un agente de issue que dejó su PR. *(decisión mía)* El motor lo decide por el fin de turno,
  como con las issues; no comprueba el CI por su cuenta. Tu mesa sigue mostrando el CI real.
- El agente tiene `pr` puesto desde el principio (es el PR que arregla), así que el paso a
  «fusionado» cuando se fusiona el PR funciona igual que hoy.

## Agentes sin issue de Jira

El caso que lo motiva: investigar un bug visto en Sentry sin tener ticket.

- En la Zona de agentes, junto a lanzar sobre una issue, se puede lanzar un agente con solo un
  texto escrito por ti: el encargo (p. ej. un enlace de Sentry o un error pegado y qué quieres).
- Trabaja en el repo de agentes de Ajustes, en un worktree con rama propia `agent/...`, con
  las mismas preguntas, permisos y feedback que los demás. Usa lo que tenga Claude Code a mano
  (p. ej. el conector de Sentry) para investigar.
- **Entrega un informe primero, no un PR:** causa, dónde pasa y cómo se arreglaría. No hace
  commits ni push ni abre PR en esta fase. Cuando su último turno termina con el informe y no
  con una pregunta, el puesto pasa a «terminado» y muestra el informe.
- Tú decides: si quieres el arreglo, se lo pides por feedback; desde ahí actúa como un agente
  de issue (commit, push de su rama, PR en borrador).
- Su puesto muestra el principio del encargo en lugar de la issue.
- Hoy `turnOutcome` solo da «terminado» si hay un PR abierto; para estos agentes, antes de
  tener PR, «terminado» es un último turno que no acaba en pregunta.

## Lo que se cambia, a grandes rasgos

- `DeskPr` gana el estado de CI de tus PRs y la rama (`headRefName`); `kind` deja de ser solo
  `ci-failed`.
- `Agent` deja de estar atado a una issue de Jira: sabe si su encargo es una issue o un PR.
  Los agentes guardados de antes se leen como de issue.
- Un `launchPrFixAgent(repo, number)` (nombre libre) junto a `launchAgent`, con su IPC.
- Un prompt nuevo junto a `agentPrompt`.

## Lo que se deja al que lo construya

- Los nombres de tipos, campos e IPC, y cómo se distingue el tipo de encargo en `Agent`.
- El aspecto del estado de CI y del botón en la mesa, dentro del estilo actual.
- El texto exacto del prompt, siempre que diga todo lo de arriba.
- Cómo se comprueba que el repo del PR coincide con el `origin` del repo de agentes.

## Comprobación

- Pruebas de unidad y e2e con `gh`, `git` y la sesión simulados, como hoy. Ninguna prueba
  puede tocar GitHub, Jira, el calendario ni la cuenta de Claude reales, ni lanzar un agente
  real.
