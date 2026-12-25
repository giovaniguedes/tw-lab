# tw-lab

Laboratório de scripts **novos** para Tribal Wars, construídos pelo Giovani com ajuda do Muse.

## Como funciona aqui

- Os repositórios antigos — [twscripts](https://github.com/giovaniguedes/twscripts) e
  [twdash](https://github.com/giovaniguedes/twdash) — são **só consulta/referência**:
  funcionam, mas têm limitações. Nada é mexido neles.
- O que nasce neste laboratório é script novo, pensado do zero aproveitando o que a
  geração antiga ensinou.

## Estrutura

- `lib/` — base compartilhada dos scripts novos.
  - `tw-ui-kit.js` — ponto de partida do design system (veio da cópia mais completa,
    a do twscripts); a ideia é unificar aqui a versão única do kit.
- `scripts/` — os scripts novos, um arquivo por ferramenta, em formato userscript
  (Tampermonkey) com cabeçalho completo: nome, versão e descrição.

## Convenções

- Alvo: `https://*.tribalwars.com.br/game.php*`
- Um script por arquivo, nome curto e claro.
- Versão no cabeçalho a cada mudança relevante.
