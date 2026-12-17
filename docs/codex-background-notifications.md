# Bakgrundsnotiser med privat nätverk

En frivillig användartjänst läser DEV-klientens beständiga inkorg var 15:e sekund. Den fungerar när webbfliken är stängd, förutsatt att datorn och DEV-tjänsten körs. Den svarar aldrig på frågor eller godkännanden. Enheten kan visa generiska kategoritexter via Linux `notify-send` och en egen ntfy-server på Tailnet. Webbnotiserna i klienten är en separat funktion.

## Säkerhetsmodell

- Standardläget är avstängt. Ingen extern notifieringstjänst kontaktas utan en uttrycklig mobilkonfiguration.
- Endast fasta kategoritexter skickas. Titlar, meddelanden, kontonamn, kommandon och filnamn skickas aldrig. Med valfri länk öppnas klientens privata adress utan tråd-ID.
- Mobilmålet måste vara HTTPS på `.ts.net` med certifikat som systemet litar på. Alla DNS-svar måste ligga i Tailscales adressintervall. Anslutningen använder en validerad, låst adress och följer inga omdirigeringar.
- Använd en separat privat ntfy-server med autentisering, `auth-default-access: deny-all`, en skrivrättighet för notifieraren och en separat läsrättighet för telefonen. Exponera den bara på Tailnet, exempelvis via Tailscale Serve mot en loopback-lyssnare. Aktivera aldrig Funnel eller publik ingress för detta ändamål.
- Välj ett slumpmässigt topic med minst 24 tecken. Förvara skrivtoken i en fil med läge 0600. Använd inga autentiseringsuppgifter i Git, URL:er eller loggar.
- Vid första aktivering baseras redan befintliga poster utan att skickas. Lyckade leveranser dedupliceras på disk per kanal. Misslyckade leveranser försöks igen så länge inkorgsposten finns kvar. Efter en krasch precis efter leverans kan samma notis komma igen. Händelser som försvinner mellan två avläsningar kan missas.

## Konfigurera

Installera `notify-send` och se till att användarens systemd-session har tillgång till skrivbordets D-Bus. För mobil, konfigurera den privata ntfy-servern och telefonens läskonto enligt [ntfy:s autentiseringsguide](https://docs.ntfy.sh/config/#access-control). Serverns standard är öppen åtkomst, så kontrollera uttryckligen att anonym läsning och publicering nekas.

Skapa `~/.local/share/codex-status-dev/state/notifier-config.json` med läge 0600. Exemplet nedan innehåller platshållare. Ersätt dem lokalt och använd en hemlig token med enbart skrivrättighet till valt topic.

```json
{
  "desktop": true,
  "types": ["completed", "question", "approval", "failed", "quota", "review", "blocked"],
  "mobile": {
    "enabled": true,
    "origin": "https://notify.example.ts.net",
    "topic": "REPLACE_WITH_RANDOM_TOPIC",
    "token": "tk_REPLACE_WITH_WRITE_TOKEN",
    "appOrigin": "https://dev.example.ts.net"
  }
}
```

Utelämna `mobile` för enbart datornotiser, eller ange `desktop: false` för enbart mobil. `appOrigin` är valfritt och ska vara den privata gatewayens origin. Använd `openssl rand -hex 24` för ett slumpmässigt topic. Skapa filen med en editor under `umask 077` och kontrollera dess rättigheter.

Efter att en DEV-version med notifieraren har aktiverats kan användaren installera enheten från källträdet och starta den uttryckligen:

```bash
install -m 0644 systemd/codex-status-dev-notifier.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now codex-status-dev-notifier.service
systemctl --user status codex-status-dev-notifier.service
```

Stäng av med `systemctl --user disable --now codex-status-dev-notifier.service`. Ändringar i konfigurationen läses vid nästa cykel. Efter releasebyte behöver notifieraren startas om för att läsa den nya koden. Den ingår inte i aktiveringens automatiska omstart.

## Mobilens begränsningar

På Android kan ntfy-appen prenumerera på den egna serverns topic med ett separat läskonto. Använd instant delivery eller F-Droid-versionens långlivade anslutning och tillåt bakgrundsdrift. Telefonen behöver vara ansluten till Tailnet. Det kan påverka batteritiden.

På iOS kräver omedelbar ntfy-leverans en extern upstream till APNS/FCM. Utan den kan leverans dröja timmar. Ingen sådan upstream konfigureras här. En stängd webbläsare kan heller inte garanteras få privata pushnotiser via enbart Tailnet. Se [ntfy:s mobilguide](https://docs.ntfy.sh/subscribe/phone/) och [iOS-begränsningarna](https://docs.ntfy.sh/config/#ios-instant-notifications). Extern push kräver ett separat beslut om metadata och leverantör.

## Verifiering

`node --test test/background-notifications.test.js` testar konfigurationsgränser, filrättigheter, DNS-pinning, nekade publika adresser och omdirigeringar, generiska nyttolaster, återförsök och deduplicering. Ett isolerat körningsprov använder en ersättare för `notify-send` och kontrollerar leverans efter omstart. Ntfy-servern och fysisk mobil kräver separat miljöverifiering.
