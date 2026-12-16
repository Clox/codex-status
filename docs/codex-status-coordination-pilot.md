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
