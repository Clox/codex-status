# Codex Status som primär klient

## Arbetsläge 2026-12-16

Utvecklingsgren `codex/status-primary-client` i arbetskopian
`~/.local/share/codex-status/instances/rosetta/codex-home/worktrees/status-primary-client/codex-status`.
DEV-uppgift `status-primary-client`, arbetskopia `wt-7c6f6f9baa031c425277`,
reservation `res-f8cc9ee1-07e3-4f7a-9156-8476b2e44908`.
Reservationen behålls för granskning. Git-loggen visar exakta checkpoints.

| Etapp | Läget | Verifiering och återstående arbete |
|---|---|---|
| 1 Övergång | Klar | Återanvändbar instruktion i [desktop-retirement-prompt.md](desktop-retirement-prompt.md). Desktop och äldre kontosystem bevaras. |
| 2 Samtal | Delvis | Start, historik, strömning, resume, fork, namn, arkiv, modell, nivå, komprimering och delade utkast. Beständig textkö med revisioner och uttrycklig återstart efter osäkerhet. Redigering av skickade meddelanden är avstängd. |
| 3 Frågor | Delvis | Fritext, alternativ och engångsgodkännanden. Planläge och standardläge förhandlas med installerat protokoll. Begäranden journalförs och blir ogiltiga vid processförlust. Fler godkännandetyper återstår. |
| 4 Inkorg | Delvis | Gemensam serverlagrad läststatus och kvittering för klientens resultat, frågor, fel och granskningsbehov. Sökning, filter och sidvisning. Äldre externa trådar kräver fortsatt integration. |
| 5 Gränssnitt | Delvis | Projektgrupper, fästen, sökning, mobilmeny, inkorg och arbetskö. Textkön kan redigeras, flyttas, pausas och tas bort. Komplett integrering av äldre kontrollcenter återstår. |
| 6 Aktivitet | Delvis | Markdown, bilder, textfiler, kommandoutdata, diff och plan. Lokala spårade textfiler kan visas inom arbetskopian. Fler binärformat återstår. |
| 7 Konton | Delvis | Separata profiler, namn, inloggning, uttrycklig återautentisering, kvoter, modeller och körningsantal. Återautentisering loggar ut profilen efter bekräftelse och kräver ny inloggning på samma konto. Ny interaktiv inloggning ej provad denna omgång. |
| 8 Kontobunden historik | Klar enligt vald begränsning | Trådar stannar i samma profil. Experimentella kontosessioner används inte. Säker överföring mellan konton ej verifierad. |
| 9 Äldre system | Delvis | Lokala timers och tjänster inventerade. Beroenden för kvarvarande Desktop-trådar behöver granskas före avveckling. Äldre system bevaras. |
| 10 Samordning | Delvis | Två separata arbetskopior och reservationer verifierade i riktiga samtidiga körningar. Resume och sändning kontrollerar nu även reservationens ägare och sökväg. Reservationer spärrar inte externa skribenter. |
| 11 Återhämtning | Delvis | Beständig journal, okänd status och spärrad omsändning. Frågor från förlorad process kan inte besvaras igen. Kö pausas vid omstart, avbrott och fel. Verklig processförlust med syntetisk worker provad med SIGKILL. |
| 12 Praktiska tester | Delvis | Tidigare autentiserade GUI-körningar verifierade kodändring, parallellitet, styrning och fråga. Denna omgång använder syntetiska GUI- och protokollprov samt isolerad felinjektion. Mobil via Tailscale ingår i slutprovet. |
| 13 Självutveckling | Delvis | En reserverad utvecklingstråd kan förbereda ett rent committat HEAD utan avbrott. Kandidaten hashas och aktivering kräver separat uttryckligt kommando och underhållslås. Rollback bevaras. Aktivering från GUI saknas. |
| 14 Prioritering | Klar | Desktop-migrering, Quire och schemalagd utveckling ingår inte. |
| 15 Säkerhet | Delvis | Regression, säkerhets- och protokollprov, samtidiga körevisioner, processkrasch och releasegrind testade. Autentiserade prov besvarar inga begäranden automatiskt. Ingen automatisk merge eller produktionsdriftsättning. |
| 16 Leverans | Delvis | DEV byggs separat och aktiveras med underhållslås och rollback. Huvudklient kräver användarens beslut och fortsatt verifiering enligt hinderlistan nedan. |

