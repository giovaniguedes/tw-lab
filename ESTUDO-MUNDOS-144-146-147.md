# Estudo — Configurações dos mundos 144, 146 e 147 (tw-lab)

Leitura das páginas oficiais `/page/settings` e `/page/stats` dos três mundos
dele, cruzada com o código atual dos dois motores (Construção v1.7.1,
Recrutamento v1.5.1). Lido em 2026-12-28. **Sem código alterado** — isto é o
estudo; as melhorias da seção (d) esperam a aprovação dele.

Fontes:
- https://br144.tribalwars.com.br/page/settings · /page/stats
- https://br146.tribalwars.com.br/page/settings · /page/stats
- https://br147.tribalwars.com.br/page/settings · /page/stats

---

## (a) O que muda de um mundo pro outro (só o que importa pros scripts)

| Configuração | br144 | br146 | br147 |
|---|---|---|---|
| Velocidade do jogo | **2** | 1.4 | 1.4 |
| Velocidade das unidades | 0.5 | 0.75 | 0.71 |
| Fator de produção de recursos | 1 | 1 | **2** |
| Igreja | **Inativo** | **Inativo** | **Ativo** |
| Torre de vigia | Ativo | Ativo | Ativo |
| Arqueiros | Ativo | **Inativo** | Ativo |
| Paladino | Ativo (habilidades) | Ativo (habilidades) | Ativo (habilidades) |
| Milícia | Ativo | Ativo | Ativo |
| Saque | **Ativo** | Inativo | Inativo |
| Coleta (Coleta/Scavenging) | Ativo | Ativo | Ativo |
| Nobre comprado com | **Recursos** (custo sobe a cada nobre; troca barata de nobre perdido) | Moedas de ouro | Moedas de ouro |
| Distância máx. do nobre | 150 campos | 70 campos | 70 campos |
| Lealdade sobe | 2/h | 1.4/h | 1.4/h |
| Pesquisa | Simplificada | Simplificada | Simplificada |
| Moral | Pontos | Pontos e tempo | Pontos e tempo |
| Bônus noturno | Ativo (8h, +100% def) | Ativo | Ativo |
| Limite da tribo | 60 | 50 | 60 |
| Início do mundo | 27/ago/2026 | 08/out/2026 | 24/nov/2026 |

## (b) Stats (foto de 28/12/2026, ~16h)

| | br144 | br146 | br147 |
|---|---|---|---|
| Idade do mundo | 124 dias | 82 dias | 35 dias |
| Jogadores | 14.349 | 11.961 | 18.424 |
| Aldeias de jogadores | 93.575 | 25.277 | 23.423 |
| Aldeias/jogador | 7,36 | 2,78 | 1,60 |
| Estado | Aberto | Aberto | Aberto |

**Uso real das stats pros scripts: quase nenhum.** São agregados do mundo
(quantidade de jogadores, tropas totais etc.) — nada que mude uma decisão de
construir ou recrutar numa aldeia. Servem só de contexto: o 144 é mundo maduro
(7+ aldeias por jogador), o 147 é mundo novo (1,6 aldeia por jogador, fase de
fundar a primeira igreja e correr pro nobre). Quem manda nos scripts é o
`/page/settings` — e a forma legível por máquina dele, o
`interface.php?func=get_config`, que os motores ainda **não** leem (eles leem
`get_building_info` e `get_unit_info`, ver seção (c)).

## (c) O que os scripts já fazem certo por mundo (conferido no código)

- **Estado separado por mundo:** configurações, composições, runtime e líder
  usam o host (`br144`/`br146`/`br147`) na chave — nada mistura entre mundos.
- **Recrutamento — custos do mundo:** `get_unit_info` do próprio mundo
  (custo/pop/tempo oficiais). A grade do editor filtra pelas unidades que
  existem no mundo (`unidadesDoPredio(...).filter(u => mundo.includes(u))`,
  onde `mundo` vem da leitura da tela `train`): **no 146, sem arqueiros, a
  grade já não oferece Arqueiro nem Cav. Arqueira.** Presets Ataque/Defesa têm
  arqueiro = 0, então nenhum preset quebra em mundo sem arqueiro.
- **Construção — custos/tempos do mundo:** `get_building_info` do próprio
  mundo, com o fator de tempo lido dele (fallback 1,2 se a leitura falhar).
