# Codex Status DEV – egen klient

## Leverans och start

DEV har en ny sida, **Codex**, i samma navigering som kontrollcentret.
Starta med `~/.local/share/codex-status-dev/bin/codex-status-dev open`.
Välj Codex och öppna Hantera konton. Lägg till ett namn och välj Logga in.
Kopiera engångskoden och öppna standardwebbläsaren.
Välj Ny konversation, projekt och skriv ditt meddelande.
Fler inställningar innehåller konto, modell, resonemang och filändringar.
När filändringar tillåts skapas en separat arbetskopia om ingen väljs.
Starta och skicka för att inleda arbetet. Avbryt och Ge instruktion använder
App Servers turn/interrupt respektive turn/steer.

Ett stängt fönster stoppar inte tjänsten. Öppna DEV igen för att ansluta.
**Codex Status DEV – Stoppa** stoppar också klienttjänsten och dess App
Servers. En reservation förblir aktiv tills den granskas och frigörs manuellt.
Rollback görs med `codex-status-dev rollback`. Föregående DEV-release
bevaras, liksom DEV-tillståndet. Den ordinarie installationen är orörd.

## Arkitektur

- `web/codex-center/client.js` visar projektgrupper, lokala fästen,
  konversationer, verktyg och väntande frågor. DOM skapas med textnoder.
  Kod, tabeller och länkar renderas lokalt. Kontoinloggning öppnas genom systemets standardwebbläsare via ett uttryckligt klick. Länkar begränsas till HTTP(S).
- Den befintliga DEV-tjänsten förmedlar en uttrycklig lista av åtgärder
  via en lokal Unix-socket. HTTP kräver befintlig GUI-token, rätt värd och
  tillåtet ursprung. Socket och token har privata filrättigheter.
- `bin/codex-client-daemon.js` körs som separat användartjänst med egen
  livscykel. `lib/codex-client-manager.js` hanterar konton, trådar,
  körningar, reservationer, status och en begränsad granskningslogg.
- `lib/codex-app-server.js` använder Codex stdio och JSON-RPC.
  En App Server startas vid behov per konto och behålls tills tjänsten
  stoppas eller processen avslutas. Inga externa WebSocket-lyssnare används.
- Beständiga klientmetadata ligger i DEV:s `state/client/state.json`.
  Konversationshistoriken ägs av Codex. Händelser i minnet ger direkt
  status och strömning. En ny GUI-anslutning hämtar historik och aktuell
  minnesbild. Efter tjänstekrasch markeras tidigare pågående arbete som
  okänt tills Codex har kontrollerats.
- Start- och meddelandeförsök journalförs före protokollanrop. Ett osäkert
  försök skickas aldrig om automatiskt. Samma begärande-ID avvisas vid
  upprepning. En tråd har högst ett pågående startanrop i klienten.

## Version och protokoll

Installerad CLI är 0.177.4. Scheman genererades med
`codex app-server generate-json-schema --out DIR` och separat med
`--experimental`. Default gav 110 klientanrop. Den experimentella
varianten innehåller bland annat accountSession/list och switch,
thread/settings/update och thread/readState/update. Klienten opt-in:ar inte
till experimentalApi. Scheman ska genereras om vid versionsbyte.