## Mobil och Tailscale

Samma webbgränssnitt, klienttjänst, kontoprofiler och projektlager används.
Mobilgatewayen lyssnar endast på loopback. Parkoppling använder en QR-kod
eller en engångskod med tio tecken som gäller i fem minuter. Koder är
engångsbruk och försök begränsas globalt. Enhetsuppgifter sparas i en privat
fil med hashade autentiseringstoken. Cookies är Secure, HttpOnly och
SameSite=Strict och gäller i högst 180 dagar. Återkallning får omedelbar
effekt. Gatewayen tillåter endast uttryckligen listade API-anrop och litar
inte på vidarebefordrade identitetshuvuden.

Öppna Codex Status på datorn och välj Inställningar → Allmänt →
Parkoppla mobil och hantera enheter. Skapa en kod och skanna QR-koden med
mobilens kamera eller öppna adressen och skriv koden. Mobilen måste vara
ansluten till Tailscale. Enheter kan återkallas i samma dialog. Kommandot
`codex-status-dev mobile-code` skapar också en kort kod lokalt.

Tailscale Serve ger privat HTTPS inom tailnet enligt dess åtkomstregler.
Använd aldrig Funnel för denna tjänst. Kontrollera befintlig konfiguration
med `tailscale serve status` innan någon Serve-port ändras. Den frivilliga
användartjänsten `codex-status-dev-mobile` startar gatewayen utan grafiskt
fönster. Stoppa den med `systemctl --user stop codex-status-dev-mobile`.
Utkast för bilagor och scrollposition förblir lokala per webbläsare.

Den tidigare gatewayen returnerade ett rått 403-svar för okända sidor,
inklusive gamla /login och /logout vid GET. Detta återskapades med den
tidigare releasen. Exakt vilken adress den rapporterade bakåtnavigeringen
nådde finns inte i någon begärandelogg. Inloggning använder nu ett
same-origin JSON-anrop och ersätter parkopplingssidan i historiken.
Gamla sidrutter leder till huvudvyn eller parkoppling. API-fel behåller
sina behörighetskontroller.

PWA-manifest, ikoner och en service worker ger hemskärmsstöd. Endast
offentliga offlineresurser cachas. Vid nätavbrott visas en anslutningsstatus
eller en återanslutningssida. Historik och API-data hämtas från tjänsten.
Gamla sessionscookies från den tidigare gatewayen kan inte migreras säkert.
Enheterna behöver därför parkopplas en gång efter uppdateringen.

Verifiering omfattade QR-avkodning med zbar, Chrome på desktop och
mobilstorlek över lokal HTTPS, bakåt/framåt, QR- och kodparkoppling,
återkallning, utloggning, service worker och simulerat nätavbrott med
återanslutning. Säkerhetstester verifierade utgångstid, engångsbruk,
begränsning av försök, beständig autentisering, återkallning, CSRF-skydd och
spärrad fjärradministration. Fysisk mobil efter uppdateringen återstår.

Se [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve).
Ingen Serve- eller Funnel-konfiguration ändras av installationen.

## Release och test

`dev/stage-codex-status-dev` skapar en release och länken `staged`.
`dev/activate-codex-status-dev` kräver att klienten kan låsas för underhåll.
En äldre klient utan låsstöd blockeras. Kontrollera dess pågående körningar
innan den stoppas manuellt. Aktivering bevarar föregående release.
Efter aktivering startas DEV med `codex-status-dev open`. Rollback använder
`codex-status-dev rollback` och samma underhållskontroll i den nya launchern.

