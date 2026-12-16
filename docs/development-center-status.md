# Codex Status – beständig utvecklingsrapport

## Autentiserad Desktop-pilot · 2026-12-16

Användaren loggade in i båda separata pilotprofilerna och godkände en kort Codex-körning per profil. Båda fick varsin lokal Codex-tråd. Rollout-händelserna visar start och avslut. Två korta meddelanden skickades först av misstag i ChatGPT-läge innan lägesväljaren identifierades. Därefter verifierades Codex-läget före de avsedda körningarna.

Fokusering och öppning med profilens egen miljö fungerade i båda fallen. Testet gick först till en tom vy och öppnade sedan den specifika tråden igen. Verifieraren kontrollerar processidentitet, exakt tråd-ID i pilotens skrivskyddat lästa databas och det kända testmeddelandet i den synliga vyn. En tråd från profil B avvisades i profil A. Profil B stoppades och startades därefter av öppningskommandot, som verifierade rätt tråd efter återstarten. Detta är ett avgränsat bevis för en känd testtråd per profil. Allmän direktöppning i GUI:t förblir avstängd tills en generell verifierare för aktuell Desktop är klar.

Inga lifecycle-signaler registrerades i DEV under körningarna. En separat App Server-kontroll av kopierad hook-konfiguration listade alla tolv hooks per profil som ej betrodda. Den kontrollen fastställer inte Desktop-sessionens egen trust-status. Hookarna är ännu overifierade i autentiserad Desktop. Granska piloternas `hooks.json` och använd ordinarie förtroendeflöde om Desktop erbjuder det. Ytterligare testkörningar kräver godkännande för kvotförbrukning.

Regressionen passerade med 491 godkända och 1 överhoppat test vid begränsad parallellism. En tidigare parallell körning hade ett tidskänsligt PTY-testfel som passerade både separat och vid omkörningen.

Ordinarie profiler och konton ändrades inte av pilotverktygen. Ingen automatisk kontoväxling aktiverades.

## Praktisk integration och operativ användning · 2026-12-16

Arbetsgren `codex/status-operational` utgår från `3c4ab1a`. Arbetskopian finns under
`~/.local/share/codex-status/instances/rosetta/codex-home/worktrees/status-operational/codex-status`.
Den ordinarie installationen och andra projekts arbetskopior har lämnats orörda.

### Leverans

- Översikten visar pågående arbete, observerade uppmärksamhetssignaler, nya observerade resultat, granskning, konflikter och redo arbete. Den lokala kvitteringen är fristående från Desktops lässtatus. Okänd status förblir okänd.
- Konton visas på kompakta rader med instansmärken, kvoter, återställningar, prioritet, sortering och åtgärdsdialog. Befintlig ranknings- och kvotlogik används.
- En separat manuellt startad åtgärdsförmedlare kan begära kontobyte genom befintlig växlingslogik. Den kräver en separat skrivbordsdialog, verifierad kvot och förnyad kontroll. Den är avstängd som standard. Vid förlorat svar ska aktivt konto kontrolleras före nytt försök.
- DEV-tjänsten fortsätter observera lokalt när fönstret är stängt. Trådögonblicksbilder uppdateras var 30:e sekund och Git-inventering högst varannan minut. Ingen extra modell eller rollout-observatör startas av DEV. Stora projekt kan göra inventering långsammare.
- CLI-startaren använder nu samma DEV-konfiguration även från en isolerad Codex-session. Projektets egna instruktioner i `AGENTS.md` beskriver koordinering före skrivning och säker överlämning.

### Verklig användning och verifiering

Codex Status registrerades som pilotprojekt med uppgiften `status-operational-20261216` och arbetskopian `wt-b75a1f5358c5178ed62c`. CLI skapade reservationen
`res-9a5ccc79-8a66-4046-a336-04179a86b69e` för den aktuella tråden innan kodändringar. Projektets kanoniska utvecklingsgren och `main` är skyddade i DEV-registret. Reservationen samordnar deltagare och hindrar inte externa filskrivare. Den frigörs uttryckligen efter avslutat skrivande och uppgiften lämnas för granskning.

Den installerade DEV-vyn öppnades med verkliga skrivskyddade data. Översikt, kontovyn, sortering och simuleringsdialog kontrollerades visuellt. Manuellt byte var avstängt. Inventeringen visade 19 projekt och inga inventeringsfel vid kontrollen. Antalen ändras med användningen.

Två separata Desktop-pilotprofiler startades med egna hem, Codex- och Electron-kataloger. Lokala hooks har förberetts i båda profilerna och deras mottagare har provats syntetiskt. En processrot och ett fönster per profil kunde identifieras. Fokusering av båda öppna pilotfönstren lyckades. Vid kontrollen saknade båda testtrådar. Interaktiv inloggning och skapande av en ofarlig testtråd i vardera krävs för att verifiera autentiserad navigering och lässtatus. Autentiserad Desktop-navigering eller verklig kontoväxling har ännu inte verifierats. Pilotens verktyg är begränsade till de två testprofilerna.

