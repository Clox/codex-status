# Codex Status – beständig utvecklingsrapport

Uppdaterad 2026-12-16. Aktuell arbetsgren `codex/status-operations`.
Arbetskopian finns under `~/.local/share/codex-status/instances/rosetta/codex-home/worktrees/status-operations/codex-status`.
Utgångspunkt är `3b6ed7f` från den tidigare DEV-grenen. Fortsätt här vid avbrott.
Se även [DEV-instruktionerna](codex-status-dev.md).

## Leverans och beslut

Den befintliga mörka sidomenyn och Node-tjänsten har behållits. DEV har en
ny operativ vy med sidindelade tabeller, detaljpaneler och dialoger.
Vanliga instanser och Git-repon förblir skrivskyddade i DEV. Den ordinarie
installationen, globala instruktioner, hooks och Quire har inte ändrats.
Projekt och worktrees upptäcks via Git-common-dir och befintliga trådkataloger.
En uttrycklig uppgiftskoppling går före arbetskatalogens projekt, medan
Desktop-projektet visas separat när källan anger det.

| Delmoment | Status och verifiering |
|---|---|
| 1. Användbarhet | Tabeller, sortering, sökning, kolumnval, filter, dialoger och detaljpaneler. Visningsval sparas lokalt i webbläsaren. Uppdateringar återanvänder filter och bevarar scroll. |
| 2. Översikt | Pågående arbete, granskningsbehov, instanser, projekt och worktrees. Historiska poster hålls i historiken. Kvittering påverkar endast DEV. Svar och läskvitton kan ännu inte verifieras. |
| 3. Trådar | 50 rader per sida, kombinerbara filter, fästa trådar och tekniska detaljer. Direktöppning är avstängd. |
| 4. Worktrees | Gemensam tabell och projektgruppering. Git-inventering sker i separat process. Status, skydd, reservationer och kopplingar visas. Diskmätning sker på begäran i bakgrunden och cachas en timme. Git-common-dir mäts separat. Radering är avstängd. |
| 5. Projekt | Automatisk upptäckt och deduplicering efter Git-common-dir. Projektpanel, sökning, fästa och arkiverade poster, redigering av kanoniska grenar. Huvudarbetskopior och angivna skyddsgrenar kan inte reserveras i DEV. |
| 6. Uppgifter | Skapandedialog med genererade ID:n, status, koppling till befintlig tråd och worktree. Ursprung kan vara manuellt, CLI, Quire, tråd eller kö. Ingen uppgift skapas automatiskt för varje tråd. |
| 7. Konton | Gruppering efter ogenomskinlig kontoidentitet, kvotstaplar, tider, befintlig rankning och simulerat kontoval. AUTO-förhandsvisning använder befintlig beslutslogik. Inga verkliga byten eller fortsättningar. |
| 8. Inställningar | Kategorier för allmänt, utseende, instanser, AUTO, Git, övervakning, notiser, integrationer och diagnostik. |
| 9. Direktöppning | Avstängd. En isolerad App Server-prob verifierade initiering och tom listning. Den bevisar inte rätt routing mellan två Desktop-profiler. Ingen generell URI används. |
| 10. Aktivitet | Befintliga observatörer återanvänds. En aktiv observation med gammal signal visas som osäker efter 30 minuter. Rollout-filens ändringstid kan ge stöd men bevisar inte aktuell fas. Ingen ny observatör startas. |
| 11. Lässtatus | Okänd. Förekomst av ett SQLite-kvitto används inte som läst/oläst. Ingen intern databas ändras. |
| 12. Systemfält | Valfri GTK/X11-ikon med antal och uppmärksamhetsindikering startas med DEV. Tjänsten fortsätter när fönstret stängs. Notiser är av som standard och kvittering aviserar inte på nytt. Cinnamon-panelens stöd för GTK StatusIcon krävs. |
| 13. Samordning | Lokal CLI-väg, gemensamt låst reservationsregister och återupptagning. Skyddet är samordning mellan registeranvändare och låser inte externa skribenter. Inga globala hooks, Quire-skrivningar eller schemalagda Codex-jobb. |
| 14. Säkerhet | Separat worktree, DEV-sandbox med skrivskyddat värdfilsystem och separat tillstånd. Alla tester som skriver använder temporära fixturer. Ursprungliga lokala ändringar i huvudarbetskopian lämnades kvar. |
| 15. Leverans | Uppdaterad DEV-programstartare, tidigare version bevarad. Se start och återställning nedan. Skärmbilder finns i DEV-katalogen. |