Chrome-provet `node dev/probe-client-gui.js` använder isolerad profil och
syntetiska protokollhändelser. Sätt `MOBILE=1` för 390 × 844 och
`MOBILE_GATEWAY=1` för lokal HTTPS-gateway med tillfälligt testcertifikat.
`python3 dev/probe-client-transport.py` och
`python3 dev/probe-client-approval.py` använder installerad App Server mot
syntetisk modell. Dessa prov använder ingen riktig modellkvot.

## Verifiering av release a02588e

- `node --test test/*.test.js` gav 504 godkända, 1 överhoppat,
  0 fel av 505. Windows-provet kräver Windows.
- Installerad Codex 0.177.4 körde transport- och godkännandeproven mot
  lokal syntetisk modell. Två samtidiga profiler, verktyg, strömning, fork,
  omstart, resume, nekat godkännande och avbrott verifierades.
- Chrome med syntetiska klienthändelser verifierade desktop och 390 × 844.
  Mobilprovet gick även genom lokal HTTPS-gateway med testcertifikat och
  parkoppling. Frågor, nekande, styrning, avbrott och utkast efter omladdning
  verifierades. Detta är inte ett prov från en verklig mobil eller Tailscale.
- DEV-release `release.gWZNSAmJ` förbereddes från `a02588e`.
  Den isolerade releasens daemon och underhållslås provades med temporärt
  tillstånd. Aktiv release och tjänster lämnades orörda.
- Första aktivering av den äldre aktiva klienten kräver manuellt stopp
  efter kontroll eftersom den saknar underhållslåset. Ett verkligt
  autentiserat utvecklingsprov återstår.

## Avvecklingsinventering

Vid avläsningen var `codex-auto-continue.timer` och
`codex-five-hour-activation.timer` aktiverade. `codex-turn-observer.service`
var aktiverad. De använder respektive fortsättningslogik, aktiveringsarbetare
och Desktop-observation. `codex-auth` finns i användarens Node-installation
under `@loongphy/codex-auth`. Kontoväxlingskärnan använder det via
`lib/codex-auth-command.js`. Äldre kommandon och timers är kvar.

1. Kör pilot med de nya separata profilerna och verifiera återanslutning.
2. Inventera kvarvarande Desktop-trådar och äldre terminalanvändning.
3. När användaren godkänt avveckling, stoppa de äldre timerfunktionerna
   var för sig och verifiera att inga äldre arbeten är beroende av dem.
4. Behåll paketet och konfigurationen som reserv under pilotperioden.
   Avinstallation kräver ett separat beslut.

Inga enheter, timers eller paket ändrades i inventeringen.

## Autentiserad pilot och rättning 2026-12-16

Den godkända releasen `release.gWZNSAmJ` aktiverades med föregående
`release.ftMGsQp5` bevarad. Ett avgränsat autentiserat GUI-prov genomfördes.
Tråden slutfördes, men verktygen kunde inte starta och testkoden förblev
oförändrad. De två godkännandefrågorna hann försvinna innan svaren kunde
tillämpas. Inga svar återspelades.

Felet återskapades utan modellkvot med installerad App Server och en lokal
syntetisk modell. En minimal /dev-miljö i den isolerade namnrymden rättade
processstarten. Kontoseparationen verifierades igen. Godkännandevyn visar
nu även orsak och arbetskatalog när de finns. Okända typer av
kommandogodkännanden kan endast nekas.

Efter rättningen gav regressionen 505 godkända, 1 överhoppat och 0 fel.
Windows-provet kräver Windows. Desktop och mobil via lokal HTTPS testades i
Chrome med syntetiska händelser. Transport, samtidiga syntetiska profiler,
godkännande och avbrott verifierades med installerad App Server.
`node dev/probe-client-sandbox.js` verifierade kommandostart med den
korrigerade isoleringen och syntetisk modell. Ett nytt autentiserat
utvecklingsprov kräver separat godkännande.

