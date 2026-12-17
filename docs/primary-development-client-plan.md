# Implementationsplan för primär utvecklingsklient

Utgångspunkt är `codex/conversation-workspace` vid `90d5abb`. Arbetet sker i
`codex/primary-development-client` i en separat arbetskopia. Huvudkopians
befintliga ändringar och aktiv DEV/PROD lämnas orörda. Inga verkliga
godkännanden eller frågor får besvaras av testautomation.

## Etapper och acceptans

| Etapp | Acceptans | Status |
|---|---|---|
| 1 Förberedelser | Läs tidigare rapporter, inventera gren och dokumentera checkpoints | Klar |
| 2 Design | Sammanhängande mörkt tema, fokus och responsiva kontroller | Genomförd med verifieringsgränser |
| 3 Navigation | Projekt, sökning, status, kontextåtgärder och sparade val | Genomförd med verifieringsgränser |
| 4 Ny konversation | Direkt skrivning, synliga val och verifierad arbetskopia före start | Genomförd med verifieringsgränser |
| 5 Konversation | Sökning, kopiering, historik och stabil strömning | Genomförd med verifieringsgränser |
| 6 Meddelandefält | Tydlig kö/styrning, utkast och bevarad leveranssäkerhet | Genomförd med verifieringsgränser |
| 7 Aktivitet | Visa endast verifierad eller senast observerad status | Genomförd med verifieringsgränser |
| 8 Inkorg | Delade kvitton och uttryckliga svar på levande begäranden | Genomförd med verifieringsgränser |
| 9 Konton | Kontobunden historik, kvot och dokumenterad överlämning | Genomförd med verifieringsgränser |
| 10 Samordning | Reservationer och arbetskopior skyddas, integration skiljs från slutförd körning | Genomförd med verifieringsgränser |
| 11 Granskning | Begränsad filåtkomst och diffar med basgren | Genomförd med verifieringsgränser |
| 12 Release | Grafisk begäran med underhållslås, rollback och oberoende återställning | Genomförd med verifieringsgränser |
| 13 Mobil | Prova flera storlekar, privat gateway och historik | Genomförd med verifieringsgränser |
| 14 Notifieringar | Filtrerade, deduplicerade signaler och dokumenterade PWA-gränser | Genomförd med verifieringsgränser |
| 15 Inställningar | Sparade standardval och tangentbordsstöd | Genomförd med verifieringsgränser |
| 16 Prestanda | Mät stora listor och historik före och efter ändring | Genomförd med verifieringsgränser |
| 17 Återhämtning | Testa processförlust, osäker leverans och samtidiga klienter | Genomförd med verifieringsgränser |
| 18 Agentgränser | Separera generiska tillstånd från Codex-protokoll där motiverat | Genomförd med verifieringsgränser |
| 19 Övergång | Dokumentera kvarvarande Desktop-beroenden och säker överlämning | Genomförd med verifieringsgränser |
| 20 Praktiska prov | Isolerade GUI-prov och skärmbilder på dator och mobil | Genomförd med verifieringsgränser |
| 21 Arbetsprocess | Commits och aktuell överlämning vid avbrott | Genomförd med verifieringsgränser |
| 22 Leverans | Regression, säkerhetsgranskning, rapporter och förberedd DEV utan aktivering | Genomförd med verifieringsgränser |


Resultat och kvarstående begränsningar redovisas per etapp i
[slutrapporten](codex-primary-client-round-progress.md).

## Fortsättning

Läs denna plan och `codex-primary-client-round-progress.md`, kontrollera
`git status` och `git log`. Ändra aldrig aktiva tjänster för att verifiera en
kandidat. Kör GUI-prober mot isolerad syntetisk tjänst. Vid osäker leverans
krävs manuell kontroll av historiken före en ny sändning.
