# Codex Status – andra implementationsomgången

Den första omgångens rapport vid `6395ede` är en checkpoint. Denna rapport
redovisar den nya omgången och dess verifieringsgränser. Den detaljerade
[kravmatrisen](codex-primary-client-requirements.md) jämför med `90d5abb` och
`6395ede`. En genomgången etapp innebär inte att alla krav är verifierade.

## Förändringar

- En sammanhållen kompositör med kompakt val av modell, nivå och läge.
  Utkast, bilagor och projektvisa standardval sparas på servern med revisioner.
  Två klienter återläser vid fokus och visar konflikter före ersättning.
- Meddelandekön bär validerade bilder och textfiler. Sökning använder
  App Servers sidvisa träffar och turankare. Verktyg och terminal visas i
  infällbara kort.
- Äldre lokala konversationer kan läsas sidvis från registrerade rollouts.
  Ursprungligt konto är okänt tills den autentiserade profilen själv listar
  tråden. Överlämning ger ett redigerbart underlag som användaren granskar.
- Projektarbetsytan visar prioriterad kö, beroenden, reservationer,
  granskning, integration, testkvitton, överlämningar och releaseplaner.
  Git-ancestry kontrolleras lokalt. Manuella test- och driftsättningskvitton
  märks som manuella. Inga driftsättningskommandon körs.
- Frivillig bakgrundsnotifierare stöder lokal Linux-notis och privat ntfy
  över Tailnet. Förberedda releaser ingår i inkorgen. Konfiguration och
  begränsningar finns i [notisguiden](codex-background-notifications.md).
- Releasearbetaren återställer tidigare version efter startfel. Vid avbruten
  växling används journalförd ursprungsversion och en uttryckligt begärd,
  fristående återställning. En redan aktiv notifierare startas om vid byte.
- Den lokala HTTP-tjänsten avvisar okända värdar även vid GET. Trådspecifika
  ögonblicksbilder och kompakta händelser begränsar data vid navigering.

## Oberoende granskning och iterationer

Granskaren fann DNS-rebinding mot lokala GET-anrop, utebliven återläsning av
utkast, för stora trådspecifika svar och en navigeringsrace vid avmontering.
Felen rättades och fick negativa tester eller GUI-regressioner. En senare
GUI-granskning hittade att ett granskat överlämningsutkast kunde ersättas
vid initiering. Även det felet rättades och provas i GUI.

## Git och omfattning

`git diff --shortstat 90d5abb..6395ede` visar 45 filer, 2 147 tillagda
och 236 borttagna rader i första omgången. Förändringar efter `6395ede`
redovisas separat i Git-loggen. Ursprungligt stöd för bland annat autentisering,
Git-översikt och gateway fanns redan. Matrisens ursprungskolumn anger vilka
krav som har ärvts och vidareutvecklats.

Vid releasebygget visar `6395ede..64ed086` 63 ändrade filer, 3 842 tillagda
och 179 borttagna rader. Totalt från `90d5abb` är det 77 filer, 5 918
tillagda och 344 borttagna rader.

## Prestandaprov

`dev/benchmark-client-render.js` kör den riktiga webbklienten och HTTP-tjänsten
med syntetiska 300 projekt, 12 000 trådar, 1 200 historikposter och tio
simulerade samtidiga strömmar. `FULL_OVERVIEW=1` återskapar det tidigare
svarets omfattning vid trådbyte. Chrome körs med separat profil. Mobilprovet
använder emulerad mobil layout. Mätningarna är enskilda körningar.

| Mått | Före | Efter |
|---|---:|---:|
| 11 trådspecifika översiktssvar | 24 136 882 B | 3 278 B |
| Total datamängd, dator | 29 479 451 B | 5 314 243 B |
| Total datamängd, mobil | 29 684 920 B | 5 450 795 B |
| Historik, dator | 8 062 ms | 6 719 ms |
| Historik, mobil | 13 601 ms | 11 447 ms |
| Renderat alla projekt, dator | 932 ms | 684 ms |
| Renderat alla projekt, mobil | 855 ms | 1 459 ms |
| Webbläsarens uppgiftstid, dator | 11,90 s | 9,46 s |
| Webbläsarens uppgiftstid, mobil | 27,06 s | 20,08 s |

