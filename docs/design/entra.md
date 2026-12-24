# Plan voor het beheer van Throwback in Microsoft Entra

Doel is een reproduceerbare OneDrive-koppeling voor tv en fotobeheer. Een gebruiker van
de officiële app heeft alleen een persoonlijk Microsoft-account nodig. Een ontwikkelaar
kan de apps zonder Azure of Bun bouwen. Een eigen uitgever kan vanuit een clone eigen
registraties maken of bestaande registraties overnemen. GitHub Actions is optioneel.

## Ontwerp

- Gebruik TypeScript, Bun, Alchemy v2, Effect v4 en de Effect-SDK's van Distilled.
  Hergebruik de GitHub-provider en de programmatische plan- en apply-API van Alchemy.
- De applicatiestack beheert twee publieke clients met gedelegeerde toegang tot
  Microsoft Graph. De tv behoudt haar client-ID en vraagt alleen Files.Read.
  Fotobeheer vraagt standaard Files.Read en alleen na toestemming Files.ReadWrite.
  Beide vragen offline_access bij het aanmelden. Een publieke ID bewijst geen herkomst.
- De afzonderlijke lokale bootstrapstack beheert de deployment-identiteit, haar
  service principal, de federatieve vertrouwensrelatie, eigenaarschap, Graph-rechten
  en de beschermde GitHub-omgeving met publieke variabelen. De eerste aanmelding
  vereist een al bevoegde beheerder en een geschikte beheerclient.
- Beperk eigen providers tot Application en DeploymentAccess. Gebruik read, diff en
  reconcile, bescherm tegen verwijdering en herstel na onderbreking. Gebruik lokale
  state voor de bootstrap en lees voor CI de werkelijke configuratie op exacte ID.
  Bewaar geen toegangstokens in state, logs of Git. Houd beheerrechten buiten de apps.
- Laat alleen de goedgekeurde deploymentjob op main via OIDC schrijven naar bestaande
  registraties. PR's draaien zonder cloudrechten. Gebruik geen permanente client secrets,
  eigen backend of verplichte Azure CLI.

## Uitvoering en acceptatie

Controleer na iedere fase de implementatie, vereenvoudig die zonder gedragsverlies,
draai de relevante tests en vergelijk het resultaat met dit plan.

1. Bewijs de gekozen SDK's, interactieve beheerlogin en GitHub OIDC. Controleer
   tenant en toegang tot de huidige tv-registratie voordat die wordt overgenomen.
2. Bouw Application. Test aanmaken, overnemen, herhalen, verloren state, verkeerde
   tenant, vertraagde replicatie en bescherming tegen verwijdering.
3. Bouw de optionele bootstrap, DeploymentAccess en de workflow. Controleer OIDC,
   rechten en herstel na gedeeltelijke uitvoering. Scheid deployment en APK-signing.
4. Declareer de twee productregistraties. Toon vooraf de verschillen. Stop bij een
   ontbrekende bekende registratie. Een tweede run op een schone runner schrijft niets.
5. Voeg interactieve setup en publieke buildconfiguratie toe. Bind login en verversen
   aan dezelfde client. Behoud bestaande tv-sessies, laat MCP opnieuw koppelen bij
   een andere ID en controleer bibliotheekidentiteit en overdracht van markeringen.
6. Verifieer een schone clone, een fork, CI, verlies van state, herstel en veilige
   foutmeldingen. Documenteer beheer, beperkingen, migratie en het architectuurbesluit.
   Voer de live proef uit met wegwerpregistraties en een testbibliotheek in een
   afzonderlijke testtenant. Houd de resultaten van offline en live tests gescheiden.

## Refactor van de infrastructuur

De zeven stappen houden de bestaande commandoregel, resourcenamen, stages en
opslag van Alchemy intact. De [architectuurkeuzes](../adr/0034-entra.md) en
[beheerhandleiding](../infrastructure.md) beschrijven het resultaat.

0. Leg de bestaande CLI, bevoegdheden en schrijfoperaties vast in regressietests.
1. Deel de ID-schema’s en isoleer de lokale configuratie in `LocalClients`.
2. Lever SDK-credentials via Layers voor interactief beheer en GitHub OIDC.
3. Scheid Graph-aanvragen, pure beslisregels en herstel in de Entra-providers.
4. Houd registratiebeheer en GitHub-bootstrap apart. Activeer de workflow pas
   na de toegangscontrole en publicatie van alle ID’s.
5. Gebruik één scope per plan. Scheid wizard, CLI en veilige foutrapportage.
6. Verifieer de SDK-contracten met gesimuleerde diensten, de CLI met Bun en
   de applicaties met de repositorycontrole.
