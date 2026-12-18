# Kravgranskning för primär utvecklingsklient

Jämförelsen använder ursprungsbasen `90d5abb`, föregående checkpoint
`6395ede` och denna omgångs Git-diff. Granskningen avser beteendet i koden.
En knapp, ett test med falsk server och ett autentiserat prov räknas som
olika bevis. Föregående etappstatus ersätter inte acceptansproven nedan.

**Ursprung:** B = fanns vid 90d5abb, 1 = tillkom eller ändrades i första
omgången, 2 = ändrat eller tillagt i denna omgång. Flera värden anger fortsatt
arbete. **Bedömning:** F = implementerat och verifierat enligt angivet prov,
I = implementerat men otillräckligt praktiskt verifierat, D = delvis,
B = enbart tidigare stöd, S = enbart simulering, N = saknas, X = externt
hinder verifierat. F gäller endast det uttryckliga kriteriet i raden.

## 1 Förberedelser

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Bas och arbetskopia | 1 | F | Gren utgår från 90d5abb och huvudkopians ändringar bevaras. Git-logg och worktree-lista. |
| Tidigare rapporter | B,1,2 | F | Basrapport, arkitektur och matris jämförs med diffen. Denna matris skiljer tre nivåer. |
| Plan och acceptans | 1,2 | F | Checkpoints och kvarstående hinder finns i denna matris och omgångsrapporten. |
| Oberoende granskning | 2 | F | Separat granskare hittade Host- och synkfel. Regressionstest och rättning finns i 931e8f9 och composer-sync. |
| Parallellt arbete | 2 | F | Avgränsade UX-, styrnings- och notifieringsuppgifter har separata commits. |

## 2 Designsystem och hela gränssnittet

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Typografi och hierarki | B,1,2 | I | Mörkt tema, turkos accent och kompakta ytor. Skärmbilder i rapporten och GUI-prob. |
| Ikoner, avstånd, ramar | 1,2 | I | Sammanhållet meddelarfält och mindre permanent synlig kontrollmängd. Visuell granskning av dator och mobil. |
| Fokus och tangentbord | B,1,2 | F | Fokusmarkering, palett och sidopanel kan användas med tangentbord. GUI-prob och CSS. |
| Kontrast och rörelse | B,1,2 | D | Fokus och reducerad rörelse stöds. Fullständig hjälpmedels- och kontrastgranskning återstår. |
| Tomma lägen, laddning och fel | B,1,2 | I | Vyer visar fel och återförsök där RPC kan misslyckas. GUI och felinjektion. |
| Inkorg, kontrollcenter, inställningar, release | B,1,2 | I | Granska respektive vy i isolerad GUI; visuella belägg i rapporten. |
| Mobil interaktion | 1,2 | D | Smal layout, återanslutning och gateway provas i Chrome. Fysiskt tangentbord på ny kandidat återstår. |

## 3 Projekt- och konversationsnavigation

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Projektmappar och riktiga titlar | B,1,2 | F | Gruppera klient- och äldre poster med faktiska titlar. project-navigation och navigeringstest. |
| Namngivning och arkivering | B,1 | F | Namn/arkiv använder protokollmetoder med uttrycklig åtgärd. Manager- och GUI-prov. |
| Fästen, infällning och bredd | 1,2 | F | Ändrade navigeringsval består efter omladdning. GUI och workspace-layout. |
| Sortering, filter och sökning | 1,2 | F | Projekt och trådar kan filtreras utan att tappa ID. Navigeringstest och renderingsprov. |
| Kontextmeny och ny tråd | 1,2 | I | Projektmenyn öppnar ny tråd med projekt valt. GUI-prob och operations.js. |
| Status och summering | 1,2 | F | Väntan, fel och körning summeras från observerade signaler. project-navigation-test. |
| Stora listor | 1,2 | F | Faktisk DOM mäts i separat renderingsprob, se prestandarapport. |
| Administration | B,1,2 | I | Kontrollcenter och verktyg nås från separat navigation. GUI-prob. |

