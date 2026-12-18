# Notiser på dator och mobil

Öppna **Klientverktyg → Notiser på den här enheten**. Aktiveringen begär webbläsarens behörighet efter ett uttryckligt klick. Välj vilka händelser som ska aviseras. Inställningen lagras i webbläsarens lokala lagring och gäller den aktuella webbläsarprofilen. Befintliga inkorgsposter aviseras inte när funktionen aktiveras.

Klienten använder inkorgens stabila händelse-ID och sparar en begränsad historik före leverans. Det minskar upprepningar vid återanslutning och mellan flikar. Web Locks används där det stöds. Utan Web Locks kan samtidiga flikar i sällsynta fall leverera samma notis. Notiser innehåller generiska texter utan konversationstitlar, meddelanden eller kontonamn. Länken använder interna ID för att öppna rätt konversation eller uppgift.

## Plattformar och begränsningar

Webbläsarnotiser kräver en säker kontext och webbläsarens eller operativsystemets tillstånd. Mobilklienten använder sin service worker för att visa notiser och öppna appen. På iOS kan installation på hemskärmen och ytterligare behörighet krävas. Webbläsaren kan undertrycka notiser eller stoppa klienten i bakgrunden.

Det finns ingen Web Push-prenumeration, pushserver eller leverans när klienten är stängd. Notiser kräver att klienten är öppen och ansluten. Ett framtida pushstöd behöver separata samtycken, säker hantering av prenumerationer och en granskning av externa leverantörer. Notisinnehåll kan synas på låsskärmen enligt enhetens inställningar.

Den befintliga DEV-notisfunktionen i kontrollcentret och skrivbordets systemnotiser har separata inställningar. Om båda aktiveras kan samma händelse visas i båda systemen. Skrivbordets systemnotiser kan fungera när klientfönstret är stängt om tjänsten och brickan körs.

För frivilliga notiser när klientfönstret är stängt finns en separat
[privat bakgrundstjänst](codex-background-notifications.md) med lokal
skrivbordsleverans och valfri självhostad ntfy-leverans.
