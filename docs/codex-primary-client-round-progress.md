# Codex Status som primär utvecklingsklient

## Omgång 2026-12-17

Utgångspunkt `codex/conversation-workspace` vid `90d5abb`. Arbetet ligger på
`codex/primary-development-client` i den separata arbetskopian
`~/.local/share/codex-status/instances/rosetta/codex-home/worktrees/primary-development-client/codex-status`.
Huvudkopians befintliga ändringar, aktiv DEV/PROD och övriga arbetskopior har
lämnats orörda. Se Git-loggen för checkpointar och releasekvittot för exakt
byggcommit.

| Etapp | Resultat | Kvar |
|---|---|---|
| 1 Förberedelser | Klar. Tidigare rapporter och arbetskopior inventerade, separat gren och plan. | Se [planen](primary-development-client-plan.md). |
| 2 Design | Förbättrad hierarki, mörkt tema, turkos accent, fokustillstånd och responsiva kontroller. | Fortsatt användarprov av tillgänglighet. |
| 3 Navigation | Projekt, sökning, sortering, status, fästen, döljning, arkivering och tangentbordsmenyer. Äldre inventering visas skrivskyddat. | Äldre trådar saknar verifierad direktöppning i rätt profil. |
| 4 Ny konversation | Direkt skrivfält, bilagor, projekt och konto, modell, nivå, läge, arbetskopia, bas och behörighet. Lokala globala och projektvisa standardval. | Standardval delas inte mellan enheter. |
| 5 Konversation | Markdown, kod, filvägar, kopiering, meddelandelänkar, sökning och sidvis historik. Oförändrade meddelanden återanvänds i DOM. | Redigering av skickade meddelanden saknar verifierad semantik och erbjuds inte. |
| 6 Meddelandefält | Växande fält, kö, styrning, avbrott, planläge, komprimering och utkast. | Kön stöder text. Bilagor köas inte. |
| 7 Aktivitet | Protokollhändelser och senast observerad aktivitet visas. Okänt tillstånd kräver kontroll. | Verktyg och underagenter kan sakna detaljerad fas. |
| 8 Inkorg | Serverlagrad lässtatus, frågor, uttryckliga godkännanden, resultat och granskning. | Äldre externa trådars lässtatus är fortfarande okänd. |
| 9 Konton | Separata profiler, kvot och modeller. Ny tråd kan startas med en granskad, beständig sammanfattning. | Exakt överföring av tråd mellan konton saknar verifierat stöd. |
| 10 Samordning | Uppgifter, arbetskopior, reservationer, skyddsregler och granskningsstatus bevaras. | Externa skribenter kan inte spärras av reservationen. Integration och driftsättning kräver egna beslut. |
| 11 Granskning | Basgren, ändrade filer, diffar, commits och lokal filförhandsvisning. Känsliga sökvägar filtreras även ur status. | Testresultat visas i körningens verktygsutdata när protokollet ger dem. Binärformat stöds inte. |
| 12 Release | Grafisk begäran om aktivering och rollback på datorn. Separat arbetare, vilolås, vänteläge och oberoende CLI. | Verkligt versionsbyte utfördes inte under detta uppdrag. |
| 13 Mobil | Privat gateway, parkoppling, PWA, historik, navigering och återanslutning. | Fysisk telefon testades i tidigare omgång. Ny version verifierad i webbläsaremulering. |
| 14 Notiser | Frivilliga enhetsvisa webbläsarnotiser med filter och deduplicering. | Ingen Web Push när klienten är stängd. Se [plattformsvillkoren](codex-browser-notifications.md). |
| 15 Inställningar | Snabbväxling med Ctrl/Cmd+K, textstorlek, kompakt läge och lokala navigeringsval. | Inställningarna gäller per webbläsarprofil. |
| 16 Prestanda | Indexerade statusuppslag, sidvis historik, återanvänd DOM och adaptiv polling. | Lång historiks fullständiga sökning hämtar historiken på uttrycklig begäran. |
| 17 Återhämtning | Journal, paus vid osäkerhet, återanslutning, samtidiga revisioner och felinjektion. | Förlorade godkännanden återspelas aldrig. |
| 18 Agentgränser | Handoff, inkorg, filgranskning och release har avgränsade moduler. | Codex-protokollet är fortsatt primärt. Ingen generell agentplattform. |
| 19 Övergång | Äldre inventering i navigeringen och manuellt granskad överlämning till ny tråd. | Desktop-historik överförs inte automatiskt. Äldre system bevaras. |
| 20 Praktiska prov | Isolerade GUI-prov, skärmbilder, installerat App Server-protokoll och avgränsat autentiserat köprov. | Se verifieringsnivåerna nedan. |
| 21 Arbetsprocess | Separat worktree, Git-checkpointar och dokumenterad återhämtning. | Fortsätt från senaste rena commit. |
| 22 Leverans | Regression, granskning och separat förberedd DEV-kandidat. | Aktivering kräver vilande klient och uttrycklig begäran. |

