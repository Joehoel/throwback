# Aparte OneDrive-clients met lokaal beheer en optionele GitHub-deployment

De tv leest foto’s. Fotobeheer kan na toestemming ook schrijven. Beide clients
hebben een eigen publieke Entra-registratie zodat toestemming en intrekking per
programma kunnen verlopen. De tv behoudt de oorspronkelijke client-ID. Een token
blijft aan de uitgevende client gebonden. De [gedeelde foto-identiteit](0033-gedeelde-fotobibliotheek.md)
gebruikt de geverifieerde OneDrive-eigenaar, drive en foto.

Een publieke client-ID kan worden gekopieerd. De programma’s blijven daarom zelf
de gekozen map, actuele toegang en toestemming voor wijzigingen controleren.
In de build komen uitsluitend publieke ID’s. Registraties beheren vereist een
afzonderlijke, door de tenant goedgekeurde aanmeldclient.

[Alchemy en Effect](../infrastructure.md) beheren de registraties via Microsoft Graph.
De applicatiestack leest de werkelijke configuratie op ID, ook op een schone runner.
Een onveranderlijke sleutel maakt een onderbroken creatie herstelbaar. Verwijderen
vereist menselijke controle. Zo volstaat lokale state voor de optionele bootstrap.

[LocalClients](../../infra/LocalClients.ts) en [Registrations](../../infra/Registrations.ts)
zijn Effect-services voor lokale opslag en beheer. Eén schema valideert de publieke
ID’s in de wizard, het bestand en CI. De authenticatielaag levert de SDK-credentials
aan de providers. Tokens blijven zo buiten de resourcedefinities en de opgeslagen
state. [Deployment](../../infra/Deployment.ts) houdt de Alchemy-scope open van
planning tot bevestiging en uitvoering. Zo past Alchemy precies het beoordeelde
plan toe.

De bootstrap vertrouwt de beschermde GitHub-omgeving via OIDC en verleent
`Application.ReadWrite.OwnedBy` aan een eigen deployment-identiteit. De workflow
beperkt wijzigingen tot de twee bekende client-ID’s. De rol zelf kan ook nieuwe
apps aanmaken. Daarom vereisen deployments een goedkeuring op `main` en blijven
de release en ondertekening gescheiden.
