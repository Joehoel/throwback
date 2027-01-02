# Microsoft Entra voor Throwback

## Kies je route

| Doel | Wat je nodig hebt |
| --- | --- |
| Foto’s kijken op de tv | De [APK en een persoonlijk Microsoft-account](../README.md) |
| Bouwen en testen | JDK 21 en de Android SDK. Voer in `android` het commando `./gradlew verify` uit. |
| Eigen publieke client-ID’s gebruiken | Twee registraties voor persoonlijke Microsoft-accounts |
| Registraties maken of beheren | Bun 1.5.0, een Entra-tenant en een toegelaten beheerclient |
| Uitrollen via GitHub | Ook beheer over je eigen repository en toestemming voor Graph-applicatierechten |

De [meegeleverde configuratie](../android/throwback.properties) bevat de bestaande tv-ID.
Er is nog geen officiële MCP-ID ingevuld. Bij `throwback-photos configure` kun je dan de
publieke ID van je eigen MCP-registratie invoeren. De computer bewaart je keuze bij de
versleutelde koppeling. Kijk voor het koppelen en de afzonderlijke toestemming om te
schrijven bij [foto’s nakijken](design/mcp-server.md).

## Start vanuit de hoofdmap

```sh
bun run setup
```

Met `bun run setup --help` zie je de opties zonder je aan te melden.
Kies **Use my existing public IDs** voor een lokale build zonder wijzigingen in Entra.
De wizard schrijft alleen twee publieke ID’s naar `android/throwback.local.properties`.
Gradle gebruikt het bestand bij de volgende build. Je kunt het ook zelf maken of met
onderstaande opdracht genereren. Vervang beide voorbeeldwaarden door je eigen client-ID’s.

```sh
THROWBACK_TV_CLIENT_ID=11111111-1111-1111-1111-111111111111 \
THROWBACK_MCP_CLIENT_ID=22222222-2222-2222-2222-222222222222 \
bun run setup --local

cd android
./gradlew :app:assembleDebug :mcp:installDist
```

Met `bun run setup --official` vanuit de hoofdmap verwijder je de lokale override.
Voor een eigen distributie neem je de twee publieke ID’s na controle op in
[android/throwback.properties](../android/throwback.properties). De release bouwt uit
de beoordeelde commit. Gradle leest geen GitHub-variabelen en start geen deployment.
De wizard en Gradle lezen de sleutelnamen en de oorspronkelijke tv-ID uit
[throwback.properties](../android/throwback.properties). Laat die ID ook bij een
eigen distributie staan. De tv gebruikt hem om bestaande aanmeldingen te herkennen
en MCP mag deze ID nooit gebruiken.

## Maak of beheer registraties

Een persoonlijk Microsoft-account volstaat om in te loggen op OneDrive.
Voor het uitgeven van eigen clients heb je een tenant nodig waarin je registraties
mag beheren. Er is geen Azure CLI of client secret nodig.