## Verifiering

### Slutkontroll

- Full Node-regression på Linux gav 539 godkända, 0 underkända och ett
  överhoppat Windows-specifikt test av 540 totalt.
- GUI-prober passerade på dator, mobil med privat gateway och surfplatta
  (768 × 1024). Surfplatteprovet anpassades till den smala navigationen efter
  att dess ursprungliga antagande om en synlig sidopanel upptäckts.
- Skärmbilderna uppdaterades från slutversionens syntetiska GUI-prov och
  granskades visuellt. Den nya DEV-kandidaten aktiverades inte.

### Verkliga data och autentisering

- Läste den aktiva DEV-inventeringen utan att ändra befintliga trådar. Vid
  provet fanns 23 projekt, 667 äldre inventerade poster och 10 klienttrådar.
  Efter deduplicering grupperades 677 poster. API-avläsningen tog 123 ms och
  grupperingens median var 0,81 ms över 20 körningar. Detta mäter datamodellen,
  inte full DOM-rendering på telefon.
- Ett nytt separat skrivskyddat pilotprojekt användes för två autentiserade
  modellkörningar. Första svaret följdes av köposten, en ny RPC-anslutning
  läste historiken och båda användarmeddelandena fanns efter avslut.
  Tråd `01a2814d-c729-75b2-8268-00173e3fc3f3` bevaras för granskning.
  Provet skapade ett projekt och en tråd i DEV. Inga godkännanden besvarades.
- Ett autentiserat kontobyte av befintlig tråd verifierades inte. En ny tråd
  kräver användarens granskning av sammanfattningen och uttrycklig sändning.

### Isolerade prov

- GUI med syntetiska protokollhändelser och lokal HTTPS-gateway. Se
  [dator](screenshots/conversation-desktop.png),
  [mobil](screenshots/conversation-mobile.png),
  [startvy](screenshots/new-desktop.png) och
  [mobil navigation](screenshots/navigation-mobile-active.png).
  Skärmbilderna är från testdata och har granskats visuellt.
- Installerad App Server provades mot lokal syntetisk modell för start,
  strömning, två turer, sidvis historik, förgrening och resume.
- Syntetiskt felprov täcker processförlust, osäker leverans och körevisioner.
  Testskript besvarar inga verkliga frågor eller godkännanden.
- Stora syntetiska grupper med 300 projekt, 12 000 trådar och 600 frågor
  användes för prestandaprov. Indexerat statusuppslag ersatte upprepade
  sökningar. En jämförelse under utvecklingen gav cirka 218 ms före och
  61 ms efter. Resultaten varierar med maskinlast och JIT.

## Säkerhetsgranskning

Skrivande arbete kräver verifierad arbetskopia och reservation. Skyddade
grenar blockeras. Mobilgatewayen har en uttrycklig åtgärdslista och medger
ingen releaseaktivering. Filvisning begränsas till spårade reguljära UTF-8-filer
i arbetskopian. Känsliga namn filtreras även från diff och status. Utkast
utelämnas ur översiktsanrop. Vid processförlust är gamla begäranden ogiltiga.
Aktivering använder underhållslås och separat arbetare. Återställningsvägen
via CLI finns kvar. Inga produktionsåtgärder eller aktiva versionsbyten gjordes.

## Förberedd DEV-kandidat

- Kandidat `release.jxJagl` förbereddes från commit
  `d8bcaacb6577212b5ff95c54be36a40e8403710c` på grenen
  `codex/primary-development-client`.
- SHA-256 för releaseinnehållet är
  `3b9036cc1a10d37d7d0916af2c768f4ffd20bbd5fc3cbe0227a5f7359787979b`.
  Syntaxkontroll och verifiering av innehållet passerade.
- `current`, `previous` och `staged` var oförändrade efter förberedelsen.
  Aktiv version var `release.xC2tcA` och återställningsversionen
  `release.OVnMGtvU`. Ingen tjänst startades om.
- Detta kvitto läggs till efter förberedelsen. Den efterföljande committen
  ändrar endast dokumentationen och ingår därför inte i kandidaten.

## Bedömning

Klienten är redo för en avgränsad primär pilot för nya Codex-trådar med
verifierade konton och arbetskopior. En fullständig övergång kräver fortsatt
praktisk verifiering av nya DEV-versionen på fysisk mobil, verklig
återautentisering vid behov och överlämning av äldre trådar. Push när klienten
är stängd och exakt kontoflytt saknas. Behåll Desktop och äldre kontosystem
tills dessa beroenden har granskats och avveckling uttryckligen godkänts.
