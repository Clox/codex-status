# Kontrollerad samordningspilot

Inga instruktioner eller hooks installeras automatiskt. Börja med ett uttryckligen valt testprojekt och en separat testprofil. Använd en tillfällig Git-uppsättning för samtidighetstestet i `test/codex-center-coordination.test.js`.

## Lokal samordning

DEV-startarens `cli` använder samma separata datalager som gränssnittet. Projekt och arbetskopior upptäcks av inventeringen. Agenten måste ange avsikt och uppgiftsidentitet för skrivande arbete. Kommandot verifierar att tråden observerats i angiven instans och att arbetskatalogens projekt stämmer. Ingen ny arbetskopia skapas automatiskt.

```bash
codex-status-dev cli coordinate --intent read --project PROJECT --thread-id THREAD --instance INSTANCE
codex-status-dev cli coordinate --intent write --project PROJECT --task TASK --title "Titel" --worktree WORKTREE --thread-id THREAD --instance INSTANCE
codex-status-dev cli check-in RESERVATION
codex-status-dev cli review RESERVATION --reason "Ägarskap behöver granskas"
codex-status-dev cli release RESERVATION --confirm RESERVATION
codex-status-dev cli diagnostics
```

Upprepad koordinering med samma ägare återanvänder reservationen. Två olika ägare kan inte reservera samma arbetskopia i det gemensamma registret. Ingen tidsgräns frigör en reservation. En separat skribent kan fortfarande ändra filer. Git-worktrees hanteras av Desktop eller av projektägaren.

## Hooks

`hook-record` tar emot Codex hook-JSON på stdin. Endast instans, tråd-ID, händelsenamn, tid och en begränsad verktygskategori sparas. Prompter, verktygsargument, resultat och transkriptsökvägar sparas inte. Signaler äldre än två minuter används inte i gränssnittet.

En framtida pilot kan konfigurera ett lokalt `hooks.json` i en isolerad testprofil med ett kommando som `/home/oscar/.local/share/codex-status-dev/bin/codex-status-dev cli hook-record --instance TEST_INSTANCE`. Anpassa instans-ID till den faktiskt registrerade testprofilen. Granska hook-definitionen enligt Codex ordinarie förtroendeflöde. Installera inget globalt. Hooks ger observerade signaler och ersätter inte rollout-observation eller processkontroll.

## Övergång

Verifiera först en autentiserad testtråd i vardera av två isolerade Desktop-profiler. Kontrollera processens startidentitet, fönstrets ägare och visad tråd via AT-SPI efter explicit navigering. Avbryt vid tvetydighet. Testa därefter en frivillig projektpilot med korta instruktioner från `examples/codex-center-AGENTS.md`. Granska varje konflikt manuellt. Verkliga kontobyten och fortsättningar kräver separat verifiering av befintliga säkerhetskontroller och ett uttryckligt beslut om aktivering.

## Pilot i Codex Status

Projektets `AGENTS.md` anger hur en ny eller återupptagen tråd återanvänder sin uppgift och arbetskopia. Den här utvecklingsomgången använder uppgiften `status-operational-20261216` och reservationen `res-9a5ccc79-8a66-4046-a336-04179a86b69e`. Den kanoniska utvecklingsgrenen och `main` är skyddade i det lokala registret.

CLI-startaren sätter nu DEV:s XDG- och Codex-sökvägar även när den anropas från en isolerad session. Efter skrivning gör agenten check-in, frigör med exakt reservations-ID och lämnar uppgiften för granskning. Vid osäker ägare används `review`. Inaktivitet frigör aldrig reservationer.

## Desktop-pilot

Från arbetskopian kan `dev/desktop-pilot prepare`, `dev/desktop-pilot hooks` och `dev/desktop-pilot start` förbereda och starta två separata profiler under DEV:s datakatalog. Pilothooks har skapats lokalt i de två testprofilerna. Befintliga avvikande hook-filer skrivs inte över. Granska och godkänn hookarna i Codex ordinarie förtroendeflöde om det efterfrågas. Logga in manuellt med behöriga testkonton och skapa en ofarlig testtråd i vardera. Avbryt om inloggningen riktas till ordinarie profil.

`dev/desktop-pilot status` visar tjänsterna och `dev/desktop-pilot stop` stoppar endast pilotfönstren. Profildata bevaras. Hjälparen `dev/desktop-pilot-check.js` stöder `inspect`, `focus`, `open` och `verify` för profil `a` eller `b`. Kör den genom användarens systemd-session så att processidentiteten kan läsas. Exempel för inspektion

```bash
systemd-run --user --quiet --wait --pipe --collect --working-directory="$PWD" "$(command -v node)" dev/desktop-pilot-check.js inspect a
```

För `open` och `verify` anges även testtrådens ID. Navigering kräver entydig processrot och verifieras med befintlig AT-SPI-hjälpare. Verktyget avbryter vid tvetydighet. Autentiserad navigering och hookar i Desktop återstår att verifiera. Ett syntetiskt anrop genom den installerade hook-vägen fungerade. Hjälparen läser vid verifiering skrivbordets texturklipp och avbryter om andra format upptäcks. Kör när urklippet får användas för testet.

Ingen profil utanför pilotkatalogerna kan väljas av hjälparen. Ingen global hook installeras. Verklig kontoväxling kräver ett separat godkännande före test.

### Resultat från autentiserad pilot

Båda testprofilerna hade en avslutad Codex-körning. Navigering från tom vy tillbaka till den egna tråden verifierades, och korsvis öppning avvisades. Öppningskommandot startade även en stoppad pilotprofil och verifierade tråden efteråt. Den nya verifieraren stöder den aktuella vyn genom ett känt testmeddelande och kräver exakt en tråd i pilotprofilen. Den får inte användas som generell trådverifierare.

Inga hook-signaler observerades under de autentiserade körningarna. En isolerad App Server som läste kopior av hook-konfigurationerna listade dem som ej betrodda. Det återstår att granska förtroendet i Desktop och godkänna nya testkörningar innan hookarna kan verifieras där.

Den avgränsade verifieraren kräver testmeddelandet `Svara endast med OK. Detta ar ett isolerat integrationstest.` och exakt en lokal Codex-tråd i pilotprofilen. Ett annat meddelande eller flera trådar kräver en annan verifierare.
