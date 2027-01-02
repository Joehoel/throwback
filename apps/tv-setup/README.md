# Infrastructuur ontwikkelen

Voor het [instellen van de OneDrive-clients](../../docs/infrastructure.md) volstaat `bun run setup` vanuit de hoofdmap. Dat commando installeert alleen de runtime-dependencies.

Gebruik voor ontwikkeling Node 24 en Bun 1.5.0. Beide GitHub-jobs lezen de Bun-versie uit `packageManager` in dit pakket. Voer in `infra/` dezelfde controle uit als in GitHub Actions.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run check
```

- `bun run format` formatteert de bestanden en sorteert imports met Oxfmt.
- `bun run lint` gebruikt [NKZW met sortering](https://github.com/nkzw-tech/oxlint-config), [Landmines `all`](https://github.com/interfere-inc/landmines) en tsrs voor typebewuste regels. Iedere Landmines-regel geldt als fout. De regel `package-scripts` kent de drie extra opdrachtnamen `check`, `format:check` en `lsp`.
- `bun run lint --fix` past automatische correcties toe, waaronder witregels tussen statements. Draai daarna `bun run format` en `bun run check`.
- `bun run typecheck` voert tsrs uit met de [Effect Language Service](https://github.com/Effect-TS/tsgo). De actieve diagnostiek staat in `tsconfig.json`. Controleer bij een upgrade de regelnamen in `node_modules/@effect/tsgo/schema.json`.
- `bun run check` controleert de opmaak, lintregels en typen en draait daarna de tests met gesimuleerde diensten.

Gebruik `bun run lsp` als stdio-opdracht in je editor met `infra/` als werkmap. De editor en CI gebruiken zo dezelfde Effect-versie en regels zonder bestanden in `node_modules` te patchen.

De CLI is de publieke ingang. Adapters die instabiele Effect-typen doorgeven dragen `@stability unstable`. De lijst `allowedUnstableApis` benoemt de specifieke adapterexports en de externe API’s die dit private pakket gebruikt.

## Tests

Plaats een moduletest naast de implementatie en een test van een volledige workflow in `test/*.integration.test.ts`. Gebruik `it.effect` met `TestClock` voor herpogingen. De integratietests voeren Alchemy uit met tijdelijke opslag en onderscheppen de HTTP-verzoeken naar Microsoft en GitHub.

Controleer de verzonden rechten en de volgorde van schrijfacties na afloop van het scenario. Gebruik voor externe ID’s de verwachte waarde uit het API-contract. Zo valt een onjuiste waarde in de productiecode op.