## 4 Ny konversation

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Skriv direkt | 1,2 | F | Ny vy fokuserar skrivytan. GUI-prob. |
| Projekt och konto | B,1,2 | F | Val är synliga och rätt konto krävs före start. Manager-test. |
| Modell, nivå och plan | B,1,2 | F | Tillgängliga modeller/lägen hämtas och verifieras före tur. Protokoll- och GUI-prov. |
| Arbetskopia, bas och behörighet | B,1 | F | Skrivning kräver registrerad arbetskopia och reservation. Negativa manager-test. |
| Bilagor | 1,2 | F | Validerade filer/bilder följer start och skickning. Attachment-test och GUI. |
| Globala och projektvisa standardval | 1,2 | F | Serverlagrade revisioner läses från två klienter och projekt isoleras. Composer- och synktest. |

## 5 Konversationshistorik

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Växande skrivfält och roller | 1,2 | F | Separata roller och växande fält i dator-/mobilprov. |
| Markdown, kod, tabeller, listor | B,1,2 | I | Renderas med DOM-noder och kopieringsknappar. GUI och renderkod. |
| Verktyg och terminal | B,1,2 | I | Separata infällbara aktiviteter med begränsad utdata. GUI-prob och skärmbilder. |
| Diff och filer | B,1,2 | F | Bas, status och spårade filer granskas med sökvägsspärrar. client-files-test. |
| Bilder och dokument | 2 | F | Endast spårade, storleksbegränsade PNG/JPEG/WebP/PDF med rätt signatur. Negativa filtest. PDF hämtas för lokal visning. |
| Sökning och meddelandelänk | 1,2 | F | searchOccurrences ger sidvis träff och turnCursor öppnar rätt tur. Installerad App Server-prob. |
| Scroll och långa trådar | 1,2 | F | Äldre sidor behåller position och läsare dras inte ned vid strömning. GUI och renderingsprob. |
| Fel och avbrott | B,1,2 | F | Okänt tillstånd visas och osäker sändning återspelas inte. Recovery-test. |
| Redigera, förgrena, återuppta | B,1 | D | Förgrening och resume provas mot App Server. Redigering av skickad tur erbjuds inte utan verifierad semantik. |

## 6 Meddelandefält och körning

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Kompakt komponent | 1,2 | I | En sammanhållen yta med snabbval och menyer. Visuell GUI-granskning. |
| Skicka, styrning, avbrott | B,1,2 | F | Rätt protokoll används för aktiv respektive ny tur. GUI och manager-test. |
| Kö, ändring och ordning | 1,2 | F | Revisioner skyddar samtidiga ändringar och paus vid osäkerhet. Recovery-test. |
| Köbilagor | 2 | F | Validerade bilder/filer skickas och tas bort ur sent köobjekt. composer-test. |
| Utkast mellan enheter | 1,2 | F | Serverrevisioner, återläsning vid fokus och konfliktval testas med två klienter. composer-sync-test. |
| Plan och komprimering | B,1 | I | Installerade lägen kontrolleras; compact kräver känd vilostatus. Protokolltest och mocktest. |
| Verklig köleverans | 1 | F | Tidigare autentiserat prov med två läsbara turer och återanslutning. Denna omgång använder syntetiskt protokoll för ändringen. |

## 7 Aktivitet

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Modell och verktyg | B,1,2 | F | Händelser skiljer aktuell tur från senast observerat verktyg. Manager-test och transportprov. |
| Terminal och filer | B,1,2 | I | Verktyg och filändringar kan öppnas separat. GUI-prob. |
| Väntan och godkännande | B,1 | F | Endast levande begäran kan besvaras. Negativa recovery-test. |
| Komprimering, kvot, fel | B,1,2 | D | Observerade protokollsignaler visas. Exakt kvotorsak saknas när protokollet inte levererar den. |
| Kontext och progress | B,1 | F | Endast rapporterade token och fönster visas. Okänd aktivitet märks som okänd. |

## 8 Gemensam inkorg

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Frågor och godkännanden | B,1 | F | Flervals-/egna svar och uttryckligt beslut för levande begäran. Isolerad GUI och inbox-test. |
| Resultat och kvitton | B,1,2 | F | Delad lässtatus lagras på servern och visas via båda klienterna. Inbox-test och gateway-prov. |
| Fel, kvot och granskning | B,1,2 | I | Kategorier och direktlänkar till mål. Kvotindikering beror på rapporterade signaler. |
| Väntande release | 2 | F | Förberedda releaser får stabila inkorgskvitton och privata notiser. Inbox-test. |
| Skydd mot automatiska svar | B,1,2 | F | Inga verkliga godkännanden besvaras av prober. Granskning av testskript och recovery-test. |

