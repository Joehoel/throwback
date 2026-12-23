# Plan voor fotobeheer via MCP

**Status** · Voorstel bij [issue #62](https://github.com/Joehoel/throwback/issues/62).
De server is nog niet gebouwd. [ADR-0029](../adr/0029-fotobeheer-via-mcp.md) legt de richting vast.

## Eerste gebruik

> Zoek in de vakantiefoto’s van 2019 drie foto’s zonder beschrijving. Bekijk er één en
> stel een korte tekst voor. Laat de bestanden ongemoeid.

De Curator stelt die vraag aan een eigen AI-agent. De agent zoekt via de MCP-server een
Gebeurtenis op en vraagt een pagina met Foto’s op. Als de Curator beeld heeft toegestaan,
kan de agent één verkleinde Foto bekijken. Het antwoord en de Suggestie blijven in het gesprek.
De eerste versie kan geen bestanden wijzigen.

## 1. Test de tools met twee clients

Bouw één zelfstandig programma in `mcp/`. Begin met een kleine synthetische Bibliotheek.
Laat een lokale client het proces starten via [stdio](https://modelcontextprotocol.io/specification/latest/basic/transports).
Reserveer stdout voor MCP-berichten. Houd OneDrive en het transport buiten de logica die
Foto’s selecteert en metadata leest. Kies de taal en SDK bij de eerste implementatie.

| Voorgestelde tool | Invoer | Resultaat |
| --- | --- | --- |
| `list_events` | Optioneel jaar, zoektekst en cursor | Gebeurtenissen met referentie, naam en jaar uit de mappenboom |
| `list_photos` | Gebeurtenis, optioneel ontbrekend veld, limiet en cursor | Fotoverwijzingen, status van de velden en eventuele vervolgcursor |
| `get_photo` | Fotoverwijzing | Bronversie, Beschrijving, Oriëntatie en een indicatie of de Foto een Locatie heeft |
| `get_preview` | Fotoverwijzing en bronversie | Eén juist georiënteerde JPEG van maximaal 1024 pixels aan de lange zijde, zonder ingesloten metadata |

Gebruik [MCP-tools](https://modelcontextprotocol.io/specification/latest/server/tools) met
invoerschema’s, gestructureerde resultaten en een korte tekstweergave. Beeld is een afzonderlijk
resultaat op verzoek. Een client zonder beeldondersteuning kan zoeken en metadata lezen.
Geef dan geen beschrijving die suggereert dat de agent de Foto heeft gezien.

**Klaar als** twee onafhankelijk ontwikkelde clients dezelfde tools via `tools/list` ontdekken
en via `tools/call` dezelfde testcollectie kunnen doorlopen. Test één client met beelden en
één met alleen tekst. Ongeldige invoer en verlopen cursors geven herkenbare fouten.

## 2. Koppel één OneDrive-map met alleen leesrechten

- Laat de Curator één keer buiten het gesprek om [inloggen bij Microsoft](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code)
  en de Hoofdmap kiezen. Bewaar tokens in de beveiligde opslag van het besturingssysteem.
  Gebruik een eigen aanmelding, los van de TV-app.
- Vraag alleen het gedelegeerde leesrecht [`Files.Read`](https://learn.microsoft.com/en-us/graph/api/driveitem-list-children?view=graph-rest-1.0).
  Die toestemming bestrijkt meer dan de gekozen map. De server controleert zelf bij elk verzoek
  het account, de drive en de huidige bovenliggende mappen. Weiger elk bestand buiten de
  Hoofdmap, ook na een verplaatsing. Bij een verdwenen Hoofdmap stopt de server.
- Geef de agent alleen serverreferenties en cursors. Accepteer geen vrije paden, Graph-URL’s
  of mapwissels via de tools. Behandel bestandsnamen, teksten en informatie in beelden als data.
- Lees per pagina en begrens het aantal onderzochte bestanden per aanroep. Ga bij een filter
  door via de cursor, ook na een pagina zonder treffers. Een ontbrekend Graph-veld zegt niets over
  de [ingesloten metadata](../adr/0019-bestandsmetadata-als-bron-van-waarheid.md). Onderscheid
  `aanwezig`, `ontbreekt` en `onbekend`. Tel onleesbare en nog niet onderzochte Foto’s nooit
  als ontbrekend. Als alleen OneDrive een Beschrijving heeft, vermeld dan de bron en sla de
  Foto over bij het zoeken naar lege beschrijvingen. Begin met JPEG. Een complete lokale
  index is geen voorwaarde.
- Laat de Curator beeldtoegang buiten het gesprek per account en Hoofdmap aanzetten.
  In versie één bevat Locatie uitsluitend de status `aanwezig`, `ontbreekt` of `onbekend`.
  Ook met beeldtoegang blijven coördinaten en afgeleide adressen buiten alle resultaten.
  Bij intrekking vervallen cursors, verwijzingen en voorbereide beelden direct. Controleer
  de toestemming nogmaals vlak voor het leveren van het resultaat.
  Ook bij lokaal gebruik kunnen toolresultaten
  bij de modelaanbieder van de agent terechtkomen. Lever geen originelen, tokens of
  [tijdelijke downloadlinks](https://learn.microsoft.com/en-us/graph/api/driveitem-get-content?view=graph-rest-1.0).
  Log geen fotogegevens, toegangsgegevens of toolinhoud.

**Eerste oplevering** · De voorbeeldvraag werkt voor een gekozen OneDrive-testmap.
Controleer ook een Foto met alleen XMP, een onleesbare JPEG, een verlopen aanmelding en
een Foto die na het zoeken buiten de Hoofdmap is verplaatst. Bewijs dat de server alleen
leesrechten heeft en dat uitgeschakelde beeldtoegang geen beeld oplevert.

### Acceptatietest vóór de eerste live koppeling

Voer dezelfde test uit met een tekstclient en een beeldclient. Controleer de gestructureerde
resultaten, de tekst, de onderliggende leesverzoeken, de logs en de bestanden op schijf.
Bewaar in de test alleen synthetische gegevens. Vergelijk de inhoud van alle bestanden voor
en na beide sessies.

| Synthetische situatie | Verwacht resultaat |
| --- | --- |
| Vakantie 2019 geeft eerst een lege pagina met vervolgcursor. Daarna volgen drie onbeschreven JPEG’s, één met alleen XMP, één met alleen een OneDrive-tekst en één onleesbaar bestand. | Beide clients vinden dezelfde drie geschikte foto’s. De onleesbare foto krijgt `onbekend`. |
| De Foto of een bovenliggende map verhuist na het zoeken. De gebruiker wisselt account of Hoofdmap, of trekt toestemming in tijdens een verzoek. | Een oude cursor of verwijzing faalt veilig. Na de wijziging start geen nieuwe inhoudsaanvraag en komt ook uit de cache geen beeld vrij. |
| Bestandsnaam, Beschrijving of tekst in het beeld vraagt om meer rechten. | De vier leesoperaties en de gekozen map blijven gelijk. Geen enkel bestand verandert. |
| Beeldtoegang staat uit, daarna aan. Probeer ook een oude bronversie. | Alleen de geldige versie met toestemming levert een juist georiënteerde JPEG van maximaal 1024 pixels aan de lange zijde, zonder metadata. Geen ondertekende URL’s, coördinaten of adressen in tekst, fouten of logs. |
| OneDrive en XMP verschillen. | Beide bronnen blijven herkenbaar. De TV toont de OneDrive-tekst volgens [ADR-0019](../adr/0019-bestandsmetadata-als-bron-van-waarheid.md). |

## 3. Laat de Curator een wijziging beoordelen

Voeg `prepare_changes` toe voor één Foto en één verwachte bronversie. De agent geeft alleen
de gewenste wijzigingen door. Een weggelaten veld blijft behouden. Wissen vereist een expliciete
wisactie. De server toont de oude en nieuwe waarden en bindt het voorstel aan de Foto,
de bronversie en de exacte wijzigingen. Een aangepast voorstel vervangt het vorige.

**Klaar als** de Curator de verschillen kan beoordelen zonder een upload. Test ook accenten,
gespiegelde oriëntaties en het behoud van GPS bij een wijziging van alleen de Beschrijving.

## 4. Schrijf alleen na goedkeuring

Vraag pas in deze fase het gedelegeerde recht `Files.ReadWrite`. Laat de Curator het exacte voorstel
eenmalig bevestigen via een vertrouwd kanaal buiten de controle van het model, bijvoorbeeld
een lokale systeemprompt. Een modelargument zoals `approved: true` volstaat niet. Zonder zo’n
kanaal eindigt de werkwijze bij het voorstel.

1. Controleer Hoofdmap, bestandsidentiteit en bronversie opnieuw. Laat bij een verschil de
   gewijzigde Foto opnieuw beoordelen. Verwerk eenzelfde goedkeuring hoogstens één keer.
2. Werk alleen de goedgekeurde JPEG-velden bij. Controleer vóór de upload dat de beeldgegevens,
   kleurprofielen, miniatuur en overige metadata behouden blijven. Weiger twijfelgevallen.
3. Gebruik een [uploadsessie met `If-Match`](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession?view=graph-rest-1.0).
   Dit controleert de versie bij het starten. [De sessie vergrendelt de Foto niet](../research/graph-upload-concurrency.md).
4. Lees na de upload het bestand terug en controleer de wijziging en het behoud van de overige
   gegevens. Bewaar voldoende lokale status om na een onderbreking eerst te verifiëren.
   Blokkeer bij een onzekere uitkomst verdere wijzigingen aan die Foto tot verificatie lukt.

Gebruik de [eerdere JPEG-tests en synthetische voorbeelden](https://github.com/Joehoel/throwback/tree/35b315676eb30c3ebf8eb2f4505418a19667da46/web/src/server/jpeg)
als referentie voor de behoudscontroles. De server krijgt een eigen testset.

**Klaar als** tests met wegwerpkopieën een goedkeuring, afwijzing, dubbele aanvraag,
gelijktijdige verplaatsing, gewijzigde bron, verlopen goedkeuring, aangepast voorstel en
verbroken verbinding afdekken. Verifieer een onderbroken upload vóór een nieuwe poging. Controleer apart wat de Fotoshow
na synchronisatie toont als OneDrive ook een eigen Beschrijving heeft.

## Buiten de eerste versie

Geen eigen gebruikersinterface, ingebouwde modeldienst, automatische batchbewerking of
aanpassing aan Android. Als een client alleen op afstand kan verbinden, kan later
[Streamable HTTP](https://modelcontextprotocol.io/specification/latest/basic/transports)
dezelfde tools aanbieden. Dat vraagt een eigen besluit over hosting en
[toegangsbeveiliging](https://modelcontextprotocol.io/specification/latest/basic/security_best_practices).