Tailscale Serve är konfigurerad privat på port 8447 för DEV-gatewayen.
HTTPS, parkoppling, delad översikt och avvisning av obehöriga anrop och
främmande ursprung verifierades lokalt. En fysisk mobil har ännu inte provats.
Den tidigare långa parkopplingsnyckeln ersätts av engångskoder och QR-koder.

## Godkänd aktivering och autentiserat prov 2026-12-16

Releasen `release.CsGvMJtD` (commit `cc16ae6`) aktiverades med
underhållslås. Föregående `release.gWZNSAmJ` finns kvar för rollback.
DEV-klienten och mobilgatewayen startades om. Ordinarie installation och
andra utvecklingsarbeten lämnades orörda.

Ett autentiserat GUI-prov på kontot Oscar slutfördes i tråd
`01a28048-2b74-7512-b7dc-db928690e546` och arbetskopia
`wt-034e8fc879f07fbe2c03`. Diffen ändrade enbart subtraktion till
addition i sum.js. Ett separat skrivskyddat test i en isolerad namnrymd
godkändes. Arbetskopian och diffen bevaras för granskning. Provet omfattade
en modellkörning. Frågor och godkännanden verifierades i syntetiska GUI-prov,
och tidigare autentiserade kontoprov verifierade samtidiga profiler.

Tailscale Serve på 8447 svarade över HTTPS och var markerad `tailnet only`.
Fysisk mobil och dess nätverksregler behöver fortfarande provas av användaren.

## Delade textutkast

Nästa checkpoint lägger till uttrycklig lagring och hämtning av textutkast
per konto och tråd. Samtidiga ändringar skyddas med revisionskontroll.
Bilagor och scrollposition förblir lokala. Delade utkast rensas genom att
spara tom text. Funktionen är testad i desktop och mobil Chrome med syntetiskt
protokoll och ligger i arbetsgrenen tills en ny DEV-release aktiveras.

Regression efter tillägget gav 506 godkända, 1 överhoppat Windows-prov och
0 fel av 507. Delade utkast verifierades även över den lokala HTTPS-gatewayen
i Chrome med mobilmått.

Efter aktivering verifierades den riktiga Tailscale-adressen med en separat
Chrome-profil i mobilstorlek. Parkoppling, omladdning, bakåt/framåt, manifest
och återkallning fungerade. Endast provets egen enhet skapades och återkallades.
Provet kan köras med `node dev/probe-live-mobile-gui.js HTTPS-ORIGIN`.
Hela regressionssviten gav 507 godkända, 1 överhoppat Windows-prov och 0 fel.

## Autentiserade parallellprov och återhämtning

Två riktiga GUI-körningar på separata konton överlappade. Tråd
`01a280c8-e2d0-7bf2-9ff2-d6209d03c7ac` rättade addition och lade till ett
test för negativa tal efter styrning. Tråd
`01a280c8-ec08-7681-8fab-63b17d94d26e` rättade formattering.
Båda testades separat i skrivskyddad namnrymd. Arbetskopiorna
`wt-909210c5401035ae540e` och `wt-6793c8a488d31683bf8e` är markerade för
granskning och bevarade.

Ett exakt pwd-godkännande klickades av det första provskriptet. Skriptets
automatiska svar har tagits bort. Framtida riktiga godkännanden och frågor
ska besvaras uttryckligen av användaren. Någon verklig frågebegäran
observerades inte i dessa två körningar.

Codex 0.177.4 kräver flaggan `features.default_mode_request_user_input` för
frågor i standardläge. Funktionen är under utveckling i CLI. Klientens egna
App Server-processer aktiverar flaggan och använder det vanliga
frågeprotokollet. `node dev/probe-client-question.js` verifierar det med
syntetisk modell. Ett framtida versionsbyte kräver nytt protokollprov.