## Verifiering

- Node-regression: 481 godkända, 1 överhoppat, 0 fel av 482.
- Riktade tester täcker skyddade arbetskopior, ID-generering, CLI-spärrar,
  aktivitetens ålder, historisk kvittering, isolerad AUTO-simulering och metadata. En isolerad test kontrollerar även rollback och bevarat tillstånd.
- Visuell kontroll av alla huvudvyer med verkliga skrivskyddade data.
  Sökning, gruppering, detaljpaneler och skapandedialog kontrollerades.
- I den aktuella inventeringen fanns 19 projekt, cirka 50 worktrees och
  652 trådar i två registrerade instanser. Antalen ändras med användningen.
- Bakgrundsmätning av en DEV-worktree verifierades. CLI läste DEV:s projektlista.
- GTK-ikonen bekräftade inbäddning i systemfältet. En upprepad
  tomgångsfråga korrigerades och därefter använde tray-tjänsten cirka 0,55 s
  CPU under den korta kontrollperioden. Notiser var avstängda.
- App Server-proben kördes med tomt hem, skrivskyddad värd och utan nätverk.
  Initiering och thread/list lyckades. En saknad tråd avvisades.
- Skärmbilder finns under
  `~/.local/share/codex-status-dev/screenshots/operations-2026-12-16`.
  De innehåller lokala projekt- och kontoetiketter och ska hanteras privat.

## Drift och återställning

Starta **Codex Status DEV** i Linux Mints programmeny. **Codex Status DEV – Stoppa**
stoppar DEV-tjänsten, dess appfönster och systemfältsikon. Att stänga enbart
appfönstret lämnar tjänsten igång. Notiser aktiveras under Inställningar.
Verkliga konton och profilinställningar ändras aldrig av DEV.

CLI finns under `~/.local/share/codex-status-dev/bin/codex-status-dev cli`.
Exempelvis registrerar `cli task add --project PROJECT_ID --title "Titel"` en
uppgift i DEV och genererar ID. `cli task list`, `cli task link-thread`,
`cli task assign-worktree`, `cli reserve` och `cli resume` använder samma register.
Globala hooks installeras inte.

`codex-status-dev rollback` stoppar DEV och växlar tillbaka till föregående
release. Starta sedan DEV igen. Tillståndet bevaras. En kopia av registret före
uppdateringen finns i `state/backups/store-before-operations.json` under DEV.
Återställning av data från säkerhetskopia görs separat efter jämförelse.

## Kvarstående begränsningar och nästa steg

- Säker direktöppning och lässtatus kräver isolerade Desktop-profiler med
  kontrollerade trådar och verifierad routning. App Server-proben visar bara
  beteendet i en tom fristående profil. Lifecycle-hooks har inte installerats.
- Aktivitetens exakta vänteläge saknar verifierad källa. Befintliga observatörer
  kan missa händelser och filtid är endast stöd för en observation.
- Systemfältet använder GTK:s äldre X11-stöd. Om panelen inte bäddar in ikonen
  kan tjänsten ändå öppnas från programmenyn. Notisklick beror på
  notisserverns stöd för åtgärder.
- Git-inventeringen är periodisk. Projekt utanför `~/projects` upptäcks när
  deras arbetskatalog finns i trådmetadata eller registreras manuellt.
  Diskmätning kan vara kostsam i stora kataloger.
