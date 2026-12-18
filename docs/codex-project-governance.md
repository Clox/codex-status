# Projektstyrning

Projektvyn använder `GET /api/operations` och dess `governance[projectId]`.
Den innehåller uppgifter med beroendeblockerare, versionsnummer och
reservations-ID, prioriterad `readyQueue`, granskningar, integrationer,
testkvitton, överlämningar, releaseplaner, driftsättningskvitton och observerade
arbetskopior och trådar. Köordningen är prioritet, skapandetid och ID.
En uppgift kan visas som redo först när dess beroenden är klara och ingen
aktiv reservation finns.

Skrivningar görs genom den token-skyddade
`POST /api/operations/action`. Åtgärderna är:

| Typ | Fält |
| --- | --- |
| `governance-task-create` | `projectId`, `title`, valfritt `description`, `priority`, `dependsOn` |
| `governance-task-update` | `id`, `revision`, valfria ändringar av titel, beskrivning, prioritet och beroenden |
| `governance-task-status` | `id`, `status`, valfritt `revision`, `reason`, `confirmation` |
| `governance-handoff` | `projectId`, `taskId`, `summary`, `nextSteps`, valfritt länkat `threadId` |
| `governance-handoff-accept` | `id`, `recipientThreadId` för en annan tråd länkad till uppgiften |
| `governance-test` | `projectId`, valfritt `taskId`, `revision`, `commandLabel`, `result`, valfritt `summary` |
| `governance-integration` | `projectId`, valfritt `worktreeId`, `targetBranch`, `revision`, `state`, valfritt `note` |
| `governance-verify-integration` | `projectId`, `revision`, `targetBranch` |
| `governance-deployment` | `projectId`, `environment`, `state`, valfritt `revision`, `note` |
| `governance-release-check` / `governance-release-prepare` | `projectId`, `revision`, `taskIds`, valfritt `targetBranch` |

Ändringar använder samma låsta lagring som övrig projektstyrning. En gammal
revision avvisas vid redigering. Beroenden måste finnas i samma projekt och får
inte bilda cykler. Reservation stoppas om beroenden återstår eller uppgiften är
blockerad. Att avsluta en uppgift kräver en väntande granskning och bekräftelsen
`DONE <id>`. Om granskningen dras tillbaka sparas beslutet. Överlämningar sparas som väntande och kan bekräftas av en annan länkad tråd. Bekräftelsen startar ingen körning.

Test-, integrations- och driftsättningskvitton som registreras manuellt är
märkta `manual-unverified`. Kommandot i ett testkvitto körs aldrig.
Integrationskontrollen använder lokal Git och sparar den observerade
målrevisionen. Vid okänd eller otillräcklig historik avbryts kontrollen.

Releasekontrollen kräver godkänd uppgiftsgranskning och senaste godkända
testkvitto för varje vald uppgift och exakt commit. Om målgren anges kontrolleras
lokal Git-ancestry. Granskningar är uppgiftsbundna och manuella testkvitton är
inte oberoende verifierade. Förberedelsen sparar ett manifest med dessa
varningar och aktuella bevis-ID:n. Den bygger eller driftsätter ingen artefakt
och ändrar inga grenar. Faktisk driftsättning sker separat.

Verifiera med `node --test test/codex-center-governance.test.js`. Provet använder
tillfälliga Git-repon och kontrollerar även att registrerade kommandon aldrig körs.