## 9 Konton och kvoter

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Konton, aktiv identitet och kvot | B,1 | F | Separata profiler, verifierad identitet och rapporterade återställningstider. Fyra verkliga konton lästes utan modellkörning. |
| Modeller och nivåer | B,1,2 | I | Hämtas per konto och sparas per projekt. Manager- och GUI-test. |
| Val och parallellitet | B,1 | F | Två syntetiska profiler kör parallellt. Tidigare autentiserat köprov verifierade en profil. |
| Återautentisering | B,1 | I | Device-code och identitetskontroll finns. Ny verklig inloggning kräver användarens medverkan. |
| Kvotavbrott | B,1,2 | D | Uttryckliga kvotfel pausar kön och erbjuder granskad kontext. Negativt manager-test. Verkligt kvotavbrott framkallas inte. |
| Samma tråd i annat konto | 2 | D | Ingen verifierad kontoöverföring. Fyra lokala profilers currentAccountOnly-listor gav 0 träffar mot äldre inventering. |
| Beständig överlämning | 1,2 | F | Kontextutkast kan granskas och sparas före ny tråd. Handoff-test; ingen automatisk sändning. |

## 10 Projektstyrning

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Samlad projektvy | B,2 | F | Uppgifter, blockerare, trådar, arbetskopior och kvitton visas. governance-test och GUI. |
| Prioritet och beroenden | B,2 | F | Revision och cykelskydd stoppar föråldrad eller cirkulär ändring. governance-test. |
| Kö och parallellitet | B,2 | F | Endast redo uppgifter kan reserveras, skyddade grenar stoppas. Negativa center-test. |
| Konflikter och reservationer | B,1,2 | F | Överlappande reservation nekas och väntande granskning bevaras. Reservationstest. |
| Koppling uppgift, konto och gren | B,1,2 | I | Projektvy visar länkar och Git-status när källorna har dem. Äldre okända kontoägare markeras okända. |
| Granskning och överlämning | B,2 | F | Godkännande och mottagare registreras uttryckligen. governance-test. |
| Integration | 2 | F | Git-ancestry kontrolleras utan att ändra gren. Git-fixture och negativt prov. |
| Test och releaseförberedelse | 2 | F | Manifest binds till commit och senaste manuella testkvitto. Kvitto är manuellt och inte oberoende bevis. |
| DEV och PROD | B,2 | D | Driftsättningskvitto skiljs från integration. Automatisk extern driftverifiering saknas. |

## 11 Kod- och filgranskning

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Ändrade filer och diff | B,1 | F | Bas och status visas; känsliga namn filtreras. client-files-test. |
| Commits och kontext | B,1 | F | Commitmetadata och basgren återges, fil kan öppnas från tråd. client-files-test och GUI. |
| Testresultat | B,2 | D | Manuella kvitton och observerad terminalutdata visas. Inga automatiska verifierade testbevis från externa verktyg. |
| Lokala artefakter | 2 | F | Begränsade spårade bilder och PDF valideras. Negativa filtest. |
| Åtkomstgränser | B,1,2 | F | Symlänkar, traversal, känsliga namn, okända format och stora filer nekas. Negativa filtest. |

## 12 Självuppdatering

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Aktiv, väntande och rollback | 1,2 | F | Kandidatens commit, gren, byggtid, syntaxkontroll och ändringssammanfattning visas när tillgängliga. Release-test. |
| Grafisk begäran | 1 | I | Bekräftelse och separat worker används. Isolerat livscykelprov. |
| Vänta på vila | 1,2 | F | Riktig daemon nekar lås vid aktivitet; väntande worker fortsätter när den blir ledig. Worker-lifecycle-test. |
| Aktiv, rollback, startfel | 2 | F | Verkliga lokala processer och shell byter version, startfel återställer. Systemctl är en isolerad shim. |
| Avbrott mitt i växling | 2 | I | Journal med ursprunglig release och separat recovery kontrollerar mål före rollback. Enhetstest av avvikande symlänkar. |
| Utkast och kö | 1,2 | F | Underhållslås pausar kö och serverutkast ligger kvar. Recovery- och composer-test. |
| Oberoende återställning | B,1 | I | CLI och manuell recovery finns. Värdens systemd har inte växlats. |

