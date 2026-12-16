# Codex Status DEV

DEV är en separat lokal installation med skrivskyddad åtkomst till befintliga Codex-profiler och Git-repon.

## Start och stopp

Öppna **Codex Status DEV** i Linux Mints programmeny. Ett separat appfönster öppnas när en Chromium-baserad webbläsare finns installerad. Annars används standardwebbläsaren.

Använd **Codex Status DEV – Stoppa** i programmenyn för att stoppa DEV-tjänsten och dess appfönster. Ordinarie Codex och observatörer påverkas inte.

Alternativt finns kommandona `~/.local/share/codex-status-dev/bin/codex-status-dev open`, `stop` och `status`.

## Lagring och åtkomst

- DEV finns i `~/.local/share/codex-status-dev`. Projektanteckningar, uppgifter och annan egen metadata lagras under `state`.
- Tjänsten lyssnar endast på `127.0.0.1:8767`.
- Bubblewrap monterar värdfilsystemet skrivskyddat för tjänsten. Endast DEV:s tillståndskatalog är skrivbar på värdfilsystemet. En tillfällig `/tmp` används för processen.
- En separat process läser processmetadata med systemanropsfilter som blockerar filändringar. Kontobyte och öppning av Desktop-instanser är avstängda i DEV.
- Git-status läses utan frivilliga lås. Projekt och länkade worktrees upptäcks vid start och vid manuell omsökning i gränssnittet.

## Datakällor och begränsningar

Konton och kvoter kommer från befintlig lokal cache. Kvoternas verifieringstid visas i gränssnittet. DEV gör inga nya kvotförfrågningar.

Trådmetadata läses från varje registrerat Codex-hem, högst 1 000 trådar per instans. Körningsstatus bygger på befintliga rollout-observatörer och deras hjärtslag. Trådar utan tillförlitliga signaler visas med okänd status. Lässtatus och detaljerade väntelägen saknar verifierad datakälla. DEV startar inga egna rollout-observatörer.

Git-status hämtas per valt projekt och cachas kortvarigt. Stora arbetskataloger kan ta längre tid att läsa.

## Uppdatering av DEV

Från DEV-arbetskopian körs `dev/install-codex-status-dev`. Stoppa DEV före uppdatering och starta sedan programmet igen. Installationen kopierar en ny version till DEV-katalogen och bevarar tillståndet. Den ordinarie installationen uppdateras inte.

Linux med användarens systemd-session, Bubblewrap, Python 3, libseccomp, Node.js, Git och curl krävs. Sökvägar till befintliga Codex-data kan anges vid installation via `CODEX_STATUS_DEV_CONFIG_HOME`, `CODEX_STATUS_DEV_CACHE_HOME`, `CODEX_STATUS_DEV_DATA_HOME` och `CODEX_STATUS_DEV_CODEX_HOME`.

## Operativ DEV-version

Den nya vyn inventerar Git i en separat bakgrundsprocess och använder
`state/inventory.json` och `state/operations.json` för DEV-cache och preferenser.
Kvitteringar och fästa objekt är lokala. Lässtatus förblir okänd.

Programstartaren startar även en GTK/X11-ikon när skrivbordet stöder detta.
Notiser är av som standard. Ett stängt appfönster lämnar tjänsten igång.
Stoppa hela DEV med programstartarens stoppalternativ.

Den isolerade CLI-vägen är
`~/.local/share/codex-status-dev/bin/codex-status-dev cli project list`.
`cli task add --project PROJECT_ID --title "Titel"` skapar en lokal DEV-uppgift.
`rollback` växlar till föregående DEV-release och bevarar tillståndet.
Se [utvecklingsrapporten](development-center-status.md) för begränsningar.
