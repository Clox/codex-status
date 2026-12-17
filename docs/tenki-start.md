# Börja använda Tenki

## Dator

Öppna **Tenki DEV** i programmenyn eller kör
`~/.local/share/codex-status-dev/bin/codex-status-dev open`.
Adressen är <http://127.0.0.1:8767/>. Välj **Konversationer** och **Ny konversation**.
Välj projekt, autentiserat konto och vid behov arbetsläge. För filändringar,
välj skrivåtkomst och skapa en ny arbetskopia. Kontrollera basgrenen innan du
skickar uppgiften. Granska godkännanden i inkorgen. En stängd flik stoppar inte arbetet.

## Android och Tailscale

1. Anslut telefonen till samma tailnet i Tailscale.
2. Öppna den privata HTTPS-adressen på port 8447 i Chrome. Den exakta
   adressen visas i parkopplingsdialogen på datorn.
3. På datorn, öppna **Inställningar → Allmänt → Parkoppla mobil och hantera
   enheter**. Välj **Skapa engångskod**. Skanna QR-koden med telefonen eller
   öppna mobiladressen och skriv koden. Koden är kortlivad och kan användas en gång.
4. I Chrome, öppna menyn och välj **Installera app** eller **Lägg till på
   startskärmen**. Den installerade appen heter Tenki. En tidigare installation
   kan behålla sitt gamla namn tills Chrome uppdaterar metadata. Installera om
   vid behov och parkoppla på nytt om tjänsten begär det.
5. Behåll Tailscale anslutet. Återkalla en borttappad enhet i parkopplingsvyn.

Gatewayen är tillgänglig endast på Tailnet. Mobilen kan arbeta med konversationer
men får inte aktivera eller återställa DEV-releaser. Använd datorn för det.

## Privat mobilnotifiering

Ingen ntfy-server eller notifieringstjänst aktiveras automatiskt. För att få
notiser när Tenki är stängt behövs en privat ntfy-server, ett skrivkonto för
Tenki och ett läskonto för telefonen. Se [notisguiden](codex-background-notifications.md).
En möjlig adress är `https://<maskin>.<tailnet>.ts.net` på port 443, om den
fortfarande är ledig. Den befintliga Tenki-gatewayen använder 8447.

Installera ntfy enligt [installationsguiden](https://docs.ntfy.sh/install/).
Bind servern till loopback, ange dess HTTPS-basadress och `auth-file` samt
`auth-default-access: deny-all`. Skapa separata användare och ge skrivaren
`write-only` och telefonen `read-only` på ett slumpmässigt topic. Se
[åtkomstkontroll](https://docs.ntfy.sh/config/#access-control). Exponera endast
loopback-proxyn med Tailscale Serve på Tailnet, utan Funnel. Kontrollera att
port 443 är ledig innan du ändrar Serve. Använd inga externa push-upstreams.

Skapa en token för skrivkontot och spara den i den privata filen
`~/.local/share/codex-status-dev/state/notifier-config.json` med läge 0600.
Utgå från [exemplet](../examples/tenki-notifier-config.example.json). Ersätt
origin, topic och token med de faktiska värdena. `appOrigin` kan vara adressen
med port 8447. Aktivera därefter `codex-status-dev-notifier.service` enligt
notisguiden. Lägg till den privata servern och läskontot i ntfy på Android.
Använd instant delivery och tillåt bakgrundsdrift. Se
[Android-guiden](https://docs.ntfy.sh/subscribe/phone/). Notiser innehåller
endast fasta kategoritexter. Kontrollera anonym åtkomst och prova en notis
innan du förlitar dig på leveransen.

## Vid problem

`~/.local/share/codex-status-dev/bin/codex-status-dev status` visar tjänstens
status. Kontrollera Tailscale och parkopplingen om mobilanslutningen saknas.
Behåll befintliga konton och trådar. Se [säker release](codex-release-workflow.md)
för återställning när klienten är i vila.
