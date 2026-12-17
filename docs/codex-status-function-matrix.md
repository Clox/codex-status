# Funktioner i terminalen och Codex Status DEV

Matrisen beskriver den levererade DEV-versionens täckning. Kommandona är de befintliga ingångarna. Bakgrundsarbetare och tekniska komponenter listas separat i den grafiska vyn under Inställningar → Terminalfunktioner.

| Funktion | Terminal | Grafisk DEV |
|---|---|---|
| Konton och kvoter | `codex-account-manager` | Visning och simulering |
| Kontobyte | `codex-account` | Simulering |
| Kontotillstånd | `codex-account-state` | Visning |
| Kontoväxlingens kärna | `codex-account-switch-core` | Avstängd |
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
| Konto och kvot | Grupperade konton, instansobservationer, fem timmar, vecka, återställningstider, sparade återställningar, rankning och rekommendationer | Lokal cache. Byte, reparation och aktivering har förhandsvisning av grundvillkor. Ingen verklig åtgärd körs. |
| AUTO och avbrott | Instansvis lokal simulering via befintlig beslutslogik, avbrottsdetaljer och förhandsvisning av fortsättning | Ingen timer, fortsättning eller ändring av verkliga AUTO-inställningar. |
| Instanser | Status för registrerade instanser och systemd-enheter | Start, stopp och profiländringar är spärrade i DEV. |
| Uppmärksamhet | Lokal kvittering, filtrerade notiser och systemfältsikon | Ingen ändring av Desktops lässtatus. |
| Uppgifter och Git | Projekt, arbetskopior, status, reservationer, granskning, kö och lokal CLI | Git-skrivning, borttagning och schemalagd körning är avstängda. |
| Säkerhet | Separat lager, skrivskyddat värdfilsystem, skyddade arbetskopior och atomiska reservationer | En reservation är samordningsmetadata och hindrar inte externa skribenter. |
| Integrationer | Lokal samordning och frivillig hook-registrering | Ingen Quire-anslutning eller global hook-installation. |

Systemd-status visas under Inställningar → Diagnostik. De befintliga tjänsterna och timer-enheterna läses med `systemctl --user show`. DEV ändrar dem inte.

## Egen Codex-klient

| Område | Status | Återstår |
|---|---|---|
| Konversationer | Implementerat start, historik, strömning, resume, fork, namn och arkiv | Praktisk pilot för nya ändringar |
| Frågor och godkännanden | Explicit svar, alternativ och egna svar, engångsidentifierare | Autentiserad fråga och kommandogodkännande provade. Fler godkännandetyper återstår |
| Kontextkomprimering | Uttrycklig begäran för vilande tråd | Installerat protokoll och syntetiskt GUI provade |
| Planering | Versionsförhandlat planläge och återgång till standard | Installerat protokoll och syntetiskt GUI provade. Autentiserad planering återstår |
| Inkorg | Väntan, resultat, fel och okänd status för klientens trådar | Granskningsuppgifter och arbetskopior länkas till kontrollcentret. Äldre externa trådar kräver vidare integration |
| Utkast och bilder | Lokala trådvisa utkast, delad text med revisionskontroll, förhandsvisning, inklistring och släpp | Utkast överlever inte nödvändigtvis en ny webbläsarsession |
| Konton | Separata profiler och tidigare autentiserade tester | Experimentella sessioner används inte; överföring ej verifierad |
| Kö och redigering | Beständig textkö med revisioner, paus och ordning | Redigering av skickade meddelanden och köade bilagor saknas |
| Självutveckling | Separata worktrees och reservationer, DEV-release och rollback | Aktivering kräver att inga DEV-körningar påverkas |

## Mobil klient

| Funktion | Status |
|---|---|
| Responsiv navigering och konversation | Implementerad, Chrome med mobilmått testad |
| Frågor, godkännanden, styrning och avbrott | Syntetiska GUI-prov |
| Privat åtkomst | Loopback-gateway med parkoppling, HTTPS-origin och sessionsskydd |
| Bilder och textfiler | Begränsade format och storlekar, lokala utkast |
| Tailscale | Privat Serve på 8447 verifierad över HTTPS, användaren har även provat fysisk mobil |

## Återhämtning och release

| Område | Tillgängligt | Begränsning |
|---|---|---|
| Återhämtning | Journal, okänd status, pausad kö, inget återspelat godkännande | Förlorade protokollbegäranden måste granskas manuellt |
| Inkorg | Delad kvittering, läststatus, filter och sidvisning | Äldre externa trådar finns i kontrollcentret |
| Självutveckling | Förbered committat HEAD från reserverad arbetskopia | Aktivering kräver separat kommando och ledig klient |
| Filer och granskning | Spårad textfil, diff mot basgren, arbetskopiestatus | Storleksgränser och spärrade känsliga filformat |
| Konton | Återautentisering med uttrycklig utloggning, modell- och kvotvisning | Ny interaktiv inloggning behöver verkligt prov |

## Arbetsyta i nästa DEV-kandidat 2026-12-17

| Område | Tillgängligt | Begränsning |
|---|---|---|
| Navigation | Projekt, äldre inventering, fästen, status, sökning, sortering och snabbväxling | Äldre trådar öppnas som metadata och kräver granskad ny överlämning |
| Konversation | Sidvis historik, Markdown, sökning, länkar, utkast och bilagor | Skickade meddelanden redigeras inte |
| Konton | Kvot, modellval och ny tråd med sammanfattning | Exakt kontoflytt saknar verifierat stöd |
| Granskning | Filvisa diffar, status, basgren och commits | Endast tillåtna spårade textfiler |
| Release | Förberedelse, explicit aktivering, vänteläge och rollback från datorn | Underhållslås krävs, mobil kan inte aktivera |
| Notiser | Frivilliga enhetsvisa notiser med filter | Web Push i stängd klient saknas |
| Mobil | Privat gateway, parkoppling och PWA | Ny version provad i emulering |

## Andra implementationsomgången

[Den detaljerade kravmatrisen](codex-primary-client-requirements.md)
skiljer ursprungligt stöd, första iterationen och nya ändringar. Där anges
acceptanskriterier, verifieringsnivå och kvarstående begränsningar per krav.
