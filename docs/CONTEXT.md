# Throwback

De familie bekijkt Foto’s uit OneDrive via de Fotoshow op Android TV. De optionele
[Throwback CLI](../android/tv/src/bundle/README.md) bedient de Fotoshow rechtstreeks
of via een lokale MCP-server. Voor het beheer van de Bibliotheek is een
[aparte MCP-server](design/mcp-server.md) gepland. De TV-app werkt zelfstandig.

## Indeling van de fotobibliotheek

### Bibliotheek

De verzameling familiefoto’s in OneDrive. De mappenboom volgt doorgaans jaar, maand en
Gebeurtenis.

### Hoofdmap

De gekozen map die de Bibliotheek begrenst. De Fotoshow en de MCP-server krijgen ieder
een eigen configuratie. Geen van beide mag buiten de gekozen tak Foto’s ophalen.

### Gebeurtenis

De map voor één voorval. De mapnaam levert de titel voor de Fotoshow.

### Foto

Eén afbeeldingsbestand in de Bibliotheek. De combinatie van drive-id en item-id bepaalt
de identiteit. Hernoemen en verplaatsen binnen de drive behouden die identiteit. Een
kopie is een andere Foto.

## Bestandsmetadata

De [afspraken over de bestandsindeling](adr/0019-bestandsmetadata-als-bron-van-waarheid.md)
gelden voor de Fotoshow en het geplande fotobeheer.

### Beschrijving

De optionele tekst bij één Foto. In het bestand is XMP `dc:description` leidend.

### Locatie

De optionele breedte- en lengtegraad van de opname, vastgelegd in EXIF GPS. De Fotoshow
leest het afgeleide veld van OneDrive. Zie het [onderzoek naar GPS-dekking](research/gps-coverage.md).

### Oriëntatie

De EXIF-waarde die aangeeft hoe de Foto bij weergave gedraaid of gespiegeld wordt.

## Fotobeheer via MCP

### Curator

De persoon die de Hoofdmap kiest, bepaalt welke gegevens de AI-agent mag bekijken en
beslist over wijzigingen.

### MCP-server

De geplande koppeling tussen de AI-agent van de Curator en de Bibliotheek. De server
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

De schermvullende slideshow op de TV. De familie start de app handmatig of kiest deze
als screensaver waar het toestel dat ondersteunt. Zie [ADR-0003](adr/0003-gewone-app-geen-screensaver.md).

### Onderschrift

Het tekstblok over de Foto, bestaande uit de Kop en eventueel de Beschrijving.

### Kop

De naam van de Gebeurtenis en het jaar, bijvoorbeeld “Bruiloft · 2019”. Het jaar komt
bij voorkeur uit de jaarmap. De opnamedatum in EXIF is bij scans soms onbetrouwbaar
en dient als terugval.

### Foutmeldingen

De TV-app meldt fouten en de duur van zware bewerkingen via `Telemetry` aan Sentry.
[ADR-0007](adr/0007-observability-met-sentry.md) beschrijft de privacymaatregelen.
