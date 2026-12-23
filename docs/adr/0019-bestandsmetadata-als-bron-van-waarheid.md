# Bestandsmetadata als bron van waarheid

**Besloten op 7 juni 2026.** Het gedeelde besluit over de bestandsindeling blijft gelden.
[ADR-0029](0029-fotobeheer-via-mcp.md) vervangt de eerdere keuzes voor de manier van beheren.
De [oorspronkelijke afweging](https://github.com/Joehoel/throwback/blob/35b315676eb30c3ebf8eb2f4505418a19667da46/docs/adr/0019-bestandsmetadata-als-bron-van-waarheid.md)
blijft beschikbaar in de geschiedenis.

## Metadata in het bestand

Bij onderzoek van 372 JPEG’s kwamen dezelfde teksten op verschillende plaatsen voor.
Nederlandse accenten waren in EXIF `ImageDescription` soms beschadigd, terwijl ze in
XMP en de Windows-velden wel correct leesbaar waren.

- **Beschrijving** staat in XMP `dc:description` (UTF-8). Gebruik bij het lezen van oudere
  Foto’s achtereenvolgens XMP `dc:title`, Windows `XPTitle`, `XPSubject`, `XPComment` en
  daarna de [Windows-opmerkingen](https://learn.microsoft.com/en-us/windows/win32/wic/-wic-photoprop-system-comment)
  in XMP en EXIF `UserComment`, [IPTC Caption](https://learn.microsoft.com/en-us/windows/win32/wic/-wic-photoprop-system-title)
  en als laatste EXIF `ImageDescription`. Spiegel bij een wijziging de Beschrijving
  naar `dc:title`, `XPTitle` en `XPSubject`. Schrijf geen nieuwe tekst in `ImageDescription`.
- **Locatie** is de breedte- en lengtegraad in het EXIF GPS-blok.
- **Oriëntatie** volgt de acht EXIF-waarden. Een ontbrekende waarde betekent rechtop.
  Behoud bij een draaiing een bestaande spiegeling en laat de beeldgegevens ongemoeid.

## Gevolg voor de Fotoshow

De TV-app leest eerst een ingevulde `driveItem.description` uit OneDrive. Als die ontbreekt,
leest de app de ingesloten metadata in de bovenstaande volgorde. Locatie leest de app via het
afgeleide Graph-veld `location`. Een gewijzigde XMP-tekst kan dus op de TV verborgen blijven
achter een oudere OneDrive-tekst. Controleer dit bij de eerste schrijfproef.

Dit verfijnt [ADR-0001](0001-onedrive-is-bron-van-waarheid.md) en
[ADR-0002](0002-beschrijving-uit-onedrive-description-veld.md).
