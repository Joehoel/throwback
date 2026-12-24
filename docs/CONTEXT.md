# Throwback

De familie bekijkt Foto’s uit OneDrive via de Fotoshow op Android TV. De optionele
[Throwback CLI](../android/tv/src/bundle/README.md) bedient de Fotoshow rechtstreeks
of via een lokale MCP-server. Voor het beheer van de Bibliotheek is er een
[aparte MCP-server](design/mcp-server.md). De TV-app werkt zelfstandig.

## Indeling van de fotobibliotheek

### Bibliotheek

Alle familiefoto’s samen. De familie bewaart ze in OneDrive, doorgaans ingedeeld
naar jaar, maand en Gebeurtenis.

### Bron

De plek waar een Foto een eigen, blijvende identiteit heeft. De persoonlijke
OneDrive van een familielid is één Bron. Twee mappen op diezelfde drive horen
bij dezelfde Bron.

### Verzameling

De Foto’s die bij de gekozen mappen, albums en criteria horen. De hele Bibliotheek
en alle vakantiefoto’s uit 1998 zijn allebei een Verzameling. Elke Foto telt
hoogstens één keer, ook als zij aan meer dan één criterium voldoet.

### Hoofdmap

De gekozen map die de toegang binnen een Bron begrenst. De Fotoshow en de MCP-server krijgen ieder
een eigen configuratie. Geen van beide mag buiten de gekozen tak Foto’s ophalen.

### Gebeurtenis

De map voor één voorval. De mapnaam levert de titel voor de Fotoshow.

### Foto

Eén afbeeldingsbestand in een Bron. Hernoemen en verplaatsen binnen die Bron
behouden de identiteit. Een kopie is een andere Foto.

### Koppeling

Toegang tot één gekozen map of album bij een Bron. Twee koppelingen kunnen toegang
geven tot dezelfde Foto. Elke koppeling heeft eigen rechten.

### Bronversie

De toestand van één Foto op het moment van beoordeling. Een vervanging kan de
Bronversie veranderen terwijl het dezelfde Foto blijft.

## Bestandsmetadata

De [afspraken over de bestandsindeling](adr/0019-bestandsmetadata-als-bron-van-waarheid.md)
gelden voor de Fotoshow en fotobeheer.

### Opnamedatum

De kalenderdag van de opname. De oorspronkelijke opnamedatum in EXIF gaat voor.
Daarna volgen de andere [datumvelden uit Windows](adr/0031-opnamedatum-uit-exif.md).
Als geen daarvan bruikbaar is, kan alleen het jaar uit de mapnaam bekend zijn.

### Beschrijving

De optionele tekst bij één Foto. In het bestand is XMP `dc:description` leidend.

### Locatie

De optionele breedte- en lengtegraad van de opname, vastgelegd in EXIF GPS. De Fotoshow
leest het afgeleide veld van OneDrive. Zie het [onderzoek naar GPS-dekking](research/gps-coverage.md).

### Oriëntatie

De EXIF-waarde die aangeeft hoe de Foto bij weergave gedraaid of gespiegeld wordt.

## Fotobeheer via MCP

### Markering

Een verzoek van een kijker om één aspect van een Foto te controleren. De reden
is Beschrijving, Opnamedatum, Locatie, Oriëntatie of Algemeen.

### Nakijklijst

De openstaande Markeringen. Een Foto kan meer dan één Markering hebben.
Een zoekresultaat met ontbrekende gegevens staat los van deze lijst.

### Afhandeling

De conclusie van de Curator over één Markering. De Foto kan na beoordeling
ongewijzigd blijven.

### Curator

De persoon die de Hoofdmap kiest, bepaalt welke gegevens de AI-agent mag bekijken en
beslist over wijzigingen.

### MCP-server

De server verbindt de AI-agent van de Curator met de Bibliotheek. Hij
controleert de toegang tot Foto’s en biedt afgebakende handelingen aan.

### Suggestie

Een idee van de AI-agent voor een Beschrijving, Locatie of Oriëntatie. Een Suggestie
blijft in het gesprek tot de Curator er iets mee wil doen.

### Wijzigingsvoorstel

De precieze verschillen tussen de huidige en gewenste metadata voor één versie van één
Foto. Alleen de Curator kan die wijzigingen goedkeuren. Bij een gewijzigde bronversie
vervalt het voorstel.

## Weergave op Android TV

### Fotoshow

De schermvullende weergave van een Verzameling op de TV, met een eigen volgorde,
tempo en kijkgeschiedenis. De familie start de app handmatig of kiest deze
als screensaver waar het toestel dat ondersteunt. Zie [ADR-0003](adr/0003-gewone-app-geen-screensaver.md).

### Ronde

Eén keer door de Verzameling in de geschudde Fotoshow. Elke Foto komt één keer
aan de beurt. Nieuwe Foto’s kunnen tijdens de lopende Ronde aansluiten.

### Onderschrift

Het tekstblok over de Foto, bestaande uit de Kop en eventueel de Beschrijving.

### Kop

De naam van de Gebeurtenis met het jaar van de Opnamedatum als dat bekend is,
bijvoorbeeld “Bruiloft · 2019”.

### Foutmeldingen

De TV-app toont fouten lokaal. Foutmeldingen bevatten geen bestandsnamen, Graph-paden of tokens.
