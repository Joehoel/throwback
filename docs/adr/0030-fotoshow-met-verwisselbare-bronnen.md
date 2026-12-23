# De Fotoshow speelt één verzameling `Photos` af

**Besloten op 23 december 2026 voor de volgende TV-engine.** Zowel de hele Bibliotheek
als een deel ervan is een verzameling `Photos`. De Fotoshow bepaalt de afspeelvolgorde
uit de lokale index. Daardoor delen overlappende verzamelingen dezelfde index en kunnen
we een andere fotobron aansluiten zonder de speler of de filters te wijzigen.

Een volledige scan volstaat om een Bron aan te sluiten. De adapter regelt de aanmelding,
de toegang tot de gekozen mappen, eventuele incrementele updates en het ophalen van
beelden. De Bron en de stabiele bestandsidentiteit bepalen samen welke Foto het is.
Dezelfde Foto telt één keer, ook als zij via twee mappen is gekozen. De app controleert
de toegang bij het ophalen en opnieuw bij het tonen.

De huidige app gebruikt alleen OneDrive Personal. Het [ontwerp van de Fotoshow](../design/fotoshow.md)
werkt de interface uit. De bestaande afspraken over de lokale index en toegang uit
[ADR-0004](0004-lokale-index-met-graph-delta-en-coil-cache.md) blijven gelden.
