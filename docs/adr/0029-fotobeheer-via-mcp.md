# Fotobeheer via een agent-onafhankelijke MCP-server

**Besloten op 23 december 2026.** De Curator wil de Bibliotheek kunnen beheren vanuit een
zelfgekozen AI-agent. Die agent verzorgt het gesprek en de Suggesties. Throwback biedt de
fotofuncties aan via het Model Context Protocol (MCP). De ontwikkeling van de aparte
beheerinterface stopt. De Fotoshow op Android TV blijft zelfstandig werken.

De server bewaakt de grenzen van de Hoofdmap en de toegang tot de Foto’s. Een Suggestie
verandert nooit vanzelf een bestand. Voor schrijven blijven de afspraken over
[bestandsmetadata](0019-bestandsmetadata-als-bron-van-waarheid.md) gelden.

Het [implementatieplan](../design/mcp-server.md) begint met een lokaal proces dat alleen kan
lezen. De eerste proef moet met twee onafhankelijke MCP-clients werken. Zo kunnen we de
agent en het model wisselen zonder de fotofuncties opnieuw te bouwen. Een client die
uitsluitend externe servers kan bereiken, vraagt later een extra transport en toegangsbeheer.

De eerdere keuzes voor de beheerinterface, het uitrollen daarvan en de ingebouwde
AI-dienst vervallen. [Issue #62](https://github.com/Joehoel/throwback/issues/62) volgt
de uitvoering van dit besluit.