## 13 Mobil

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Privat gateway och parkoppling | B,1,2 | F | HTTPS, origin, värd och återkallelse provas i isolerad gateway. mobile-gateway-test och GUI. |
| Navigation och tråd | 1,2 | F | Smal navigation, historik, bakåt/framåt och kö provas i Chrome. GUI-prob. |
| Meddelande och bilagor | 1,2 | I | Mobil använder samma serverutkast och tillåtna bilagor. GUI och synktest. |
| Frågor och inkorg | B,1,2 | F | Syntetiska frågor och nekad begäran kan hanteras efter parkoppling. GUI-prob. |
| Modell, konto och granskning | B,1,2 | I | Val och filgranskning finns i gatewayens tillåtna åtgärder. Ingen fysisk ny kandidat provad. |
| PWA och återanslutning | B,1 | F | Service worker, offline och återanslutning provas i HTTPS-emulering. GUI-prob. |
| Skärm och tangentbord | 1,2 | D | Flera storlekar utan horisontell scroll. Fysisk telefon och virtuellt tangentbord återstår. |

## 14 Notifieringar

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Händelser och filter | 1,2 | F | Opt-in kategorier och generiska meddelanden med dedup. Notification-test. |
| Stängt datorfönster | 2 | F | Separat lokal process levererar till notify-send när klienten är stängd. Isolerat processprov med ersatt notify-send. |
| Privat mobil | 2 | I | Lokal TLS-server verifierar ntfy-leverans med Tailnet-kontroll. Riktig telefon och ntfy-installation saknar prov. |
| PWA och integritet | 1,2 | D | Ingen offentlig push eller innehållsöverföring. Android kräver egen server och bakgrundstillstånd. |
| Omedelbar iOS-push | 2 | X | ntfy kräver extern upstream för omedelbar iOS-leverans. Ingen sådan aktiveras utan godkännande. |

## 15 Inställningar och produktivitet

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Globala och projektvisa standardval | 1,2 | F | Modell, nivå och läge har separata serverrevisioner per scope. Composer-test och synktest. |
| Utseende, text och kompakt läge | B,1 | I | Lokala visningsval består i webbläsaren. GUI och layoutkod. |
| Kortkommandon och palett | 1 | F | Ctrl/Cmd+K söker och öppnar mål. GUI-prob. |
| Panelstorlek och döljning | 1 | F | Mus och tangentbord ändrar bredd och tillstånd. GUI-prob. |
| Notispreferenser | 1,2 | I | Enhetsvis opt-in och privat bakgrundskonfiguration. Notification-test. |

## 16 Prestanda och skalbarhet

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Gruppering | 1 | F | 300 projekt och 12 000 trådar ger komplett gruppering. Modellbenchmark. |
| Faktisk DOM och start | 1,2 | I | Chrome-prob mäter navigering och rendering. Se omgångsrapportens mätvärden och mobilens försämring. |
| Lång historik och strömning | 1,2 | I | Sidvis läsning och DOM-återanvändning mäts i webbläsare. |
| CPU och minne i vila | 2 | I | Isolerad Chrome mäter vila och 180 sekunders navigering med strömning. Dygnslång verklig användning kräver fortsatt mätning. |
| Mobil trafik | 1,2 | I | HTTP-anrop mäts i emulering. Faktisk Tailnet- och mobilradioförbrukning ej mätt. |
| Databas och inventering | B,1,2 | D | Indexerade uppslag, begränsade historiksidor och arbetstråd för äldre filer. Stora arkiv kan kräva ny filsökning. |
| Samtidiga klienter | 1,2 | F | Två klienter kan inte skriva över samma revision. Synk- och kötest. |