Mobilens projektpresentation blev långsammare i detta prov. Den fullständiga
listan renderades med 300 grupper och 2 401 navigeringsrader. Den stora
trafikvinsten kommer från trådspecifika svar. Den inledande fullständiga
klientöversikten kostade fortfarande cirka 4,4 MB.

Ett separat 180-sekundersprov navigerade upprepat med strömning och tog
34 minnesprov. JavaScript-heap efter insamling var 7,1 MB. Vid sex sekunders
vila uppmättes 0,06 s CPU för Chrome-processerna och fem nätverksanrop på
38 424 B. Provet kördes samtidigt med andra verifieringar och ger därför
ingen isolerad tidsjämförelse. RSS summerar delade sidor flera gånger.
Provet kan inte utesluta läckor över dygn eller mäta mobilradio.

## Säkerhetsgranskning

Negativa tester omfattar värd/origin och mobil parkoppling, kontoägarskap,
utgångna godkännanden, filvägar och filsignaturer, bilagegränser, privata
notisadresser, samtidiga revisioner, osäker sändning och releaseintegritet.
Konton isoleras med separata profiler och filsystemsspärrar. Notiser bär
fasta kategorier. Kvotfel som App Server uttryckligen rapporterar pausar kön
och möjliggör granskad överlämning. Faktiska kvotfel har inte framkallats.

## Verifieringsnivåer

Slutlig regressionskörning med `node --test --test-concurrency=4 test/*.test.js`
gav 577 godkända, 0 underkända och 1 överhoppat Windows-specifikt test av
578. Releaseprovet genomförde även ett verkligt byte av temporära versioner
följt av återställning från ett journalfört avbrott.

- Fyra verkliga registrerade klientprofiler kontrollerades skrivskyddat.
  Kontonas listor innehöll sammanlagt tio trådar och ingen matchade
  den äldre inventeringens ID. Det går därför inte att lova direkt
  kontoåterupptagning för befintliga äldre trådar.
- Ett begränsat läsprov av 20 äldre poster per registrerad profil
  lyckades. Innehållet skrevs inte till logg. Utdragens ursprungliga
  konto kan inte fastställas från den lokala rollouten.
- Installerad App Server provades med syntetisk modell för sökning,
  turankare, sidning, strömning, förgrening och resume. Inga verkliga
  godkännanden besvarades automatiskt.
- GUI-prober använder syntetiska data och lokal HTTPS-gateway. Dator
  och mobil har visuellt granskats. Slutproberna passerade för dator,
  mobilgateway och surfplattebredd. Se [skärmbilder](screenshots/).
- Releaseprovet byter riktiga temporära Git-arkiv och lokala
  daemonprocesser. En isolerad ersättare styr systemd-kommandon.
  Väntan, avbrott, återställning och startfel provas. Värdens systemd
  och aktiva DEV-tjänster har inte växlats.
- Notisprovet använder en lokal TLS-server och ersatt `notify-send`.
  Fysisk telefon och riktig privat ntfy-server har inte provats.

## Kvarstående begränsningar

Direkt återupptagning över kontogränser är inte verifierad eller
implementerad. Ny tråd med granskad kontext är tillgänglig. Ny
återautentisering och verkligt kvotavbrott kräver användarmedverkan.
Redigering av redan skickade turer saknar verifierad semantik.
Omedelbar iOS-notis kräver extern upstream enligt ntfy; ingen sådan
konfigurerades. Fysisk mobil, hjälpmedel och långvarig användning
på verklig mobilanslutning återstår att verifiera.

## DEV-kandidat

- Gren `codex/primary-development-client`.
- Arbetskopia `/home/oscar/.local/share/codex-status/instances/rosetta/codex-home/worktrees/primary-development-client/codex-status`.
- Byggd från ren commit `64ed0867a6a6930662ac37eab17122ef21ee496f`.
- Kandidat `release.FJlj4u`, SHA-256
  `fc354c1bb7955673806c180acee2165776728c4490dec8c75da7f21ac2d41bea`.
- Integritetskontroll och Node-syntaxkontroll passerade. Kandidaten är förberedd
  och har inte aktiverats. `current` förblev `release.xC2tcA`, och `previous`
  samt `staged` förblev `release.OVnMGtvU`.
- Denna kvittocommit innehåller endast dokumentation. Kandidaten innehåller
  koden från byggcommit ovan.
