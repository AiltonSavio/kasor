# Notices

The licence files in this repository cover the code written for Kasor. The items below are not covered by them and keep their own terms.

## Kasor artwork and brand

The Kasor name and seal (`apps/web/public/brand`, `apps/web/src/app/icon.svg`, `apps/web/src/app/apple-icon.png`), the Pack and scene art in `apps/web/public/packs`, the sample slab `apps/web/public/slab-glimmer-otter.webp`, the README banner `docs/images/banner.png`, the developer page's picture in `apps/web/public/developers`, the demo's logo `apps/checkout-demo/demo-logo.png`, and the art in `apps/web/public/guide`, `apps/web/public/rip`, `apps/web/public/vault` and `apps/web/public/install` are © 2026 Ailton Sávio Sacramento Júnior, all rights reserved. They are published so the app can be built and tested, not for reuse. Where a Pack scene or a sample refers to a card game or a sport, the names, marks and designs it refers to belong to their owners.

## Third-party material

| Item | Where | Owner and terms |
|---|---|---|
| Instrument Serif | `apps/web/public/fonts` | The Instrument Serif Project Authors. SIL Open Font License 1.1, in `apps/web/public/fonts/OFL.txt` |
| Playfair Display | the K in the seal, `apps/web/src/lib/seal.ts` | The Playfair Display Project Authors. SIL Open Font License 1.1. Only the outline of one letter is used, as artwork |
| Solana logo, token icons | `apps/web/public/solana-logo.svg`, `apps/web/public/assets`, `apps/web/public/dev/token-logos` | Their respective owners. Used to name the network and the tokens |
| Phantom and Solflare icons | `apps/web/public/wallets` | Their respective owners. Used to name the wallets |
| Pictures of real graded cards | `apps/web/public/slab-charizard.webp`, `apps/web/public/dev/games` | The cards, their art and their marks belong to their owners. Shown as examples |
| Metaplex programs (Core, Token Metadata, Token Auth Rules, Bubblegum, account compression, noop) | `programs/kasor/tests/fixtures`, `*.so` | Metaplex Foundation, under the Metaplex NFT Open Source License in `programs/kasor/tests/fixtures/METAPLEX-LICENSE.txt`. Unmodified copies of the deployed programs, read from the chain, used only by the tests |
| Collector Crypt `cc_buyback` program | `programs/kasor/tests/fixtures`, `cc_buyback*.so` | Collector Crypt. A copy of the deployed program, read from the chain, used only by the tests |
| Recorded accounts and API responses | `programs/kasor/tests/fixtures`, `apps/service/test/fixtures`, `apps/web/test/fixtures`, `packages/sdk/test` | Public chain data and public responses from Collector Crypt, CoinGecko, Coinbase, Jupiter and Phoenix, recorded for tests. They belong to their sources |
| Pokémon species names, generations and types | `apps/web/src/server/packSplit/pokemonSpecies.json`, `pokemonTypes.json` | Read from PokéAPI (pokeapi.co). Pokémon names are trademarks of their owners |
| League of Legends champion names and roles | `apps/web/src/server/packSplit/riftboundChampions.json` | Read from Riot Games' Data Dragon. The names are trademarks of Riot Games |
| Screenshots | `apps/web/ui-baselines`, `docs/images/*.webp` | Screens of the Kasor app. Trading cards and the names and marks on them belong to their owners |

Kasor is operated independently. It is not endorsed by Collector Crypt, Metaplex, Phoenix, Jupiter, CoinGecko, Coinbase or any card publisher.

Dependencies are listed in `pnpm-lock.yaml` and `Cargo.lock` and keep their own licences.