Full regression gav 491 godkända, 1 överhoppat och 0 fel av 492. Automatiska tester verifierar bland annat reservationsflöde, bekräftelse, avvisad eller ändrad kontoobservation och förlorat svar från förmedlaren med syntetiska data. Tidigare isolerade CLI- och App Server-tester verifierade händelser och läskvitton för syntetiska sessioner. Hooks i autentiserad Desktop och anslutning till dess befintliga App Server är fortfarande overifierade.

### Begränsningar och nästa steg

- Läs/oläst i Desktop och exakt skillnad mellan modellarbete, verktyg, väntan och avbrott är okända där tillförlitliga signaler saknas. Hook-signaler är kortlivade. En avslutad körning färdigställer inte en utvecklingsuppgift.
- Säker direktöppning av verkliga trådar förblir avstängd tills två autentiserade pilotprofiler har verifierats. Testa befintligt fönster och stängd målprofil innan routning aktiveras.
- Autentiseringsreparation, kvotaktivering och fortsättning är förhandsvisningar. AUTO visas och simuleras. Verkliga tester av konto-, kvot- och sessionsåtgärder kräver användarens godkännande.
- Ingen global hook, automatisk utveckling, Quire-synkronisering, merge eller produktionsdriftsättning aktiverades. Terminalen behövs för de återstående verkliga åtgärderna.
- Fortsätt med den kontrollerade Desktop-piloten och verifiera därefter verkliga åtgärder en i taget med godkännande. Se [funktionsmatrisen](codex-status-function-matrix.md), [samordningspiloten](codex-status-coordination-pilot.md) och [DEV-handboken](codex-status-dev.md).

Starta **Codex Status DEV** från Linux Mints programmeny. Stoppa med **Codex Status DEV – Stoppa**. Den frivilliga manuella förmedlaren startas med **Codex Status DEV – Aktivera manuella åtgärder**. Föregående DEV-release kan återställas med `codex-status-dev rollback`. DEV-tillståndet bevaras.

---

## Tidigare arbetsomgång

# Codex Status – beständig utvecklingsrapport

## Desktop-integration och samordning · 2026-12-16

Gren `codex/status-desktop-integration` utgår från `4a33bc3`.
Arbetskopia `~/.local/share/codex-status/instances/rosetta/codex-home/worktrees/status-desktop-integration/codex-status`.
Kodcheckpoints `61d7464`, `ae5f96a` och `1344dbe`. Den här rapportens sista commit innehåller leveransnoteringen.

DEV är uppdaterad genom den befintliga programstartaren. Tidigare release finns kvar under `previous`. Ordinarie installation, profiler, databaser och verkliga arbetskopior har lämnats oförändrade. Inga globala hooks, projektinstruktioner eller schemalagda utvecklingsjobb har aktiverats.

### Etapper

| Etapp | Resultat |
|---|---|
| A | Delvis. Två isolerade Desktop-processer startades i nästlad X-skärm utan nätverk. Ingen autentiserad testtråd eller verifierbar Desktop-renderare fanns. Exakt profil- och trådroutning är därför fortfarande spärrad. Befintlig AT-SPI-verifierare och profilkontroll är utgångspunkt för nästa pilot. |
| B | Delvis. Gamla turn-signaler blir osäkra även om rollout-filen nyligen ändrats. Kvotfel skiljs från övriga avbrott. Lokal kvittering av nya observerade resultat finns. App Server-test på syntetisk tråd visade ändrat läskvitto efter ny körning, oförändrat vid läsning och återupptagning. Desktops lässtatus är okänd. |
| C | Delvis. Isolerad CLI med syntetisk lokal modell verifierade SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, Stop och SessionEnd samt återupptagning. Övriga händelser är konfigurerade i proben men inte utlösta. Hook-mottagaren lagrar endast begränsade metadata. Separat App Server verifierade listning, start, läsning och resume. Anslutning till en befintlig Desktop-server är overifierad. |
| D | Lokal observation och beständig registrering av trådarnas projekt- och arbetskopierelationer. CLI-kommandot `coordinate` kräver uttrycklig avsikt och verifierad observerad tråd. Skrivning skapar eller återanvänder uppgift och reservation atomiskt. Ingen uppgift skapas från en titel eller antagen avsikt. |
| E | Isolerad Git-pilot med två arbetskopior, samtidiga processer, återupptagning, läsning, skyddad huvudkopia, projektavvikelse, granskningsmarkering vid kvotavbrott och kraschad låsägare. Reservationer består över omstart och frigörs aldrig av tid eller avslutad körning. Ingen teknisk skrivspärr för externa processer. Desktop äger sina arbetskopior. |
| F | Funktionsmatris i [terminalmatrisen](codex-status-function-matrix.md). Grafisk inventering av 34 terminalingångar, tjänstediagnostik, instansvis rankning och AUTO-simulering samt kontoåtgärders grundvillkor. Verkliga profiländringar och automatisk fortsättning är spärrade. Full operativ terminalparitet återstår. |
| G | Kompakt kontotabell, instansobservationer, sparade återställningar, prioritet och rekommendationer. Översikten visar nya lokalt kvitterbara resultat och samordningskonflikter. Inställningar visar terminalfunktioner och systemd-status. Befintlig systemfältsikon och filtrerade notiser behålls. |
| H | Separat worktree, Git-checkpoints, regressioner, installation och rollback i tillfälligt hem, samt verifierad DEV-uppdatering. Huvudvyer kontrollerade med verkliga skrivskyddade data. |

