# Implementationsplan för primär utvecklingsklient

Utgångspunkt är `codex/conversation-workspace` vid `90d5abb`. Arbetet sker i
`codex/primary-development-client` i en separat arbetskopia. Huvudkopians
befintliga ändringar och aktiv DEV/PROD lämnas orörda. Inga verkliga
godkännanden eller frågor får besvaras av testautomation.

## Etapper och acceptans

| Etapp | Acceptans | Status |
|---|---|---|
| 1 Förberedelser | Läs tidigare rapporter, inventera gren och dokumentera checkpoints | Klar |
| 2 Design | Sammanhängande mörkt tema, fokus och responsiva kontroller | Pågår |
| 3 Navigation | Projekt, sökning, status, kontextåtgärder och sparade val | Pågår |
| 4 Ny konversation | Direkt skrivning, synliga val och verifierad arbetskopia före start | Pågår |
| 5 Konversation | Sökning, kopiering, historik och stabil strömning | Pågår |
| 6 Meddelandefält | Tydlig kö/styrning, utkast och bevarad leveranssäkerhet | Pågår |
| 7 Aktivitet | Visa endast verifierad eller senast observerad status | Pågår |
| 8 Inkorg | Delade kvitton och uttryckliga svar på levande begäranden | Befintligt stöd, regression återstår |
| 9 Konton | Kontobunden historik, kvot och dokumenterad överlämning | Pågår |
| 10 Samordning | Reservationer och arbetskopior skyddas, integration skiljs från slutförd körning | Befintligt stöd, regression återstår |
| 11 Granskning | Begränsad filåtkomst och diffar med basgren | Befintligt stöd, regression återstår |
| 12 Release | Grafisk begäran med underhållslås, rollback och oberoende återställning | Pågår |
| 13 Mobil | Prova flera storlekar, privat gateway och historik | Verifiering återstår |
| 14 Notifieringar | Filtrerade, deduplicerade signaler och dokumenterade PWA-gränser | Pågår |
| 15 Inställningar | Sparade standardval och tangentbordsstöd | Pågår |
| 16 Prestanda | Mät stora listor och historik före och efter ändring | Verifiering återstår |
| 17 Återhämtning | Testa processförlust, osäker leverans och samtidiga klienter | Verifiering återstår |
| 18 Agentgränser | Separera generiska tillstånd från Codex-protokoll där motiverat | Pågår |
| 19 Övergång | Dokumentera kvarvarande Desktop-beroenden och säker överlämning | Pågår |
| 20 Praktiska prov | Isolerade GUI-prov och skärmbilder på dator och mobil | Verifiering återstår |
| 21 Arbetsprocess | Commits och aktuell överlämning vid avbrott | Pågår |
| 22 Leverans | Regression, säkerhetsgranskning, rapporter och förberedd DEV utan aktivering | Återstår |

## Fortsättning

Läs denna plan och `codex-primary-client-round-progress.md`, kontrollera
`git status` och `git log`. Ändra aldrig aktiva tjänster för att verifiera en
kandidat. Kör GUI-prober mot isolerad syntetisk tjänst. Vid osäker leverans
krävs manuell kontroll av historiken före en ny sändning.
