# Desenho — Recrutamento Automático (tw-lab)

Pesquisa e desenho, **sem código ainda** (2026-12-27). Script novo pro laboratório,
aproveitando o que as duas gerações antigas ensinaram. Referências lidas:

- `tw-projetos/twscripts/autoRecrutamentoV7.js` (Recrutamento Automático v7, 1147 linhas)
- `tw-projetos/twdash/TW Recruit Dashboard-12.0.user.js` (Recruit Dashboard v12.0, 799 linhas)
- `tw-projetos/twscripts/ConfigTropas.js` (só UX de grade de unidades — não recruta)
- `tw-projetos/twdash/TW Cunhagem + Auto Mint + Nobres - Dashboard Central-45.0.user.js` (só o trecho do nobre)
- `tw-lab/scripts/painel-construcao.user.js` (Painel de Construção Inteligente v1.3.0 — padrão arquitetural)
- `tw-lab/lib/tw-ui-kit.js` (UI Kit unificado)

---

## (a) O que os scripts antigos faziam

### V7 — `autoRecrutamentoV7.js` (geração barra de atalhos)

- **Modelo:** config **por aldeia** com **3 slots** (unidade + quantidade). A quantidade é
  "quanto recrutar **por ciclo**", não um alvo final — ele recruta aquilo a cada ciclo,
  pra sempre, sem saber quando a composição está pronta.
- **Presets:** Ataque (100 bárbaro / 100 cav. leve / 50 aríete) e Defesa (100 lanceiro /
  100 espadachim / 50 cav. pesada), aplicáveis por aldeia ou em massa pelo modal de
  configuração (lista de aldeias lida de `/map/village.txt`, filtrada pelo
  `game_data.player.id`).
- **Ordem de prioridade:** aldeias **ordenadas por população disponível** (maior → menor).
  A população é lida por aldeia via `screen=farm`, com regex sobre o HTML
  ("População máxima", "Todos") e fallbacks — leitura frágil.
- **Enfileirar:** pra cada unidade, `fetch` GET na tela do prédio
  (`screen=barracks|stable|garage|statue`), confere se o campo da unidade existe, lê o
  **máximo que o jogo permite** (`set_max('unidade')`) e faz `POST` pra
  `screen={tela}&action=train&h={csrf}` com o formulário nativo (demais unidades vazias).
  CSRF extraído do action do form, do `"csrf":"..."` no HTML ou do `game_data`.
  Quantidade enviada = `min(pedida, máximo do jogo)` — **a guarda de recursos/população
  é delegada ao "máx" do jogo**; nenhum custo é calculado pelo script.
- **Ciclo:** varre as aldeias na ordem, pausa de 2s entre aldeias e 60s entre ciclos;
  respostas de erro tratadas por texto ("recursos insuficientes", "fila cheia").
- **Painel:** flutuante próprio (CSS inline, sem UI Kit), arrastável, minimizável, com
  status, métricas (recrutados/ciclos), log com hora e botão de reset com confirmação.
  Persistência em `localStorage` (`twr_recrutamento_v5_1`) com **auto-retomada** se
  estava ativo.
- **Limitações:** sem noção de tropas existentes nem do que já está na fila (pode
  empilhar fila sem fim); sem reserva de recursos; sem alvo final (nunca "termina");
  população por regex na tela `farm`; inclui paladino (`statue`), ignora nobre.

### V12 — `TW Recruit Dashboard-12.0.user.js` (geração Dashboard Central)

- **Modelo:** **especialização por aldeia** — cada aldeia é ATAQUE, DEFESA ou OFF, e o
  preset é uma **composição-alvo** (Ataque: 6000 bárbaro / 3000 cav. leve / 300 aríete;
  Defesa: 6000 lanceiro / 6000 espadachim / 1200 cav. pesada). O script recruta **até
  fechar o alvo** e marca a aldeia como COMPLETA (com % de progresso).
- **Leitura por aldeia (1 requisição):** `screen=train` (tela agregada de recrutamento)
  traz tudo: população pelos elementos `pop_current_label`/`pop_max_label`; tropas **na
  aldeia**; tropas **em produção** (`tr.lit`); tropas **na fila** (`tr#trainorder_*`) —
  com **saldo líquido**: dispensa conta **negativo**. Total da unidade =
  aldeia + produção + fila. É a leitura certa, e é a base do desenho novo.