1. Vraag een beheerder om een goedgekeurde aanmeldclient, of registreer in
   [Microsoft Entra](https://entra.microsoft.com/) onder **App registrations** een
   aparte, single-tenant app voor lokaal beheer. Voeg onder **Authentication** het
   platform **Mobile and desktop applications** met redirect
   `http://localhost:8417/callback` toe. Gebruik hiervoor geen Throwback-productclient.
   Is poort 8417 bezet, kies dan een vrije poort voor de lokale aanmelding, bijvoorbeeld
   met `THROWBACK_CALLBACK_PORT=9417 bun run setup`. De host blijft `localhost` en het
   pad blijft `/callback`. [Entra negeert de poort bij het vergelijken van localhost-URL’s](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url#localhost-exceptions).
   Registreer daarom geen tweede URL voor die poort.
2. Geef deze beheerclient gedelegeerde Microsoft Graph-toestemming voor
   `Application.ReadWrite.All`. Geef alleen voor de GitHub-bootstrap ook
   `Directory.Read.All` en `AppRoleAssignment.ReadWrite.All`. Laat de beheerder die
   machtigingen goedkeuren. Beperk de beheerclient tot de bevoegde gebruikers.
   Voor de [Graph-roltoekenning](https://learn.microsoft.com/en-us/graph/api/serviceprincipal-post-approleassignedto?view=graph-rest-1.0)
   controleert de wizard ook op een actieve Privileged Role Administrator of Global
   Administrator. Activeer zo nodig eerst je rol.
3. Start `bun run setup` en kies **Create or manage registrations**. Gebruik voor
   bestaande apps de **Application (client) ID**. Een leeg veld maakt of herstelt die
   app op installatienaam. Kies bij een nieuwe installatie een eigen naam, bijvoorbeeld
   `familie`. De onveranderlijke sleutels worden `familie-tv` en `familie-mcp`.
   Voor de migratie van een bestaande tv vul je de vertrouwde tv-ID in en laat je
   alleen MCP leeg. Controleer bij overname vooraf de eigenaren en platforminstellingen.
4. Vul de tenant-ID en de client-ID van de beheerclient in. Kies of je GitHub wilt
   inrichten. Meld je via de browser aan. Alchemy gebruikt PKCE en vraagt ook
   `offline_access` voor de tokenuitwisseling. De wizard bewaart het refresh-token
   van de beheerder nergens.
5. Controleer de tenant en het plan. Bevestig eerst de registraties. Na succes staan
   de publieke ID’s lokaal klaar. GitHub krijgt een afzonderlijk plan en een tweede
   bevestiging. Trek tijdelijke beheerrechten na afloop weer in.

De [applicatiestack](../apps/tv-setup/src/registrations.ts) beheert de naam, het accounttype,
publieke clientflows, v2-tokens en gedelegeerde Graph-machtigingen. Entra staat voor
registraties met uitsluitend persoonlijke Microsoft-accounts geen service principal
toe. Alleen de deployment-app krijgt er een in de eigen tenant. De tv vraagt
`Files.Read`. MCP vraagt standaard `Files.Read` en pas na de keuze `WRITE`
`Files.ReadWrite`. Beide gebruiken `offline_access`. Een client-ID is openbaar.
Een andere app kan hem gebruiken in een toestemmingsverzoek. Controleer het verzoek
en voer alleen een apparaatcode in die je zelf hebt opgevraagd. De gekozen fotomap
is een beperking in Throwback. Graph-toestemming geldt ruimer dan die map.

## GitHub Actions op een fork

Gebruik een eigen fork, een beoordeelde `main` en een GitHub-abonnement dat
[vereiste goedkeuring voor environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
ondersteunt. Bescherm `main` en pas CODEOWNERS aan voor je fork. Gebruik de naam
`throwback-infra` uitsluitend voor deze stack. De bootstrap synchroniseert de
branchregels en stelt de ingelogde GitHub-gebruiker als goedkeurder in.
Controleer vóór goedkeuring altijd de workflow en de commit. De GitHub-omgeving
kan ook door andere workflows op die branch worden aangevraagd.

1. Zet in je terminal een tijdelijk, tot deze repository beperkt `GITHUB_TOKEN` via je
   wachtwoordbeheerder. Gebruik een gebruiker met beheertoegang en een token met
   schrijfrechten voor **Administration** en **Variables**, en leesrechten
   voor **Metadata**. Zie de rechten voor [omgevingen](https://docs.github.com/en/rest/deployments/environments)
   en [branchregels](https://docs.github.com/en/rest/deployments/branch-policies). Voor deze stap zijn
   alleen de standaard [GitHub OIDC-subjects](https://docs.github.com/en/actions/reference/security/oidc)
   op github.com ondersteund, met of zonder onveranderlijke numerieke ID’s.
2. Kies GitHub in de wizard. Vul `eigenaar/repository` in en controleer het subject en
   de goedkeurder. De [bootstrap](../apps/tv-setup/src/github/github-bootstrap.ts) maakt de deployment-app,
   service principal, eigenaarschap van beide apps en de federatieve koppeling aan.
   Controleer na afloop de GitHub-omgeving. Verwijder het tijdelijke token uit je
   shell en trek het in.
3. Open **Actions → Infrastructure → Run workflow** op `main`. Laat **Apply**
   uit voor alleen het plan. Bekijk de aanvraag in `throwback-infra` en keur de
   bedoelde run goed. Na bootstrap gaat een push naar `main` met wijzigingen onder
   `infra/` of aan de workflow na goedkeuring door naar apply.

De workflow gebruikt vijf publieke repositoryvariabelen. `THROWBACK_TENANT_ID`
en `THROWBACK_DEPLOY_CLIENT_ID` kiezen de beheeridentiteit. `THROWBACK_TV_CLIENT_ID`
en `THROWBACK_MCP_CLIENT_ID` kiezen de twee bestaande registraties.
De bootstrap publiceert deze ID’s pas nadat de toegang is gecontroleerd.
Bij de eerste installatie schakelt `THROWBACK_DEPLOY_SUBJECT` de job in zodra
alle vier de ID’s zijn opgeslagen. Als een herconfiguratie wordt afgebroken,
controleer dan alle vier de variabelen voordat je een volgende run goedkeurt.
Entra controleert de werkelijke
issuer, het exacte subject en de audience `api://AzureADTokenExchange`.
Alleen de deploymentjob krijgt `id-token: write`. PR’s draaien de lokale controles.
De release en APK-signing staan hier los van.

[Application.ReadWrite.OwnedBy](https://learn.microsoft.com/en-us/graph/permissions-reference#applicationreadwriteownedby)
kan ook nieuwe apps maken en registraties in de tenant opvragen. De reguliere job
accepteert uitsluitend twee bestaande client-ID’s. De deployment kan zelf geen
Graph-applicatierechten uitdelen.

## Migratie en herstel

- **Onleesbare lokale configuratie** — controleer beide ID’s in
  `android/throwback.local.properties`. Met `bun run setup --local` kun je ze
  vervangen uit de omgeving. Met `bun run setup --official` verwijder je de override.
- **Bestaande tv** — behoud de oorspronkelijke client-ID. De tv kan dan haar bestaande
  koppeling gebruiken. Een ID-wijziging vraagt opnieuw om aanmelding. De geverifieerde
  drive en map blijven bewaard. Voer op de computer na de splitsing opnieuw
  `throwback-photos configure` uit, ook bij `onedrive_reconfigure_required`.
  [Beoordeel oude toestemmingen afzonderlijk](https://learn.microsoft.com/en-us/entra/identity-platform/howto-update-permissions).
  Een gewijzigd appmanifest trekt ze niet in.
- **Verkeerde tenant of ontbrekende ID** — controleer tenant, client-ID en rechten.
  Maak het veld van een bekende registratie nooit leeg om een fout te omzeilen.
  Controleer bij onbekende machtigingen, eigenaren of gekoppelde sleutels eerst Entra.
  De wizard overschrijft een afwijkend accounttype of onbekende Graph-toestemming niet.
- **Afgebroken run** — herhaal met dezelfde tenant, ID’s, installatienaam en repository.
  De wizard leest Graph opnieuw. Na een mislukte GitHub-stap blijven de lokale ID’s
  bruikbaar. De bootstrap bewaart lokale Alchemy-state in `infra/.alchemy/`.
  Bij verlies van die state herkent hij de deployment op de repository-ID. Hij
  bevestigt de GitHub-omgeving opnieuw om gewijzigde beschermingsregels te herstellen.
  De applicatiestack gebruikt tijdelijke state en doet bij gelijke configuratie geen
  Graph-schrijfacties.
- **Stopzetten of repository hernoemen** — verwijder eerst de federatieve koppeling
  `throwback-actions` in Entra. Verwijder de activeringsvariabele in GitHub. Trek bij
  definitief stoppen de Graph-rol en de twee eigenaarstoekenningen van de deployment
  in. Controleer bestaande gebruikers voordat je een registratie handmatig verwijdert.
  Bij een nieuwe repositorynaam werk je vanuit een schone clone om vervanging van
  de bestaande GitHub-resources in lokale state te voorkomen. Gebruik dezelfde
  tenant en beide bestaande client-ID’s. Controleer het nieuwe subject vóór bevestiging.

## Verifiëren

Gebruik Node 24 voor Vitest en Bun 1.5.0 voor de lockfile. De tests voeren de
Alchemy-planner en providers uit met gesimuleerde HTTP-antwoorden.

De [setup-README](../apps/tv-setup/README.md) beschrijft de controle van deze map. Voor Android
draai je `./gradlew verify` vanuit `android`.

Controleer voor live acceptatie met wegwerpregistraties in een testtenant en
een aparte OneDrive-map met kopieën. Begin op een schone fork, doorloop de wizard,
meld tv en MCP afzonderlijk aan en controleer vernieuwing van beide tokens.
Markeer één foto op de tv, importeer de markering in MCP en controleer dat een andere
drive geen ontvangst bevestigt. Test daarna pas de expliciete schrijfkeuze op een kopie.
Voer na de preview op dezelfde commit van `main` twee goedgekeurde OIDC-runs met
**Apply** ingeschakeld uit. Controleer in de auditlog dat de tweede run geen
Graph-wijzigingen uitvoert. Herhaal de bootstrap in een tweede schone clone
en controleer of alle object-ID’s gelijk blijven.
