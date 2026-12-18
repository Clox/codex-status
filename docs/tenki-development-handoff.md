# Nästa implementationsuppdrag i Tenki

## Utgångsläge

Tenki är produktnamnet. Sökvägar, tjänster och protokoll använder fortsatt
`codex-status` och `codex-*`. Ordinarie installation och ChatGPT Desktop är kvar.
Se [arkitekturen](codex-client-architecture.md),
[kravmatrisen](codex-primary-client-requirements.md) och
[andra omgångens verifiering](codex-primary-client-iteration-2.md).
Namnbytet och den aktuella aktiveringen redovisas i [startguiden](tenki-start.md)
och i Git-loggen. Matrisen beskriver verifieringsnivåer, inte en garanti för
verkliga konton eller telefoner.

## Arkitektur och gränser

- Webbklienten i `web/codex-center/` använder lokalt HTTP-API på 8767.
  `lib/codex-center-service.js` kontrollerar värd, ursprung och token.
- `bin/codex-client-daemon.js` och `lib/codex-client-manager.js` äger konto- och
  trådtillstånd, kö, godkännanden och Codex App Server. Profiler hålls separata.
  Utkast och preferenser har serverrevisioner. Osäker sändning återspelas aldrig.
- `lib/codex-center-*`, inklusive `lib/codex-center-governance.js`, hanterar projekt,
  reservationer och revisionskontrollerad styrning. Arbetskopior skapas separat.
  Integrations- och testkvitton granskas innan release.
- `lib/codex-mobile-gateway.js` och `lib/codex-mobile-pairing.js` skyddar
  Tailnet-ingången på 8447. Notifieraren är frivillig och skickar endast fasta
  kategorier till en privat tjänst. Se [notisguiden](codex-background-notifications.md).
- Releasearkivet har digest, `current` och `previous`. Arbetaren och
  underhållslåset förhindrar byte under pågående eller okänt arbete.
  Se [releaseflödet](codex-release-workflow.md).

## Prioriteringar

1. Verifiera riktiga nya utvecklingsuppgifter från Tenki med tydlig arbetskopia,
   godkännanden, återanslutning och resultatgranskning. Bevara användarens beslut.
2. Förbättra konto- och kvotflöden, granskad överlämning och stöd för befintlig
   historik. Äldre trådar saknar verifierad kontoägare i vissa profiler.
3. Förbättra projektvyn, beroenden, reservationer och strukturerade
   överlämningar för parallella agenter. Kontrollera samtidiga revisioner.
4. Förfina mobilens ergonomi och nätverkstrafik med fysisk Android och Tailscale.
   Privat notifiering kräver egen ntfy-installation och användarkonfiguration.
5. Förbättra visning av verktyg, diffar och granskningsflöden. Mät lång historik
   och minne över längre tid. Mät före och efter med webbläsarproben.

## Starta nästa uppdrag

Öppna projektet `codex-status` i Tenki, skapa en ny uppgift och välj en
ny arbetskopia från den kanoniska utvecklingsgrenen. Kontrollera att basen
innehåller den senaste Tenki-committen. Välj konto och skrivåtkomst uttryckligen.
Använd en separat reservation per parallellt skrivande agent. Starta sedan en
ny konversation med följande underlag.

> Fortsätt Tenki-utvecklingen från den valda arbetskopian. Läs
> `docs/tenki-development-handoff.md`, arkitekturen och kravmatrisen. Välj en
> avgränsad prioritering, planera acceptansprov, implementera och granska i
> flera iterationer. Kör relevanta negativa tester och regressioner. Bevara
> andra arbetskopior, konton och aktivt arbete. Committa ändringarna och
> förbered en DEV-kandidat från ren arbetskopia. Aktivera endast efter uttryckligt
> godkännande och när underhållslåset bekräftar vila. Redovisa commit, tester,
> kvarstående hinder och rollback. Ändra aldrig PROD eller äldre kontodata.

## Säker självuppdatering

1. Arbeta i en ny reserverad arbetskopia. Granska diff och kör tester.
2. Committa. I en skrivbar Tenki-tråd, välj **Förbered DEV** i trådens åtgärdsmeny. Kandidaten binds till exakt commit och integritetskontrolleras.
3. Granska ändringar och testresultat på datorn. Välj aktivering när klienten
   är ledig. Underhållslåset nekar pågående frågor, körningar och okända lägen.
   Bekräfta först när arbetet är redo. Återanslut efter växlingen.
4. Vid startfel försöker arbetaren återställa föregående version. Vid avbrott,
   kontrollera releasevyn och journalen innan återställning. Behåll `previous`.
   Ingen automatisk integration, driftsättning till PROD eller kontomigrering.

Praktiska start- och mobilinstruktioner finns i [startguiden](tenki-start.md).