- **Recrutamento proporcional:** falta = alvo − total (saldo líquido); a população livre
  é distribuída entre as unidades **proporcionalmente à falta ponderada pela população
  de cada unidade** (pop/unidade na tabela do próprio script: infantaria 1, explorador 2,
  cav. leve 4, cav. arqueira 5, cav. pesada 6, aríete 5, catapulta 8). Assim a composição
  cresce equilibrada em vez de completar uma unidade por vez.
- **Enfileirar:** mesmo POST `action=train` do V7, mas antes lê o **máximo recrutável**
  pelo link `(N)` da tela do prédio (`id="{unidade}_{n}_a"`) e limita por
  `min(desejado, máximo do jogo, espaço de população)`. De novo: **sem tabela de custos
  própria** — quem diz o teto é o jogo.
- **Detecção de mundo:** as unidades disponíveis são detectadas na tela `train` da
  primeira aldeia (casando nome/patterns) — mundos sem arqueiro/paladino não quebram.
- **Ciclo:** recarrega os dados de todas as aldeias (em lotes de 3), ordena por pop
  livre, recruta, pausa de 1,5s entre aldeias e 60s entre ciclos (`setTimeout`).
- **Painel:** dashboard em **aba separada** (`?twRecruit=true`) montado com o UI Kit
  (`TWUI.create('twrd')`: header, configBar, statsStrip, progressBar, toolbar,
  mainLayout com tabela + log). Botão flutuante abre o dashboard. Persistência em
  `localStorage` (`tw_recruit_v12`) com retomada.
- **Limitações:** presets **fixos no código** (na UI só dá pra trocar o tipo da aldeia,
  não os números); **sem reserva de recursos** — gasta tudo que o jogo deixar; sem
  agendamento por relógio (pausa fixa, acorda à toa); sem vigia local; dashboard em aba
  separada obriga a trocar de contexto; carrega o UI Kit por `@require` de uma URL da
  **organização antiga** (`tribalwarstools.github.io`), que tende a estar morta — o
  script nem inicia sem o kit (limitação já registrada no INVENTARIO.md).

### Vizinhos (não são este script)

- **Nobre (Academia, `screen=snob`):** já coberto pelo script de Cunhagem 45.0
  ("recrutamento persistente" de nobres, checando `action=train`). **Fora do escopo.**
- **ConfigTropas.js:** monta composição e salva em `localStorage` pros scripts de
  ataque/apoio usarem. Não recruta; serve de referência de UX (grade de unidades com
  ícone + campo numérico).

---

## (b) Mecânica do recrutamento no jogo (br144, pelo que os scripts revelam)

- **Prédios e telas** (`screen=`): **Quartel** `barracks` — lanceiro, espadachim,
  bárbaro, arqueiro; **Estábulo** `stable` — explorador, cav. leve, cav. arqueira,
  cav. pesada; **Oficina** `garage` — aríete, catapulta; **Estátua** `statue` — paladino;
  **Academia** `snob` — nobre (fora do escopo). Cada prédio tem **fila própria**: o
  gargalo de um não trava o outro.
- **Tela agregada** `screen=train`: lista todas as unidades treináveis da aldeia com
  quantidade na aldeia, produção em andamento e fila — é a fonte única de leitura
  (população, tropas e fila) que o V12 usa.
- **Enfileirar é um POST de formulário:** `POST /game.php?village={id}&screen={tela}&action=train&h={csrf}`,
  corpo `application/x-www-form-urlencoded` com **um campo por unidade** (a quantidade
  desejada; as demais vazias/ausentes) + `h` (CSRF). Resposta em JSON
  (`{response:{success, msg}}`) nas chamadas AJAX ou HTML com a tela atualizada;
  recusas típicas: recursos insuficientes, fila cheia, população insuficiente.
- **Custos:** cada unidade custa madeira/argila/ferro + **população** (tabela de pop na
  seção (a); custos em recurso variam por mundo). **Nenhum script antigo carrega tabela
  de custos** — todos perguntam ao jogo "qual o máximo agora?". O caminho oficial pra
  saber custos, pop e tempo de treino do mundo é a config pública
  `/interface.php?func=get_unit_info` — mesmo padrão que o Painel de Construção já usa
  com `get_building_info` (e que o `planoEnvio` usa pra velocidades). O desenho novo
  usa isso pra **calcular antes de tentar**, em vez de chutar e ler o erro.
- **População:** teto = fazenda (`pop_max`); uso atual conta edifícios + tropas
  (incluindo as da fila). Pop livre = `pop_max − pop_atual` — é o recurso que acaba
  primeiro em aldeia madura, por isso os dois antigos ordenam aldeias por pop livre.