## Självutveckling i Codex Status

Efter aktivering av `release.rqOgIEcG` skapades en separat arbetskopia
från projektets utvecklingsgren `codex/status-primary-client` direkt i
Codex Status. Tråd `01a280d1-f8c7-77f1-83a0-d6471d654c52` frågade via
`item/tool/requestUserInput` om återhämtningsavsnittets omfattning.
Användarens uttryckliga val skickades till den aktuella GUI-begäran.
Körningen skrev dokumentationen och körde `git diff --check`. Diffen
granskades och avsnittet införlivades i denna gren. Arbetskopia
`wt-691fc7d8823346f8a063` och dess reservation bevaras för granskning.

Tailscale-provet kördes igen med en separat Chrome-profil. Användaren har
också bekräftat fungerande åtkomst från fysisk mobil. Ordinarie installation
och övriga projekts körningar ändrades inte.

## Senaste verifiering

`node --test test/*.test.js` gav 509 godkända, 1 överhoppat och
0 fel av 510. Windows-provet kräver Windows. Desktop- och mobilproven
i Chrome passerade med syntetiska händelser och lokal HTTPS-gateway.
Planläge och återgång till standard provades mot installerad App Server
med syntetisk modell. Frågeprotokollet provades även med experimentell
kapabilitet aktiverad. Autentiserad planering återstår att prova.

Starta DEV med `~/.local/share/codex-status-dev/bin/codex-status-dev open`.
Vid behov kan föregående release återställas med samma kommando och
argumentet `rollback` när klienten är i vila. Starta sedan med `open`.
Privat mobilåtkomst startas med användartjänsten
`codex-status-dev-mobile.service` och befintlig Tailscale Serve.

## Aktiverad DEV 2026-12-16

Release `release.EPqdM7xu` byggdes från `30fa649029cdf7710877210697b8993df897c622` på
`codex/status-primary-client`. Föregående release `release.DCJOtHL6` finns kvar
som rollback. Aktivering passerade underhållslåset. DEV-klient, webb och
mobilgateway startades igen. Ordinarie arbetskopia lämnades orörd.

Senaste regressionen gav 509 godkända, 1 Windows-prov överhoppat och 0 fel.
Chrome på desktop och mobil verifierade projektfästen och öppning av
granskningsuppgift med syntetiska data. Tailscale-provet fick först en
webbläsartimeout och passerade vid omkörning. Provets egen parkoppling
återkallades. Timeoutdiagnostik har förbättrats i provskriptet.

Rekommendation vid denna checkpoint är avgränsad pilotdrift. Kontobunden
historik, osäkra körningstillstånd, väntande frågor vid tjänstekrasch och
ännu ej verifierad kö- och redigeringssemantik begränsar en bred övergång.

## Senare kandidat

Kontextkomprimering har verifierats mot installerad App Server med syntetisk
modell och i GUI med syntetiska händelser. Regressionen gav 510 godkända,
1 överhoppat Windows-prov och 0 fel av 511. Ett mobilprov fick timeout vid
återanslutning och ett senare prov saknade manifestdata vid första läsningen.
Mobilens offlinesida försöker nu återansluta regelbundet även om webbläsaren
missar nätverkshändelsen. Service worker använder en ny cacheversion.
Desktop- och mobilproven passerade vid omkörning.

## Senast aktiverad release

`release.OOzyB9Sd` är aktiverad från
`a14f2e5e49745c23021591402b7a8e7aa7373712`. Rollback pekar på
`release.EPqdM7xu`. Underhållslåset godkände aktiveringen. Webb,
klienttjänst och mobilgateway är aktiva. Chrome genom privat Tailscale
verifierade parkoppling, beständig cookie, historik, PWA och återkallning.
Den senaste ändringen av offlineåteranslutning provades i mobilstorlek.
Fysisk mobil har tidigare verifierats av användaren.