- Quire är frånkopplat. AUTO-förhandsvisning är en ren beslutskontroll och
  verifierar inte en verklig fortsättning eller klientens exklusivitet.
- Nästa lämpliga steg är ett kontrollerat Desktop-test med separata
  testprofiler, verifiering av läskvitton och därefter ett beslut om hooks och
  eventuell Quire-integration. Ingen sådan aktivering krävs för DEV-provet.

## Git

`3df41b4` bygger operativa vyer och inventering. `a56c29e` tillför isolerad CLI,
systemfält och AUTO-förhandsvisning. Slutliga ändringar och rapporten finns i
checkpoint `ac4155a` på samma gren. `f362eff` korrigerar systemfältets polling. `bd189d3` innehåller slutlig språkputs och verifiering.

---

## Tidigare rapport (historik)

# Codex Status development center: progress

Updated: 2026-12-15

Branch: `codex/status-center`
Development worktree: `/home/oscar/.local/share/codex-status/instances/rosetta/codex-home/worktrees/status-center/codex-status`

This report is kept in the development branch so another Codex thread can resume
without repeating the initial inventory.

## Safety and starting point

- The original checkout at `/home/oscar/projects/codex-status` had existing
  edits in `bin/codex-account` and `test/codex-account-launcher-lock.test.js`.
  They were left untouched.
- Work is isolated in the dedicated worktree and branch above, created from
  commit `0963649`.
- No Codex databases, profiles, credentials, running Desktop processes, other
  worktrees, services, hooks, or ordinary installation files were changed.
  The only created Git worktree is this development worktree.
- Baseline Node regression suite before implementation: 465 passed, 1 skipped,
  0 failed.

## Prior research incorporated

`docs/codex-multi-account.md` records that Linux Mint/Cinnamon uses X11, the
status UI already has a GNOME Terminal launcher, desktop notifications, and an
X11 attention controller. It also documents an existing
`codex://threads/<id>` deep link and profile-aware `codex-instance open`
behavior. Routing a thread link to the intended profile among concurrently
running Desktop profiles still needs a controlled compatibility test.

The separate Matrik review is available at
`/home/oscar/projects/matrik/docs/granskning-worktrees-2026-12-15/RAPPORT.md`.
It recommends retaining Codex Desktop as the owner of its threads and managed
worktrees, adding a local Git overview, treating Codex SQLite as an internal
read-only metadata source, and keeping unknown thread/read status unknown until
its behavior is checked against Desktop. Git ancestry is only an integration
signal, not proof of task completion or deployment. No Matrik worktree was
approved for deletion or changed during this task.

The local `state_5.sqlite` schema has a `thread_read_receipts` table, but its
semantics and correspondence with Desktop have not been verified. The UI does
not present receipt-row presence as read/unread state.

## Architecture and implementation

The center uses a dependency-free Node service and static web UI bound only to
`127.0.0.1`. CLI, HTTP and GUI mutations share business logic and a private,
versioned JSON store. Store writes use the repository's `flock`-backed exclusive
lock, schema validation, private file modes, and atomic rename. Unsupported
future schema versions fail closed.

Codex databases are opened in SQLite read-only mode. The reader loads thread
metadata and receipt-row presence but never transcript text, first messages,
previews, or authentication fields. Turn state comes from existing rollout
observation. Worktrees are inventoried through Git read commands; the center
does not create or delete them. DEV/PROD ancestry and disk size include their
method and source, and missing refs remain unknown.

A reservation is durable coordination metadata shared by the GUI, CLI and
service. It does not prevent another process or Codex from writing to the same
files. No idle timeout releases a reservation. Quire has a local adapter
contract and in-memory simulation only. No Quire mutation, automated Codex job,
merge, deployment, or scheduled worker is enabled.

## Stage status

