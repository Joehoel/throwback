# Architectuurbesluiten

Eén beslissing per bestand. Geef nieuwe beslissingen een nieuw nummer en verwijs bij
een herziening vanuit het oude besluit naar de opvolger. Nummers blijven gereserveerd.
De [PRD](../PRD.md) beschrijft voor wie Throwback is en wat erbij hoort.

| Nummer | Beslissing | Geldt voor |
| --- | --- | --- |
| [0001](0001-onedrive-is-bron-van-waarheid.md) | De Bibliotheek staat in OneDrive | Gedeeld |
| [0002](0002-beschrijving-uit-onedrive-description-veld.md) | Beschrijving uit OneDrive, herzien in 0019 | TV |
| [0003](0003-gewone-app-geen-screensaver.md) | Zelfstandige app met optionele DreamService | TV |
| [0004](0004-lokale-index-met-graph-delta-en-coil-cache.md) | Lokale index, Graph-delta en Coil-cache | TV |
| [0005](0005-device-code-via-directe-http.md) | Aanmelden met een apparaatcode via HTTP | TV |
| [0006](0006-boot-handshake-blijft-in-de-coordinator.md) | De coördinator regelt het opstarten van de Fotoshow | TV |
| [0007](0007-observability-met-sentry.md) | Foutmeldingen en prestatiemetingen via Sentry (vervallen) | TV |
| [0019](0019-bestandsmetadata-als-bron-van-waarheid.md) | Bestandsmetadata voor Beschrijving, Locatie en Oriëntatie | Gedeeld |
| [0029](0029-fotobeheer-via-mcp.md) | Fotobeheer via een agent-onafhankelijke MCP-server | MCP |
| [0030](0030-fotoshow-met-verwisselbare-bronnen.md) | Eén verzameling `Photos` met verwisselbare bronnen | TV |
| [0031](0031-opnamedatum-uit-exif.md) | De opnamedatum uit EXIF gaat voor het jaar uit de mapnaam | TV |
| [0032](0032-fotoshow-op-de-schermklok.md) | Eén fotolaag op de schermklok | TV |
| [0033](0033-gedeelde-fotobibliotheek.md) | Gedeelde fotoregels en onafhankelijke toegang voor tv en fotobeheer | Gedeeld |
| [0034](0034-entra.md) | Aparte OneDrive-clients en beheer via Alchemy en OIDC | Gedeeld |
| [0035](0035-muziek-via-mediasessies.md) | Huidig nummer en hervatten via mediasessies | TV |

## Historie

Bij besluit 0029 is het webproject beëindigd. De vervallen besluiten 0008–0018 en 0020–0028
zijn met hun oorspronkelijke nummer te raadplegen in de
[laatste versie vóór de verwijdering](https://github.com/Joehoel/throwback/tree/35b315676eb30c3ebf8eb2f4505418a19667da46/docs/adr).
