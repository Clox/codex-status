# Funktioner i terminalen och Codex Status DEV

Matrisen beskriver den levererade DEV-versionens täckning. Kommandona är de befintliga ingångarna. Bakgrundsarbetare och tekniska komponenter listas separat i den grafiska vyn under Inställningar → Terminalfunktioner.

| Funktion | Terminal | Grafisk DEV |
|---|---|---|
| Konton och kvoter | `codex-account-manager` | Visning och simulering |
| Kontobyte | `codex-account` | Frivilligt manuellt byte via separat förmedlare och bekräftelse. Verkligt byte är ännu overifierat. |
| Kontotillstånd | `codex-account-state` | Visning |
| Kontoväxlingens kärna | `codex-account-switch-core` | Anropas via befintlig växlingslogik när den manuella förmedlaren används |
| Kvotcache | `codex-usage-refresh` | Visning |
| Kvotövervakning | `codex-usage-watch` | Visning |
| Kvotannotering | `codex-usage-annotate` | Visning |
| Kvotstart | `codex-usage-launch` | Avstängd |
| Sparade återställningar | `codex-reset-credits-refresh` | Visning från cache |
| Femtimmarsaktivering | `codex-five-hour-activate` | Förhandsvisning |
| Femtimmarsarbetare | `codex-five-hour-activation-worker` | Avstängd |
| Veckoaktivering | `codex-weekly-activate` | Förhandsvisning |
| Autentiseringsreparation | `codex-auth-repair` | Förhandsvisning |
| Instanshantering | `codex-instance` | Visning |
| Instansobservation | `codex-instance-observe` | Visning |
| Körningsobservation | `codex-turn-observer` | Visning |
| AUTO | `codex-auto-continue` | Simulering |
| Återupptagning | `codex-manual-resume` | Förhandsvisning |
| Fortsättningsutkast | `codex-continuation-drafts` | Avstängd |
| Kvotavbrott | `codex-quota-transition` | Visning |
| Uppmärksamhet | `codex-status-attention` | Visning och lokal kvittering |
| Inställningar | `codex-status-preferences` | Lokal simulering |
| Statuskopiering | `codex-status-copy` | Visning |
| Terminalvy | `codex-status-viewport` | Grafisk vy |
| VS Code-normalisering | `codex-vscode-normalize` | Avstängd |
| Desktop-verifiering | `codex-desktop-atspi` | Avstängd |
| Kontrollcenter | `codex-center` | Lokal samordning |
| Desktop-start | `codex-center-open` | Avstängd i DEV |
| DEV-inventering | `codex-center-dev-inventory.js` | Bakgrundsinventering |
| DEV-processavläsning | `codex-center-dev-processes.js` | Bakgrundsinventering |
| DEV-tjänst | `codex-center-dev-server.js` | Grafisk vy |
| DEV-sandbox | `codex-center-dev-seccomp.py` | Teknisk komponent |
| DEV-start | `codex-center-dev-run` | Grafisk start |
| DEV-systemfält | `codex-center-dev-tray.py` | Grafisk vy |

## Närmare om täckningen

| Område | Tillgängligt i DEV | Begränsning |
|---|---|---|
| Konto och kvot | Grupperade konton, instansobservationer, fem timmar, vecka, återställningstider, sparade återställningar, rankning och rekommendationer | Lokal cache. Kontobyte kan begäras manuellt efter separat aktivering och bekräftelse. Reparation och aktivering har förhandsvisning av grundvillkor. Verkligt byte är ännu inte testat. |
| AUTO och avbrott | Instansvis lokal simulering via befintlig beslutslogik, avbrottsdetaljer och förhandsvisning av fortsättning | Ingen timer, fortsättning eller ändring av verkliga AUTO-inställningar. |
| Instanser | Status för registrerade instanser och systemd-enheter | Start, stopp och profiländringar är spärrade i GUI:t. Två isolerade pilotprocesser har startats separat. |
| Uppmärksamhet | Lokal kvittering, filtrerade notiser och systemfältsikon | Ingen ändring av Desktops lässtatus. |
| Uppgifter och Git | Projekt, arbetskopior, status, reservationer, granskning, kö och lokal CLI | Git-skrivning, borttagning och schemalagd körning är avstängda. |
| Säkerhet | Separat lager, skrivskyddat värdfilsystem, skyddade arbetskopior och atomiska reservationer | En reservation är samordningsmetadata och hindrar inte externa skribenter. |
| Integrationer | Lokal samordning och frivillig hook-registrering | Ingen Quire-anslutning eller global hook-installation. |

Systemd-status visas under Inställningar → Diagnostik. De befintliga tjänsterna och timer-enheterna läses med `systemctl --user show`. DEV ändrar dem inte.

## Operativ användning

Översikten prioriterar observerat arbete, uppmärksamhet, nya resultat, granskning och konflikter. Lokal kvittering påverkar inte Desktop. Saknade signaler ger okänd status. Säker direktöppning av trådar väntar på autentiserad verifiering.

Kontovisningen, kvotvisningen, rekommendationerna, statuskopieringen och lokal kvittering kan användas dagligen i GUI:t. AUTO, avbrottsfortsättning, autentiseringsreparation och kvotaktivering kräver fortfarande terminalen för verkliga åtgärder. Instanshantering och inställningar har begränsad grafisk täckning. Den manuella kontoförmedlaren är frivillig och syntetiskt testad. Terminalen är fortsatt reservlösning.

### Autentiserad pilot

Fokusering och specifik navigering har verifierats i två isolerade, inloggade pilotprofiler. Verifieringen använder ett känt testmeddelande och en enda tråd per profil. Generell GUI-routning är fortsatt avstängd. Lifecycle-hooks gav inga observerade signaler i dessa körningar.
