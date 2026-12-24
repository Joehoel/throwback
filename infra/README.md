# Infrastructuur ontwikkelen

Voor het [instellen van de OneDrive-clients](../docs/infrastructure.md) volstaat `bun run setup` vanuit de hoofdmap. Dat commando installeert alleen de runtime-dependencies.

Gebruik voor ontwikkeling Node 24 en Bun 1.5.0. Beide GitHub-jobs lezen de Bun-versie uit `packageManager` in dit pakket. Voer in `infra/` dezelfde controle uit als in GitHub Actions.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run check
```

- `bun run format` formatteert de bestanden en sorteert imports met Oxfmt.
- `bun run lint` controleert de [NKZW-preset met sortering](https://github.com/nkzw-tech/oxlint-config) en gebruikt tsrs voor typebewuste regels. Met `bun run lint --fix` pas je de beschikbare correcties toe.
- `bun run typecheck` voert tsrs uit met de [Effect Language Service](https://github.com/Effect-TS/tsgo). De actieve diagnostiek staat in `tsconfig.json`. Controleer bij een upgrade de regelnamen in `node_modules/@effect/tsgo/schema.json`.
- `bun run check` controleert de opmaak, lintregels en typen en draait daarna de tests met gesimuleerde diensten.

Gebruik `bun run lsp` als stdio-opdracht in je editor met `infra/` als werkmap. De editor en CI gebruiken zo dezelfde Effect-versie en regels zonder bestanden in `node_modules` te patchen.

De CLI is de publieke ingang. De adapters voor Alchemy en platformdiensten zijn intern. `allowedUnstableApis` benoemt de Effect-API’s die we voor de CLI, HTTP, bestandsopslag en tests gebruiken.