- **Tempo:** cada unidade tem um tempo de treino base (da config do mundo), reduzido
  pelo nível do prédio. Os antigos **ignoram** o tempo de fila — enfileiram o que couber
  em recurso/pop, mesmo que a fila dure dias. O desenho novo trata tempo de fila como
  guarda (ver (c)).
- **Variação por mundo:** nem todo mundo tem arqueiro/cav. arqueira (mundos sem
  arqueiros) nem paladino; o conjunto de unidades tem que ser **detectado** na tela
  `train`, como o V12 faz — nunca presumido.
- **Lista de aldeias:** `/map/village.txt` filtrado por `game_data.player.id`
  (id, nome, x, y, player, pontos) — base comum dos três scripts.
- **Recursos ao vivo da aldeia aberta:** `game_data.village` + contadores do topo
  (`#wood`, `#stone`, `#iron`, `#pop_current`, `#pop_max`, `#storage`) — leitura local
  sem requisição, padrão do Painel de Construção (vigia).

---

## (c) Desenho do script novo

**Nome/arquivo:** `scripts/recrutamento-automatico.user.js` —
"TW Lab — Recrutamento Automático", versão semver no cabeçalho **e no título do
painel** (regra do laboratório). Userscript autossuficiente, `@grant none`,
`@run-at document-idle`, `@match https://*.tribalwars.com.br/game.php*` — espelhando o
Painel de Construção.

### Arquitetura (espelho do Painel de Construção)

- **Estado por mundo:** chave `twlab_recruit_` + mundo (host), `localStorage`,
  defaults + merge tolerante a chaves novas. Guarda: composições por aldeia, reserva,
  teto de fila, pausas, estado ligado/desligado, posição/minimizado do painel,
  contadores (recrutados, ciclos).
- **Leitura do jogo:** `fetch` com `credentials: 'same-origin'`; **uma requisição por
  aldeia** na tela `train` (população, tropas e fila com saldo líquido — herança do
  V12); config do mundo via `get_unit_info` (custos/pop/tempo oficiais, com cache);
  aldeias via `/map/village.txt`.
- **Inteligência separada da UI:** funções puras de avaliação por aldeia
  (falta por unidade, custo da próxima leva, tempo de fila resultante) → recomendação
  do que enfileirar agora, sempre com **motivo legível** no log/painel, como o
  `recomendar()` do Painel de Construção.

### Filas-alvo por prédio (o coração)

- A configuração é **composição-alvo por aldeia**: quantidade desejada **por unidade**
  (total final, contando aldeia + produção + fila pelo saldo líquido). Diferente do V7
  (quantidade por ciclo, sem fim) e do V12 (alvo certo, mas preset travado no código):
  aqui os números são **editáveis no painel**.
- A alvo é exibida e calculada **agrupada por prédio** (Quartel / Estábulo / Oficina),
  porque cada prédio tem fila e gargalo próprios: uma aldeia pode ter o quartel
  "completo" e o estábulo atrasado, e o painel mostra isso por prédio.
- **Presets** como ponto de partida (herdar os números do V12: Ataque 6000/3000/300,
  Defesa 6000/6000/1200) + **Personalizado** (grade de unidades editável, na linha da
  UX do ConfigTropas). Aplicar preset não apaga ajuste fino posterior.
- **Ordem dentro do prédio:** distribuir a leva de forma **proporcional à falta**
  (ponderada por população — fórmula do V12), pra composição crescer equilibrada.
  (Alternativa "prioridade sequencial" fica como decisão em aberto, ver (d).)
- **Conclusão:** quando total (saldo líquido) ≥ alvo em todas as unidades, a aldeia/
  prédio é marcado completo e sai dos ciclos — o script **termina o trabalho** em vez
  de recrutar pra sempre.

### Guardas (o que os antigos não tinham)

1. **Reserva de recursos (nova):** nunca gastar abaixo de uma **reserva configurável**
   (por recurso ou % do armazém — decisão em aberto). A leva é cortada pra respeitar a
   reserva, calculada com os custos do `get_unit_info` **antes** do POST. Protege a
   construção e a coleta: recrutar não pode zerar a aldeia.
2. **Guarda de população:** nunca enfileirar além da pop livre; opção de **folga de
   população** (manter X livres, ex.: pro próximo nível de fazenda/edifícios).
3. **Teto de tempo de fila por prédio (novo):** não enfileirar se a fila daquele
   prédio passar de X horas (configurável). Evita travar o prédio por dias, mantém a
   composição flexível e dá previsibilidade ("fila do quartel: 6h40 de 12h").