Den här rapportuppdateringen är dokumentation efter aktiveringen.

## Implementationsomgång 2026-12-16

Den här tabellen beskriver nuvarande arbetskopia. Äldre verifieringsavsnitt
nedan är historiska checkpoints.

- Återhämtning: separat process fick SIGKILL. Begäran blev utgången,
  körningen okänd och kön pausad. Simulerat tappad sändningsbekräftelse
  blockerade omsändning. App Server-frånkoppling och samtidiga körevisioner
  testades separat.
- Självutveckling: en syntetisk aktiv utvecklingstråd förberedde ett rent
  Git-commit utan att stoppas. Ändrad kandidat och aktivt underhållslås
  avvisades i isolerade prov. Aktivering sker separat.
- Kö: ordning, redigering, paus, borttagning och uttrycklig fortsättning
  finns. Automatisk leverans sker endast efter bekräftad avslutning medan
  tjänsten lever vidare. Endast text stöds.
- Inkorg: gemensam status och kvittering, filtrering och sidvisning.
  Granskning kan öppna arbetskopians diff. Kontodialogen visar körningar,
  modeller och kvot. Återautentisering kräver användarens nya inloggning.
- Säkerhetsgranskning: autentiserade GUI-prober väntar på användaren.
  Prober med automatiska protokollsvar använder isolerade syntetiska modeller.
  Ett instabilt SIGKILL-prov rättades genom att hålla testprocessen vid liv
  tills föräldern skickar signalen.

### Kvar före huvudklient

- En förlorad App Server-begäran kan inte återupplivas. Kontrollera historik
  och återanslut manuellt innan nytt arbete startas.
- Osäkra köposter kräver granskning. Bilagor kan inte köas och skickade
  meddelanden kan inte redigeras säkert.
- Kontohandoff mellan profiler och interaktiv återautentisering behöver
  fortsatt verklig verifiering. Äldre Desktop-trådar förblir separata.
- Full gemensam inkorg för externa trådar och aktivering från GUI saknas.
  Aktivering görs från datorn med underhållslås.
- Fortsätt avgränsad pilot tills verklig köleverans, återanslutning och
  kontoflöden har verifierats i normal användning. Desktop och det äldre
  kontosystemet behålls som reserv.

## DEV aktiverad och verifierad 2026-12-16

`release.OVnMGtvU` byggdes från `c992e2c09318fa3b0aa4696f266a95d5ce043b32`.
Rollback pekar på `release.OOzyB9Sd`. Underhållslåset godkände
aktiveringen och DEV-webb, klienttjänst och mobilgateway är aktiva.
Ordinarie installation, konton och andra arbetskopior lämnades orörda.

Hela regressionssviten gav 520 godkända, 1 överhoppat Windows-prov och
0 fel av 521. Syntetiska GUI-prov omfattade desktop och mobil, kö,
frågor, godkännanden, styrning, avbrott och granskning. Kontrollerad
processkrasch och osäker leverans provades i isolerade miljöer.
Autentiserade GUI-prober besvarar inga verkliga frågor eller
godkännanden automatiskt. Ingen ny verklig modellkörning startades i
denna omgång.

Chrome via privat Tailscale verifierade parkoppling, beständig cookie,
bakåt/framåt, PWA-manifest och återkallning. Provets egen enhet
återkallades. Läsproven mot aktiv klienttjänst för översikt, inkorg och
releaslista passerade. Fysisk mobil testades av användaren vid tidigare
checkpoint. Fortsatt rekommendation är avgränsad pilot enligt hindren ovan.

## Konversationsarbetsyta 2026-12-17

Arbetsgrenen `codex/conversation-workspace` utgår från
`codex/status-primary-client` vid `98f1092`. Den tidigare arbetskopian och
den aktiva DEV-versionen lämnas orörda under utvecklingen.

