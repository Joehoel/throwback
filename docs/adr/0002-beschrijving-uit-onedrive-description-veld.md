# Beschrijving komt uit het OneDrive `description`-veld

De tweede regel van het onderschrift (de **Beschrijving**) leest het `driveItem.description`-veld via Microsoft Graph. Overwogen alternatieven: EXIF/IPTC in het bestand, en de Google Takeout-JSON. Gekozen voor het OneDrive-veld omdat dat is waar de vader de tekst typt en het zonder export of bestandsbewerking live leesbaar is.

Belangrijke beperking: `driveItem.description` is alleen read-write op **OneDrive Personal**. De bibliotheek staat op een persoonlijk account, dus dit werkt — maar het ontwerp is hieraan gekoppeld. Een overstap naar een werk/school-account zou deze keuze breken.

## Status

**Herzien door [ADR-0019](0019-bestandsmetadata-als-bron-van-waarheid.md).**
Bij fotobeheer is XMP `dc:description` leidend. De Fotoshow geeft voorrang aan een ingevulde
`driveItem.description` en leest anders de Beschrijving uit het bestand.

**Geverifieerd (2026-05-29).** In de [oorspronkelijke proef](https://github.com/Joehoel/throwback/blob/4d35c001ae78291e1e753e1d0964bf1ecd300204/scripts/verify_description.py) kwam een in OneDrive getypte beschrijving ("Hallo Wereld") exact terug in `driveItem.description` via Graph.

## Consequences

- De bibliotheek bevat gemengde formaten (HEIC, JPG, PNG, …) en de app moet ze allemaal tonen. Graph levert thumbnails altijd als JPEG, ongeacht het bronformaat — door thumbnails te tonen ondersteunen we élk formaat uniform, zonder per type een decoder op het kastje.
- Resterende check (klein): bevestigen dat de vader zijn beschrijvingen via hetzelfde OneDrive-veld invult wanneer hij op zijn eigen account cureert.