## 17 Tillförlitlighet och återhämtning

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Klientomstart och nätfel | 1,2 | F | GUI provar omladdning och offline/online i privat gateway. |
| Tjänste- och App Server-bortfall | B,1,2 | F | Processförlust pausar kö och ogiltigförklarar begäranden. Recovery-test och installerat protokoll. |
| Osäker leverans | 1,2 | F | Osäker tur återspelas aldrig automatiskt. Felinjektion och revisionstest. |
| Frågor och godkännanden | B,1 | F | Gamla begäranden nekas; nytt svar kräver aktuell begäran. Recovery-test. |
| Kvotavbrott | B,2 | D | Kontext kan sparas för granskad fortsättning. Verkligt kvotavbrott har inte framkallats. |
| Reservationer | B,2 | F | Reservationer bevaras och blockerar överlappande skrivning. Center-test. |
| Release och rollback | 1,2 | F | Isolerad daemon, worker och skalskript provas med systemctl-shim, startfel och väntan. |
| Avbrott mitt i växling | 2 | I | Återställning kräver journal och matchande ursprung. Negativa enhetstest; fysisk systemd-krasch ej provad. |

## 18 Agentgränser

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Projekt, uppgift och reservation | B,2 | F | Separat transaktionslager och styrning saknar beroende till Codex-protokollet. Governance-test. |
| Inkorg, kö, bilagor och notiser | 1,2 | D | Avgränsade moduler har egna kontrakt. Klienthanteraren innehåller fortsatt protokoll- och körningslogik. |
| Andra agenter | 2 | N | Ingen andra agent är integrerad. Codex är fortsatt primär. |

## 19 Övergång från Desktop

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Inventering och aktiva arbeten | B,1 | F | Registrerade profiler inventeras skrivskyddat med källa för aktivitet. Verklig inventering lästes. |
| Äldre historik | 2 | I | Registrerad SQLite och validerad rollout läses sidvis, även zstd. Lokala stickprov om 20 poster per profil och isolerade test. Ursprungligt konto är okänt. |
| Återuppta i rätt konto | 2 | D | Konto måste visa samma tråd i currentAccountOnly-listan och cwd måste matcha. Fyra verkliga profiler hade inga matchande äldre ID. |
| Överlämning | 1,2 | F | Synlig kontext kan granskas och sparas före ny tråd. Handoff-test och GUI. |
| Befintlig arbetskopia | B,1,2 | I | Projekt och registrerad arbetskopia kopplas via cwd. Skrivning kräver separat reservation. |
| Avvecklingsberoenden | B,2 | D | Desktop behövs för äldre arbeten som saknar verifierad kontoåtkomst. Ingen avveckling utförd. |

## 20 Praktisk verifiering

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Desktop, mobil och surfplatta | 1,2 | F | Isolerad Chrome med privat HTTPS-gateway och flera storlekar. GUI-prob. |
| Långa och samtidiga körningar | 1,2 | F | Syntetisk App Server provar parallella profiler och historik. Transportprov. |
| Autentiserad körning | 1 | F | Två avgränsade skrivskyddade turer och återanslutning i separat pilotprojekt. |
| Felinjektion | 1,2 | F | Kö, processförlust, release och samtidiga revisioner provas i temporära kataloger. |
| Skärmbilder | 1,2 | I | Central vy och mobil granskas visuellt. Se screenshots och omgångsrapport. |
| Verkliga godkännanden | B,1,2 | F | Prober använder syntetiska svar eller väntar på människa. Inga verkliga godkännanden automatiseras. |

## 21 Arbetsprocess

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Iteration och checkpoints | 1,2 | F | Git-logg visar separata implementationer, granskning och rättningar. |
| Återhämtning och överlämning | 1,2 | F | Rapport, matris och ren commit gör fortsatt arbete möjligt. |
| Bevarande | B,1,2 | F | Huvudkopians två befintliga ändringar, aktiv DEV/PROD och övriga worktrees lämnas kvar. Git- och releasekontroll. |

## 22 Leverans

| Krav | Ursprung | Bedömning | Acceptans och belägg |
|---|---|---|---|
| Regression och säkerhet | 1,2 | I | Slutresultat och negativa prov redovisas i omgångsrapporten. |
| Arkitektur och rapporter | B,1,2 | I | Arkitektur, funktionsmatris, ursprungliga 16 etapper och 22 etapper uppdateras med verifieringsnivåer. |
| Förberedd DEV och rollback | 1,2 | F | Kandidat från ren commit verifieras med digest. Aktiv release och rollback förblir oförändrade. |
| Gren, commit och worktree | 1,2 | F | Exakta värden och releasekvitto redovisas i omgångsrapporten. |
