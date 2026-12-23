# De opnamedatum uit EXIF gaat voor het jaar uit de mapnaam

**Besloten op 23 december 2026 voor de volgende TV-engine.** De Fotoshow gebruikt
dezelfde Opnamedatum voor het Onderschrift, de chronologische volgorde en datumfilters.
De kalenderdag uit EXIF `DateTimeOriginal` gaat voor, ook bij scans. Zo blijft de
datum van een Foto gelijk wanneer iemand het bestand naar een andere jaarmap verplaatst.

Een Foto met opnamedatum 15 juni 2024 in de map `1998/Texel` hoort dus bij 2024.
Als de scanner een verkeerde opnamedatum heeft vastgelegd, vraagt dat om een correctie
in het bestand. Pas als het veld aantoonbaar ontbreekt of ongeldig is, mag de map
uitsluitend het jaar leveren. Uploadtijd en wijzigingstijd tellen nooit mee.

Na een onvolledige leespoging blijft de datum onzeker. Dat heeft gevolgen voor
[datumfilters en de eerste weergave](../design/fotoshow.md#opnamedatum).
De afspraken over Beschrijving, Locatie en Oriëntatie uit
[ADR-0019](0019-bestandsmetadata-als-bron-van-waarheid.md) blijven gelden.