Källor är [officiell dokumentation](https://developers.openai.com/codex/app-server/)
och [källkodens versionsbundna README](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/app-server/README.md).

| Område | Protokoll och verifiering |
|---|---|
| Autentisering | account/login/start med chatgptDeviceCode, account/read, logout. Schema verifierat, två tomma profiler startade. Interaktiv inloggning kräver användaren. |
| Konto och kvot | account/read och account/rateLimits/read. UI visar tillgängliga gränser och återställningstider från svaret. |
| Modeller och nivåer | model/list, supportedReasoningEfforts. Syntetiskt integrationstest genomfört. |
| Trådar | thread/start, list, read, turns/list, resume, fork, archive, name/set. Start, listning, historik, förgrening och resume efter omstart verifierade med syntetisk modell. |
| Körning | turn/start, steer, interrupt. Start och strömning verifierade mot installerad server. Avbrott och styrning behöver ytterligare praktiska tester. |
| Verktyg och filer | item/started, completed och delta, turn/diff/updated. Verktygshändelser verifierade syntetiskt. Full visning av diffar och testresultat behöver förbättras. |
| Godkännande och frågor | commandExecution och fileChange requestApproval samt tool/requestUserInput. Svar kräver ett uttryckligt användarval. Testat med simulerade serverhändelser. Övriga serverbegäranden avvisas. |
| Sandbox | read-only som standard, workspace-write för registrerad och reserverad worktree, on-request och approvalsReviewer user. Full åtkomst erbjuds inte. |
| MCP, underagenter och kompaktering | Servern har integrationer och händelser för dessa. Generisk verktygsvisning finns. Särskilda vyer och hela livscykeln är ännu ej verifierade. |
| Bilder och Markdown | Bildinput via protokollets image-typ, begränsad i storlek och format. Text, kod, tabeller och länkar renderas med säkra DOM-noder. Andra bilagor saknar särskild vy. |
| Fel och återhämtning | Processavbrott ger okänd status. Resume och historik efter serveromstart testade. Aktiv körning över tjänstekrasch kräver manuell kontroll. |

## Konton och gränser

Varje konto får en egen privat HOME och CODEX_HOME. Codex sköter
autentiseringen med filbaserad lagring. App Server kör i en separat
mount- och PID-namnrymd. Andra klientprofiler samt kända äldre
autentiseringsfiler och kontopooler döljs där. Detta är ett extra skydd
för kända platser och innebär ingen fullständig isolering från alla
filer som användaren kan läsa. Codex egna sandlådor styr verktygsarbetet.
Hemkataloger och autentiseringsfiler kopieras aldrig mellan konton.

Automatiskt val använder ett uttryckligen valt standardkonto eller
rangordnar behöriga konton med verifierad kvot och tillgänglig modell.
Pågående arbeten vägs in. Vid otillräckliga uppgifter krävs ett manuellt
val. En redan tilldelad uppgift startas inte om på ett annat konto.
Start blockeras om kontot uttryckligen rapporterar att
ordinarie användning är begränsad. Ingen automatisk rotation vid kvotfel
eller kringgång av kontovillkor finns. Val av modell och tillåtelse
kontrolleras slutligt av Codex.

En tråd är knuten till projekt, eventuell worktree och den kontoanknutna
Codex-lagringen. Samma tråd återupptas i samma profil. Klienten flyttar
inte historik eller autentisering mellan konton. Ett kontobyte för en
befintlig tråd saknar verifierad säker metod här. Fork sker i samma
profil. Två tomma profiler verifierades med separata App Server-processer.
Två autentiserade konton kräver interaktiv verifiering.

## Samordning och säkerhet

Skrivande start kräver en registrerad, oskyddad worktree. Klienten skapar
en tråd med workspace-write och reserverar arbetskopian genom den
befintliga samordningen innan någon tur får startas. Vid reservationsfel
blockeras trådens körningar för manuell granskning.
Projektkontroll och reservationskontroll upprepas före skrivande turer.
Ett uttryckligt klick kan skapa en ny Git-worktree på en ny gren.
Läsning kräver ingen reservation. En reservation frigörs aldrig på grund
av inaktivitet, processavslut eller avslutad modellkörning. Vid konflikt
kan en skapad tråd finnas kvar i skrivskyddat läge för granskning.

Verktygsresultat och konversationer används som text. De kan inte anropa
GUI-åtgärder. Okända godkännandetyper avvisas. Loggen innehåller
åtgärdsidentiteter och tider utan promptar eller autentiseringsdata.
Serverhändelser kan innehålla känsligt innehåll och hålls därför i minnet.
Den lokala användaren och processen med samma användaridentitet är
förtroendegränsen för socketen.

## Äldre integration och övergång

Det externa @loongphy/codex-auth 0.2.10 erbjuder login, import, switch,
registry, status, API- och AUTO-inställningar samt borttagning och städning.
För nya klientprofiler ersätter App Servers inloggning, utloggning,
kontoläsning och kvotavläsning dessa delar. Import och befintligt
kontoregister behövs fortfarande för äldre installationer. Kvot- och
prioriteringslogik kan återanvändas först när kontovillkoren tillåter det.
Ingen automatisk import eller växling utförs.

Desktop-observation, AT-SPI-navigering, kvitton och fortsättningsautomation
behålls för externa trådar under övergången. För egna trådar ersätts de av
App Server-händelser, direkta anrop och klientens läsmarkeringar. När
verkliga konton och trådar har verifierats kan Desktop-start, GUI-navigering
och externa fortsättningsmekanismer avvecklas stegvis.

Inventering av nya klientprofiler använder thread/list och kan registrera
enbart trådar vars arbetskatalog matchar ett känt projekt. Befintliga
Desktop-trådar visas i den tidigare externa trådvyn. Direkt återanvändning
av dessa kräver separat verifiering av profilägarskap och en godkänd plan.
Ingen verklig tråd har flyttats eller migrerats.

## Verifiering

- Node-regression: 495 godkända, 1 överhoppat, 0 fel.
- `node --test test/codex-client-manager.test.js` testar kontoåtskillnad,
  ägarskap, dubbla begäranden, godkännanden och reservationer.
- `python3 dev/probe-client-transport.py` kör installerad App Server mot
  en lokal syntetisk modell i isolerade profiler. Två strömningsdelar,
  verktyg, historiksidor, fork och resume efter omstart observerades. Hela klientflödet kördes också med två samtidiga syntetiska profiler och fortsatt arbete efter omstart.
- `python3 dev/probe-client-approval.py` verifierade en verklig
  protokollbegäran om godkännande, ett uttryckligt nekande och avbrott
  mot den lokala syntetiska modellen.
- Två tomma profiler startades samtidigt med den installerade binären.
  Inga modellkvoter användes för dessa kontroller.
- Den befintliga `dev/probe-codex-app-server.py` verifierade även att
  läsning och resume inte ändrade lokala läskvitton i testet.
- Fyra separata ChatGPT-identiteter verifierades som inloggade.
- Det första kontots skrivskyddade modelltest avbröts först av felaktig
  aktivitetsklassning. Ett uttryckligen godkänt omtest gav OK.
- Två ytterligare konton körde varsitt skrivskyddat OK-test samtidigt.
  Överlappande körningar observerades, båda slutfördes och inga verktyg kördes.
  Det fjärde kontot verifierades inloggat utan modellförfrågan.
- DEV startades och webbvyn kontrollerades i separat headless Chrome.
  Dialogens textfält behöll fokus och innehåll under statusuppdatering.
  Historiken för testtråden öppnades utan JavaScript-fel.
  [Skärmbild](codex-client-dev.png) visar den nya vyn.

## Återstående arbete

Testa verkliga godkännanden,
avbrott, styrning, GUI-stängning under en körning och samtidiga konton.
Förbättra återställning av väntande frågor efter omstart, diff- och
testresultatvyer, stöd för fler bilagor samt teknisk verifiering av
kontobunden historik. Automatisk kontoväxling, migrering och självständig
schemaläggning är avstängda. Ingen merge eller produktionsdriftsättning
har aktiverats.

## Pilotförberedelse 2026-12-16

Klienten visar en inkorg för väntande frågor, godkännanden, nya resultat och kända fel eller okända tillstånd. Utkast hålls per konto och tråd i GUI-sessionen. Bilder kan klistras in eller släppas och tas bort före sändning. Frågor med alternativ stöds och servern validerar svar. Begäranden får slumpmässiga lokala identifierare så att återanvända RPC-id efter omstart inte återaktiverar gamla svar.

Installerad CLI 0.177.4 har versionsbundna scheman. accountSession/list och switch är experimentella och används inte. Konton förblir isolerade och trådar kontobundna. Säker överföring mellan konton och köning eller redigering av skickade meddelanden är inte verifierade. Inga automatiska omsändningar görs.

## Första praktiska pilot

Välj Codex Status och skapa en separat skrivande worktree i klienten. Välj konto, modell och nivå och ge en liten uppgift med testkrav. Växla tråd och stäng sedan GUI:t medan arbetet pågår. Öppna igen och kontrollera historik, reservation och eventuell fråga. Granska diff och testresultat före commit. Avbryt en separat körning och kontrollera status innan återupptagning. Använd inga produktionsåtgärder.

## DEV och återställning

Förbered från den dedikerade arbetskopian med dev/stage-codex-status-dev och aktivera med dev/activate-codex-status-dev när underhållslåset medger det. Aktiveringen ändrar current och sparar previous. Starta ~/.local/share/codex-status-dev/bin/codex-status-dev open. Återställ med samma kommando och argumentet rollback enligt DEV:s stopprutin. Installera eller starta inte om tjänsten från en körning som använder den. Ordinarie installation och gamla kontosystem lämnas kvar.

## Delade textutkast

Klienten kan uttryckligen spara och hämta text i tjänstens privata tillstånd
per konto och tråd. Skrivning kräver aktuell revision och avvisas vid konflikt.
Bilagor och scrollposition lagras lokalt i webbläsaren. Textutkast skickas
aldrig till modellen genom lagringsanropet. Mobilgatewayen använder samma
anrop och lagring som desktop.

## Återhämtning vid kontaktavbrott

Vid okänd körningsstatus spärrar klienten nya meddelanden och styrning.
Välj **Kontrollera och återanslut** för att återuppta tråden (`resume`).
Kontrollera status och historik innan du skickar uppgiften igen.

Om mobilen saknar kontakt, kontrollera Tailscale. Klienten försöker
återansluta automatiskt. Om `/api/bootstrap` svarar med HTTP 401 visas
**Parkoppla igen**. Följ länken till `/pair` för att förnya parkopplingen.


## Planeringsläge

Klienten frågar den installerade App Server efter tillgängliga arbetslägen.
Planering visas när servern annonserar läget och en tillgänglig modell kan
väljas. Ett avslutat planeringssteg förbereder ett meddelande för implementation
på användarens begäran. Användaren skickar själv meddelandet. Nästa tur växlar
uttryckligen till standardläge.

Stödet använder det experimentella `collaborationMode`-protokollet i
Codex 0.177.4. Om läget saknas döljs valet. `node dev/probe-client-plan.js`
provar båda lägena mot installerad App Server med en syntetisk modell.
Det verifierar protokollet, utan att verifiera planernas innehåll med en
autentiserad modell.


## Projektfästen och granskning

Projektfästen använder kontrollcentrets befintliga inställningar och delas
mellan klienterna. Mobilgatewayen tillåter enbart ändring av projektfästen
via kontrollcentrets åtgärdsanrop. Inkorgen länkar uppgifter och
arbetskopior som väntar på granskning till respektive detaljvy.


## Kontextkomprimering

En användare kan begära komprimering för en vilande konversation.
App Server utför arbetet via `thread/compact/start`. Åtgärden kräver
bekräftelse eftersom den kan använda modellkvot. Vid osäkert svar spärras
omkörning tills konversationen har återanslutits och kontrollerats.
`dev/probe-client-plan.js` verifierar även komprimering mot installerad
App Server med syntetisk modell.

Offlinevyn kontrollerar anslutningen direkt och försöker igen var tredje
sekund tills tjänsten kan nås. Service workern använder versionerade
offlineresurser. Autentiserade API-svar cachas fortsatt aldrig.

## Beständig återhämtning och meddelandekö

Klienttjänsten skriver till sitt privata tillstånd med atomiskt byte och
synkronisering till disk. Körningsstatus, turn-id, reservationens koppling,
begäransjournal och körevisioner bevaras. En väntande protokollbegäran
finns endast i den App Server-process som skapade den. Vid processförlust
visas journaluppgifterna som utgångna eller osäkra. Gamla svar återspelas
aldrig. Återanslutning kontrollerar serverns tillstånd innan nytt arbete
kan startas.

Textkön har separata lägen för instruktion till pågående körning, nästa
körning och oskickat utkast. En köpost skickas efter en bekräftat avslutad
körning. Vid fel, avbrott, omstart eller osäkert sändningsresultat pausas
kön. En osäker post måste granskas och tas bort innan kön kan fortsätta.
Ändringar kräver aktuell revision och kan därför inte skriva över en annan
klients ändringar. Bilagor köas inte.

## Gemensam inkorg

Inkorgen beräknas från klientens trådar, levande begäranden,
återhämtningsjournal, uppgifter, reservationer och observerade kontofel.
Läststatus och kvittering lagras i tjänsten och delas mellan dator och mobil.
En levande begäran kan endast besvaras genom sitt aktuella protokoll-id.
Äldre externa Desktop-trådar finns fortsatt i kontrollcentret.

## Självutveckling

Öppna en skrivande Codex Status-tråd med giltig reservation. Committa
ändringarna och välj **Förbered DEV**. Förberedelsen arkiverar exakt
committat HEAD från den konfigurerade Git-repositorien och ändrar inte den
aktiva releasen. En smutsig arbetskopia avvisas. Förberedda kandidater visas
under **DEV-releaser** med commit och kontrollsumma.

Kör det visade kommandot på datorn när klienten är i vila. Underhållslåset
avvisar aktivering vid aktiva eller okända körningar. Kommandot verifierar
kandidatens innehåll, bevarar föregående release och startar DEV igen.
Använd `~/.local/share/codex-status-dev/bin/codex-status-dev rollback`
för återställning när klienten är i vila. Starta sedan med `open`.
Ordinarie installation, Desktop och äldre kontosystem påverkas inte.

## Lokala filer och granskning

Filvyn accepterar relativa sökvägar till spårade UTF-8-filer inom den
registrerade arbetskopian. Symboliska länkar, miljöfiler och vanliga
nyckelformat spärras. Storleksgränsen är 256 KiB. Bilagor skickas först när
användaren uttryckligen skickar meddelandet. Diffvyn jämför med registrerad
basgren eller HEAD när bas saknas och visar även status för ospårade filer.
Diffar är storleksbegränsade och undantar miljö- och nyckelfiler.

## Testskriptens gränser

Autentiserade GUI-prober väntar på användarens svar och skickar inga
godkännanden eller frågesvar. De få protokollprober som besvarar begäranden
startar en lokal syntetisk modell med en tillfällig profil. Godkännande- och
transportproberna kräver dessutom verifierad syntetisk konfiguration.
Den tidigare incidenten med automatisk klickning av ett pwd-godkännande
är dokumenterad i föregående checkpoint.

## Konversationsarbetsytan

I DEV är konversationer ingångsvyn. Projekt, sökning och inkorg ligger i
sidonavigeringen. Kontrollcentrets befintliga sidor finns under Kontrollcenter.
På datorn kan navigationen döljas och dess bredd ändras med draghandtaget
eller piltangenterna när handtaget har fokus. Dessa inställningar sparas
lokalt per webbläsare. På små skärmar öppnas navigationen som en meny.

En konversationslänk innehåller konto och tråd-id i URL-fragmentet.
Bakåt och framåt byter vy utan att stoppa körningen. Historik och status
hämtas från samma klienttjänst som tidigare. En otillgänglig tråd öppnas
inte med ett annat konto. Meddelandefältet ligger kvar vid nederkanten.
Modell, resonemang och arbetsläge finns i fältets inställningar. Ctrl+Enter
eller Cmd+Enter skickar när en ny tur får startas.

Navigering avmonterar den gamla vyn och dess lyssnare. Vid läsfel visas
en möjlighet att försöka igen. Utkast och bilagor följer fortfarande sina
tidigare lagrings- och behörighetsregler.

## Arbetsyta och överlämning 2026-12-17

Projektvyn kombinerar klientens trådar med skrivskyddad äldre inventering.
Poster dedupliceras på tråd-ID. Äldre poster öppnar kontrollcentrets
detaljvy. En manuellt redigerad sammanfattning kan sparas lokalt och användas
i en ny tråd. Ingen äldre autentisering eller historik kopieras. För egna
trådar lagrar `codex-client-handoffs` uttryckligen granskade sammanfattningar
i klientens privata tillstånd. Den nya tråden skapas och meddelandet skickas
först på användarens begäran.

Historiken hämtas i omvända protokollsidor och visas kronologiskt. Full
historik hämtas vid uttrycklig sökning eller en länk till en äldre post.
Oförändrade DOM-noder behålls vid strömning. Händelsepollning sker tätare
under körning och glesare i vila eller bakgrund. Efter nätfel används ökande
väntetid. Aktivitetsuppgifter kommer från observerade protokollhändelser.

`codex-client-files` begränsar filåtkomst och filtrerar även diff/status.
Granskningsdialogen visar bas, filvisa patchar och commitmetadata. Gamla
trådars skrivskyddade status och läskvitton förblir separata från klientens
verifierade tillstånd.

Se [releaseflödet](codex-release-workflow.md),
[notiserna](codex-browser-notifications.md) och
[omgångsrapporten](codex-primary-client-round-progress.md).

## Andra omgången

`codex-client-composer` lagrar separata privata utkast och standardval med
revisioner och storleksgränser. `composer-sync.mjs` jämför revisioner vid
återbesök och fokus. Köbilagor valideras av samma kod som vanlig sändning.
Trådspecifika ögonblicksbilder och kompakta händelser begränsar trafiken.

`codex-legacy-history` läser endast registrerade, ID-verifierade rollouts
i en begränsad arbetstråd. Historikens lokala källa bevisar inget konto.
Direkt fortsättning kräver att App Server listar samma ID för den
autentiserade profilen och att arbetskatalogen överensstämmer.
`codex-center-governance` ansvarar för revisionsskyddad projektstyrning
och Git-kontroller. [Kravgranskningen](codex-primary-client-requirements.md)
anger vilka delar som återstår.