### Praktiska resultat

- Installerad Codex CLI 0.177.4 användes i tillfälliga profiler. Ingen riktig modellkvot användes av proberna.
- App Server kunde läsa och återuppta en syntetisk sparad tråd. En separat CLI-återupptagning medan App Server höll trådens skrivare avvisades med en thread-store-konflikt. Efter att testservern stoppats lyckades återupptagningen. Detta säger inget om andra processers rätt att skriva i Git.
- `thread_read_receipts` fanns i testprofilen. Ett nytt syntetiskt turn-resultat ändrade raden. `thread/read` och `thread/resume` ändrade den inte i testet. Desktops markering vid visning och verklig oläststatus återstår att verifiera.
- Desktop-proben använde Xephyr, isolerad D-Bus, tillfälliga profiler och nätverksisolering. Två processer levde under testet. AT-SPI gav inga säkert identifierade Desktop-renderare. Inloggade testtrådar saknades. Testet verifierade därför varken exakt fönsterfokus eller trådnavigering.
- Hook-proben körde även den nya mottagaren och kontrollerade att endast tillåtna metadata sparades. Godkännande, avbrott, kompaktering och subagenter utlöste inga verifierade hook-händelser i detta test. Desktop-hooks förblir overifierade.
- Pilotens två samtidiga reservationer av samma worktree gav en vinnare och en konflikt. En kraschad låsägare återställdes utan att reservationen frigjordes. Kvotavbrott simulerades med granskningsmarkering.
- Full Node-regression gav 488 godkända, 1 överhoppat och 0 fel av 489. Installation och rollback testades i tillfälligt hem med systemctl-stub. DEV startades därefter med bevarat datalager.
- Vid livekontrollen visades 2 instanser, 652 trådar, 19 projekt, 52 worktrees och 8 kontorader. Inventeringen hade 0 fel. Antalen ändras med användningen. Både DEV-tjänsten och systemfältsikonen var aktiva.

### Beslut och kvarstående begränsningar

- Automatisk observation använder befintliga observatörer och Git-inventering. En agent måste bedöma skrivavsikt och uppgiftsidentitet. DEV skapar inga riktiga worktrees och startar inga utvecklingsjobb.
- Reservationen är ett gemensamt registerlås för samverkande klienter. Den ger ingen garanti mot samtidiga externa filskrivare. Osäkerhet kräver granskning.
- Hook-signaler visar senast observerad aktivitet under högst två minuter. Utan hook eller tillförlitligt turn-event är aktuell modellfas och väntan okända. En gammal signal avslutar aldrig ett arbete.
- Kontorankning och AUTO-förhandsvisning återanvänder befintlig logik. Aktiverings- och reparationsvyerna visar grundvillkor, inte ett godkännande av verklig åtgärd. Ingen verklig inloggning, kontoväxling eller fortsättning körs.
- Bättre routning kräver två behöriga autentiserade testprofiler med testtrådar och fungerande AT-SPI i deras skrivbordssession. Om interaktiv inloggning krävs behöver användaren själv genomföra den. Ingen sådan inloggning har gjorts.
- Global hook-installation, ändring av verkliga AGENTS.md, Quire och schemalagd behandling är avstängda.

### Start, återställning och bilder

Starta **Codex Status DEV** från Linux Mints programmeny. Stopp finns under **Codex Status DEV – Stoppa**.
Alternativt `~/.local/share/codex-status-dev/bin/codex-status-dev open`.
Återställ föregående DEV-release med samma kommando och argumentet `rollback`, starta sedan med `open`. Datalagret bevaras.

Skärmbilder finns privat i `~/.local/share/codex-status-dev/screenshots/desktop-integration-2026-12-16`. De innehåller lokala projekt- och kontoetiketter.

### Fortsättning

Se [kontrollerad pilot](codex-status-coordination-pilot.md). Verifiera autentiserad Desktop-routning med två profiler, inklusive befintligt fönster, stängd målprofil och avbruten navigering. Börja sedan med ett uttryckligen valt projekt och granska reservationer manuellt. Behåll ordinarie terminalfunktioner tills deras grafiska åtgärder har verifierats separat.

---

## Tidigare arbetsomgång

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