- Projekt och trådar ligger först i navigationen. Inkorgen har en räknare
  och en infällbar förhandsvisning. Kontrollcentret finns kvar under egen meny.
- Trådar har länkar som fungerar med webbläsarens historik. Sidopanelen kan
  döljas och ändra bredd på datorn. Mobilen använder en pekvänlig meny.
- Meddelandefältet ligger längst ner. Modell och arbetsläge finns i en
  infällbar del. Trådåtgärder och klientverktyg är samlade i menyer.

### Observationer från pilotarbetet

- Funktionsfel. Bakåt från en tråd till rotadressen kunde återöppna samma
  tråd. Rotadressen hanteras nu som konversationsvyn. Ett mobilprov
  återskapade och verifierade rättningen.
- Användbarhet. Kontrollcenterlänkar och inkorgsförhandsvisningar trängde
  undan projektlistan. De har flyttats till infällbara delar. En gammal
  vy kunde också synas medan nästa tråd laddades. Nu visas en laddningsvy.
- Teknisk begränsning. Trådarna är fortsatt kontobundna. Mobilproven här
  använder Chrome och lokal HTTPS med syntetiska händelser. Fysisk mobil
  och användarens kompletteringar följs under den praktiska piloten.

### Verifiering

Hela Node-sviten gav 520 godkända, 1 överhoppat Windows-prov och 0 fel.
Chrome provades i 1440 × 900 och 390 × 844. Proven omfattade trådhistorik,
strömning, navigation, kö, frågor, godkännanden, styrning, avbrott och utkast.
Desktopprovet kontrollerade även sidopanelens storlek och kollaps.
GUI-proven använder syntetiska protokollhändelser.

### Förberedd DEV

`release.xC2tcA` är förberedd från `5fc264d59695a659afd43fc60804fbb9a3be11aa`.
Kontrollsumman verifierades. Aktiv release är fortsatt `release.OVnMGtvU`.
Ingen aktivering utfördes. Vid slutkontrollen var DEV-tjänsterna nere efter
värdens omstart. Den redan aktiva versionen startades utan versionsbyte.
Översikt och HTTP svarade därefter, och webb, klient och mobilgateway var
aktiva. Inga väntande begäranden eller aktiva körningar rapporterades vid
kontrollen.

När utvecklingstråden är klar och klienten är i vila kan kandidaten aktiveras
från datorns terminal med
`~/.local/share/codex-status-dev/bin/codex-status-dev activate-pending release.xC2tcA`.
Underhållslåset blockerar aktivering vid pågående eller osäkert arbete.
Öppna därefter med `~/.local/share/codex-status-dev/bin/codex-status-dev open`.
För återställning när klienten är i vila används samma program med
`rollback`, följt av `open`. Vid behov startas mobilgatewayen med
`systemctl --user start codex-status-dev-mobile.service`.

## Fortsättning 2026-12-17

De ursprungliga 16 etappernas historik ovan är bevarad. Den nya omgången
förbättrar etapp 2–6 med sidvis historik, sökning, kökontroller och en
projektbaserad startvy. Etapp 7–9 har kontobunden historik och granskad
sammanfattning för nya trådar. Etapp 10–11 har fortsatt reservationsskydd
och en filvis granskning. Etapp 12–16 har en grafisk releasebegäran,
återställningsväg, mobilanpassning och isolerade tester. Aktivering av den
nya kandidaten har inte utförts. Äldre Desktop-trådar visas skrivskyddat och
kräver manuell överlämning. Se [den nya rapporten](codex-primary-client-round-progress.md)
för verifieringsnivåer och kvarstående begränsningar.

## Fortsättning efter första checkpoint

Andra omgången granskar varje krav mot faktisk kod och tidigare Git-bas.
Se [kravmatrisen](codex-primary-client-requirements.md) och
[omgångsrapporten](codex-primary-client-iteration-2.md) för verifieringsnivåer,
nya arbetsflöden och kvarstående hinder.