4. **Saldo líquido sempre:** o que já está em produção/fila (e dispensas negativas)
   conta pro alvo — nunca duplicar o que já foi pedido.
5. **Máximo do jogo como rede final:** mesmo calculando tudo, a quantidade enviada
   continua limitada pelo máximo que a tela do prédio informa (defesa em profundidade,
   como nos antigos).

### Agendamento e vigia (espelho do Painel de Construção v1.3.0)

- **Agendar pelo relógio, não por pausa cega:** a próxima verificação é marcada pro
  instante útil mais próximo entre: (i) **fim da fila** de um prédio que destrava nova
  leva; (ii) **ETA dos recursos** — quando a produção cobre o custo da próxima leva
  (produção/h do `game_data`, como o `etaPara()` do Painel); com teto máximo entre
  verificações e **jitter** humano, como no `agendarAuto()`.
- **Vigia local (20s):** lê só os contadores do topo da página aberta (sem requisição);
  se os recursos da leva em espera completarem antes do despertador (ex.: coleta que
  voltou), acorda o ciclo na hora — mesmo desenho do vigia de recursos v1.3.0.
- **Parada segura:** trava anti-sobreposição de ciclo; erro de sessão/login desliga o
  automático com log claro; parar é imediato e não deixa POST pendurado.

### Painel e controles (padrão UI Kit / Painel de Construção)

Estrutura nos componentes do UI Kit unificado (`lib/tw-ui-kit.js`, via
`TWUI.create('twrec')`), no arranjo que o Recruit V12 já usava — mas em **painel na
própria tela do jogo** (como o Painel de Construção), não em aba separada:

- **Cabeçalho:** nome + **versão** + mundo; minimizar; arrastar.
- **configBar:** pausa mínima entre aldeias, teto de fila (h), reserva (valor ou %),
  folga de população.
- **statsStrip:** aldeias ativas, pop livre total, recrutados (sessão/total), ciclo
  atual, próxima verificação (hora + motivo: relógio da fila / dos recursos).
- **toolbar:** Carregar dados · **Ativar/Parar** (um botão só, com estado) · Reset
  (com confirmação).
- **Tabela por aldeia:** nome/coord, tipo (preset aplicado), pop livre, e por prédio o
  progresso da alvo (atual/alvo por unidade com saldo líquido, % e tempo de fila) —
  evolução da tabela do V12.
- **Editor de composição:** modal ou seção expansível com a grade de unidades
  (ícone + campo), presets Ataque/Defesa/Personalizado, aplicar por aldeia ou em massa.
- **Log:** com hora, curto (últimas ~30–50 linhas), motivos em linguagem clara
  ("Faltam 320 de ferro pra próxima leva — dá em ~25 min", "Reserva atingida, leva
  cortada de 200 pra 84").

### O que NUNCA fazer

- Gastar abaixo da **reserva** configurada — nem "só desta vez".
- Recrutar além da **composição-alvo** (contando produção e fila pelo saldo líquido).
- Enfileirar além do **teto de tempo de fila** do prédio.
- Rodar dois ciclos ao mesmo tempo, ou continuar após erro de sessão.
- Depender de `@require` de URL externa morta (o tombo do V12) — kit embutido ou do
  próprio repo tw-lab.
- Mexer em **nobre** (Academia) — é do script de Cunhagem; **paladino** fica fora da
  v1 salvo decisão contrária (ver (d)).
- Reset/apagar configurações sem confirmação explícita.
- Esconder recusa do jogo: toda recusa (recurso, fila, população) vira log com motivo.

---

## (d) Decisões do Giovani (enquete respondida em 2026-12-27)

1. Escopo: **rodar em TODAS as aldeias em rodízio** (ele marcou "uma selecionada" na enquete, questionou ao ver a v1 pronta e corrigiu em 27/12 19:01: expandir pra todas — cada aldeia com sua composição; completa sai do rodízio). A v1.0.0 saiu de uma aldeia; a expansão é a v1.1.0.
2. Dentro do prédio: leva **proporcional** à falta (padrão V12).
3. Reserva de recursos: **% do armazém**.
4. Teto de fila por prédio: **sem teto**.
5. UI Kit: **`@require` do `lib/` do tw-lab**.
6. **Paladino**: **fora** da v1 (nobre também segue fora — é do script de Cunhagem).
7. Presets: **configuráveis no painel** (decisão dele em 27/12, após a enquete) — ele define as composições na hora de usar, sem depender de números passados antes; os números do V12 entram só como ponto de partida editável.
