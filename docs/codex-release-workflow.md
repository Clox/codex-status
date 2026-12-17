# DEV-release från gränssnittet

En skrivbar konversation i det konfigurerade Codex Status-repot kan förbereda en release från en ren, committad arbetskopia. Förberedelsen arkiverar exakt Git-commit, kontrollerar Node-syntax och sparar ett SHA-256-värde för innehållet. Den påverkar inte den aktiva tjänsten. Kontrollerna i dialogen visar endast de kontroller som faktiskt utförts. Fullständig regression och manuell granskning behöver genomföras separat.

Öppna **DEV-releaser** i datorns inställningar för att se aktiv version, återställningsversion, kandidater och senaste aktiveringsbegäran. Nya kandidater visar gren, commit, commitsammanfattning, byggtid och syntakskontroll. Äldre versioner kan sakna metadata. Aktivering och återställning kräver en uttrycklig bekräftelse på datorn. Mobilen kan läsa status och förbereda kandidater, men gatewayen tillåter inte aktivering, avbrytande eller återställning.

Aktivering körs i en separat tillfällig systemd-användartjänst så att klienten kan stoppas utan att stoppa aktiveringsprocessen. Läget ”nu” kräver en ledig klient. Läget ”när klienten är ledig” försöker igen var femtonde sekund i högst 24 timmar. Underhållslåset stoppar ny trafik, kräver att inga körningar, frågor, inloggningar eller okända tillstånd återstår och pausar köer. Utkast och köer lagras i klientens beständiga tillstånd. En väntande begäran kan avbrytas. Om tjänsten har stannat kan användaren uttryckligen kontrollera och avsluta begäran. Ingen sådan kontroll återstartar aktiveringen.

Den tidigare releasen behålls under `previous`. En tidigare release med manifest integritetskontrolleras före byte. Äldre versioner utan manifest kan endast väljas via den befintliga återställningspekaren och saknar innehållsverifiering. Vid startfel visas ett fel i dialogen. Kontrollera tjänsternas journal och använd den oberoende DEV-startaren vid behov:

```sh
~/.local/share/codex-status-dev/bin/codex-status-dev status
journalctl --user -u codex-status-dev-client.service -u codex-status-dev.service
~/.local/share/codex-status-dev/bin/codex-status-dev rollback
~/.local/share/codex-status-dev/bin/codex-status-dev start
```

CLI-återställning ska göras först när arbetet är vilande. Vid osäker leverans eller okänt körningstillstånd ska användaren granska tillståndet. Aktiveringen återspelar aldrig godkännanden eller startar om osäkra körningar.

## Återhämtning efter växlingsavbrott

Arbetaren journalför ursprunglig release och tidigare rollback innan växling.
Om arbetaren stannar under aktivering kan användaren begära kontroll från
releasevyn. En separat återställningsprocess verifierar att föregående release
är den journalförda ursprungsversionen innan rollback. Avvikande länkar kräver
manuell granskning. Vid startfel försöker arbetaren återställa ursprungsversionen.
En redan aktiv notifierare startas om vid byte.