| Stage | Status |
|---|---|
| 1. Research | Completed from repository documentation and the separate Matrik worktree review. No unrelated worktree was changed. |
| 2. Practical checks | Partly verified. Read-only SQLite metadata access and local browser rendering were checked. Desktop read-state parity, App Server sharing, concurrent-profile thread routing, hooks, and continuous observation across several live profiles remain unverified to avoid disturbing existing work. |
| 3. Architecture | Implemented as one local service, shared library logic, local JSON store, CLI, SSE updates, and static interface. Optional install payloads are staged but not installed. |
| 4. GUI | Implemented with overview, instances, accounts/quotas, threads, projects, worktrees, tasks, queue, and settings. The local browser preview rendered and project/task navigation was checked with synthetic data. Chrome app mode launched with an isolated profile, but its native window was not exposed by the available computer-use surface, so its appearance is unverified. No system tray integration or center-specific desktop notifications were implemented. |
| 5. Threads/activity | Read-only metadata aggregation, observer-derived run state, search and status filters are implemented. Read/unread, pending approvals, and model/tool/user wait reasons remain unknown. Opening a thread is disabled until correct concurrent-profile routing is verified. |
| 6. Projects/worktrees | Project/task/thread links, atomic durable reservations, resume, check-in, manual review/release, separate integration/deployment records, local Git status/ancestry, disk measurement, and cleanup preview are implemented. Cleanup never marks a real worktree safe to delete. |
| 7. Orchestration/Quire | Local queue readiness, adapter interface, and fixture simulation are implemented. There is no remote Quire connector, automated Codex job, or scheduled worker. |

## Verification

- Full Node suite: 472 passed, 1 skipped, 0 failed (473 total).
- Targeted center and installer tests: 9 passed, 0 failed.
- Python account-manager integration: 7 isolated checks passed; no real
  credentials were changed.
- Shell syntax checks for the installer and launcher, JavaScript syntax checks,
  and `git diff --check` passed.
- GUI check: the local web UI rendered in the ChatGPT in-app browser against an
  isolated temporary HOME/XDG tree and synthetic project/task records.
  Navigation, visible data, and disabled read-only controls were checked. A
  form-field rendering issue found during the first check was fixed and verified
  in a restarted preview. A separate Chrome app-mode process launched with an
  isolated profile, but no native window surface was available to inspect; its
  appearance remains unverified. All temporary preview processes and files
  were stopped or removed.
- No service was installed, enabled, or started in the ordinary environment.
  No live Codex thread, account switch, remote Quire item, or existing worktree
  was mutated.

The tests do not establish parity with Desktop's read markers or App Server,
compatibility of lifecycle hooks in Desktop, or the correctness of multi-profile
deep-link routing. Those require a later isolated compatibility test.

## Safe source preview

From the development worktree, use the isolated HOME/XDG paths in the README's
“Local development center” section, then open `http://127.0.0.1:8766/`. This
starts read-only mode with observer processes disabled and keeps user metadata
paths and the persistent center store in a temporary directory. Ctrl+C stops
the preview server; the temporary directory can then be removed.

## Remaining work and decisions

- Before enabling thread-open actions, verify deep-link routing with two
  disposable Desktop profiles and no active user work.
- Verify receipt semantics against visible Desktop read markers, App Server
  access to already-loaded Desktop threads, and hook event/payload compatibility
  using isolated test profiles.
- Verify that the optional service reconciles all enabled instances and safely
  reuses fresh observer heartbeats. The service was intentionally not started
  in this run.
- Decide later whether a tray icon, attention notifications, or private network
  access is worth their extra integration and security surface.
- No decision is needed before trying the isolated read-only preview. Before a
  future install, review the staged desktop entry and systemd service; the
  installer does not enable or start the service.

## Git checkpoints

Implementation is on branch `codex/status-center` in the dedicated worktree
above. `153e6fd` (`Add local Codex development center`) contains the tested
service, business logic, CLI, GUI, installer payloads, and automated tests.
`de7d0de` (`Document development center architecture and status`) contains the
architecture notes, integration guidance, optional project instructions, and
this status report. This final report update is committed after those two
checkpoints.
