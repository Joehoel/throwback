# De eerste-foto's-handshake blijft in de coordinator, niet als aparte module

Bij het opstarten (en na een mapwissel of retry) moet de app wachten tot de achtergrond-index zijn
eerste foto's heeft en dán pas de **Fotoshow** starten — vanaf welk wachtscherm we ook staan
(synchroon `Nav.Booting` om de connect-flits te vermijden, of de **map-kiezer** in `preparing`). Die
logica is overwogen als kandidaat om naar een eigen module te tillen (een "ShowStarter").

Besluit: **de handshake blijft in `MainViewModel`.** Het is in essentie *navigatie-overgang*
(`Booting`/`PickingFolder` → `Showing`), en dat is precies wat de coordinator hoort te bezitten —
dezelfde scheiding als waarom `UiState`/`Nav`-overgangen daar geconcentreerd zitten. Een aparte
`ShowStarter` zou dezelfde afhankelijkheden nodig hebben (navFlow, slideshow, sync, db, picker,
store) en de overgangen over twee plekken verdelen: slechtere locality, en een ondiepe naad
(interface even complex als de implementatie). De deletion-test bevestigt het: zo'n module schrappen
verplaatst de complexiteit terug naar de VM zónder die ergens te concentreren — het teken van een
pass-through.

De "verspreidheid" over meerdere methodes was grotendeels **defensief**: één centrale wachter i.p.v.
een `await` binnen `startShow` voorkomt dat een mapwissel/retry meerdere gesuspendeerde wachters
achterlaat die met de verkeerde **Hoofdmap** zouden starten.

`startShow` houdt daarom hooguit één cancelbare wachter aan en vervangt de vorige bij elke nieuwe start.

## Consequences

- `TvLibraryTest` controleert de handshake met de echte `MainViewModel` op een toestel of emulator.
- Toekomstige architectuur-reviews hoeven de "trek de show-start uit de coordinator"-suggestie niet
  opnieuw op te werpen.