- **Construção — edifício que não existe no mundo:** `avaliar()` devolve
  `ausente` pra edifício fora do mapa da aldeia e o `recomendar()` pula —
  a Igreja na ordem de prioridade **não trava nem tenta construir** no 144/146.
- **Agendamento:** os dois motores marcam a próxima verificação pelo relógio
  real (fim da fila / ETA de recursos lidos do jogo), então velocidade do
  mundo (2 no 144, 1,4 nos outros) e fator de produção (2 no 147) já estão
  embutidos nos números que eles leem — nenhum constante de velocidade no código.

## (d) Melhorias concretas que o estudo revela

### 1. Construção — Igreja: some onde não existe, entra onde existe (principal)
- **144/146:** a lista do painel mostra a linha "Igreja" (nv 0 → alvo 3) e os
  alvos padrão incluem `church: 3, church_f: 1`, embora o mundo não tenha
  igreja. Não quebra nada (o motor pula), mas é ruído e alvo impossível.
- **147:** o contrário — a **primeira** igreja é o edifício `church_f`
  (máx. 1), que **não está em nenhuma ordem de estratégia** (as ordens têm
  `church`, não `church_f`). Pela ordem automática, a primeira igreja de uma
  aldeia nova no 147 nunca é recomendada.
- **Correção:** montar a lista de edifícios do painel/ordem/alvos a partir do
  `get_building_info` **daquele mundo** (que o motor já lê): mundo sem igreja
  → igreja fora de tudo; mundo com igreja → `church_f` entra na ordem (na
  posição onde hoje fica `church`) e `church` segue pra igrejas seguintes.

### 2. Os dois — ler o `get_config` na subida e mostrar o perfil do mundo
- Na primeira subida em cada mundo, ler `/interface.php?func=get_config`
  (a versão máquina do `/page/settings`) e registrar no log uma linha de
  perfil: "Mundo 147 · velocidade 1.4 · produção x2 · com arqueiros · igreja
  ativa · saque inativo". Cache por mundo (a config não muda com o tempo).
- Uso prático imediato: a estratégia pronta **"Farmador — Mundo 144 (saque
  ativo)"** hoje pode ser escolhida no 146/147, onde saque é **inativo**, sem
  nenhum aviso. Com o perfil lido, o painel avisa ao selecionar estratégia de
  saque em mundo sem saque (e, no geral, qualquer decisão futura que dependa
  de configuração do mundo ganha a fonte certa, em vez de chute).

### 3. Recrutamento — preset de defesa com arqueiros onde o mundo tem (opcional)
- Nos mundos com arqueiros (144/147), a defesa clássica usa arqueiro pesado;
  o preset Defesa atual é só lanceiro/espadachim/cav. pesada. Dá pra oferecer
  um terceiro preset "Defesa c/ arqueiros" **só nos mundos com arqueiros**,
  com números editáveis como os outros. É opcional porque preset é gosto dele
  — os atuais seguem como estão.

---

## Campos do get_config confirmados na prática (28/12)

Leitura real do `/interface.php?func=get_config` (br144 e br147), usada nas
melhorias 1 e 2 implementadas em 2026-12-28 (Construção v1.7.2, Recrutamento
v1.5.2 — construídas localmente, aguardando publicação):

- Raiz: `<speed>`, `<unit_speed>` e os blocos `<game>` e `<snob>`.
- Em `<game>`: `<archer>` 0/1, `<church>` 0/1, `<watchtower>` 0/1,
  `<hauls>` 0/1, `<scavenging>` 0/1, `<base_production>` 30 ou 60.
- Em `<snob>`: `<gold>` 0/1 (nobre por moedas de ouro).
- Conferido: **br144** = speed 2, archer 1, church 0, hauls 1,
  base_production 30 · **br147** = speed 1.4, archer 1, church 1, hauls 0,
  base_production 60.
- O conjunto de edifícios do mundo vem do `get_building_info` (ids presentes
  no XML) — é ele que alimenta a lista/ordem efetivas da melhoria 1.

### Fora de escopo (registrado pra não confundir)
- **Nobre:** muda muito entre mundos (recursos no 144 × moedas nos outros),
  mas nobre é do script de Cunhagem — os dois motores seguem fora, como já
  decidido.
- **Paladino:** ativo nos três, com habilidades — segue **fora** do
  Recrutamento por decisão dele.
- **Bônus noturno/moral:** afetam combate, não construção/recrutamento.
