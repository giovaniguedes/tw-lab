# Desenho — Motor em qualquer aba do jogo (tw-lab)

Desenho, **sem código ainda** (2026-12-28, pedido do Giovani). Vale pros dois
scripts: Painel de Construção (hoje v1.6.0) e Recrutamento Automático (hoje
v1.4.0). Versões alvo deste desenho: **Construção 1.7.0** e **Recrutamento
1.5.0** — versão no título do painel, como sempre.

---

## (a) Como é hoje — por que a guia manda

- O carregador fino (Tampermonkey) roda em **toda** página `game.php*`: busca
  kit + motor na Cloudflare (fonte principal) → cópia local, e injeta o motor.
- Mas o motor, ao entrar, bifurca:
  - **URL com marcador** (`twbuild=dashboard` / `twrecruit=dashboard`): monta o
    dashboard em tela cheia (`renderApp`) **e roda o motor ali dentro** —
    ciclos, agendamento pelo relógio e vigia de 20s vivem nessa guia.
  - **Qualquer outra tela do jogo:** só desenha o botão lançador
    ("Construção" / "Recrutamento"). Nenhum ciclo roda ali.
- Resultado: fechar a guia do painel = desligar a automação. Foi o desenho
  aprovado em 27/12 — a guia é, ao mesmo tempo, interface e motor.

## (b) O desenho novo — motor e interface separados

Cada motor se divide em 3 camadas (a lógica de negócio **não muda**: regras,
guardas, rodízio, saldo líquido, reserva, agendamento pelo relógio e vigia
seguem exatamente os atuais):

1. **Núcleo** — leitura por requisição, cálculo, POST de construir/treinar,
   agendamento e vigia. Igual ao de hoje, com um ajuste: **nenhuma leitura pode
   depender da tela aberta** (nada de contador do topo ou `game_data` da aldeia
   da página) — tudo é lido por requisição com o id da aldeia configurada,
   como o modo guia já faz hoje.
2. **Serviço de fundo** — roda nas **telas normais do jogo** (mapa, visão da
   aldeia, qualquer `screen` sem marcador de dashboard). É ele quem executa
   os ciclos. Não desenha nada além dos botões lançadores de hoje, nas mesmas
   posições, sem sobreposição.
3. **Interface (guia do painel)** — vira **só janela e controle**: mostra o
   estado ao vivo, recebe comandos (ligar/desligar automático, forçar
   verificação, mudar configuração) e **nunca roda o motor**. Abrir é opcional;
   fechar não para nada.

### Comunicação interface ↔ serviço

- **Estado compartilhado novo**, separado da configuração: chave
  `twlab_runtime_<motor>_<mundo>` no `localStorage` (mesma origem do jogo, é
  assim que as abas se enxergam). Guarda: quem é a aba líder, último ciclo,
  próxima verificação (hora + motivo), automático ligado/desligado, contadores
  da sessão e o **log em anel** (últimas ~50 linhas, o mesmo formato de hoje).
- **Configuração continua nas chaves atuais** de cada script (composições,
  estratégia, reserva, intervalo) — o serviço lê de lá; a interface escreve lá.
- **Comandos:** a interface escreve o comando na chave de runtime; o serviço
  percebe via evento `storage` + conferência a cada 2s, executa e confirma no
  log. Na prática: clicou "Parar" no painel, o motor na outra aba para em
  ~1–2s, sem a guia precisar ficar aberta depois.
- O painel mostra, no lugar do status atual, **onde o motor está**:
  "Rodando — aba do jogo (mapa)", "Rodando — assumindo…", ou
  **"Parado — nenhuma aba do jogo aberta"**.

### Eleição de líder — um motor só, mesmo com várias abas

- Cada aba normal do jogo gera um id próprio (guardado no `sessionStorage`,
  pra sobreviver à navegação entre telas) e disputa a chave
  `twlab_lider_<motor>_<mundo>`: `{aba, batimento, tela}`.
- Quem detém a chave renova o batimento a cada 5s; a chave **expira em 15s**.
- Só a aba líder roda timers, vigia e ciclos. As outras ficam em espera,
  conferindo a chave a cada 5s.
- **Líder fechou ou travou:** a chave expira e a próxima aba assume sozinha
  (log: "Motor assumido por esta aba"). Retomada pelo estado salvo: se a
  próxima verificação já passou, roda em segundos; se é futura, agenda o resto.
- **Navegação não mata:** trocar de tela recarrega a página e o userscript,
  mas a mesma aba retoma a liderança na hora (mesmo id de sessão) e o relógio
  salvo diz quando era o próximo ciclo — nada se perde além de segundos.
- **Anti-duplicidade no POST:** além da liderança, vale a trava que já existe
  (um ciclo por vez) + releitura do estado real imediatamente antes de
  construir/treinar. Duas abas nunca enfileiram a mesma coisa.
- Cada motor elege **o seu** líder: Construção e Recrutamento podem acabar em
  abas diferentes, sem problema — são chaves e ciclos independentes, como hoje.

### O vigia e o relógio em aba de fundo

- O agendamento já é **pelo relógio** (hora marcada, não contagem cega), então
  ele sobrevive bem a aba em segundo plano: se o Chrome atrasar um timer de
  aba escondida (ele reduz timers de abas ocultas; o vigia de 20s pode virar
  ~1 min), ao disparar o ciclo recalcula tudo pela hora real — atrasa, não erra.
- Reforços: ao voltar o foco/visibilidade pra aba, conferir se a hora do
  próximo ciclo já passou e rodar na hora; idem quando outra aba escreve no
  estado compartilhado.
- Sem truque pra "manter a página acordada" — isso ficou estacionado por
  decisão dele em 2026-12-25 e continua fora.

## (c) O que NÃO muda

- Cadeia de fontes: **Cloudflare → cópia local**, só 2 elos. GitHub segue só
  arquivo do código e canal de instalação. Log continua dizendo a fonte.
- Botões lançadores: mesmos, mesmas posições, nunca sobrepostos, e nenhum
  lançador entra na guia do dashboard do outro script.
- Regras de cada motor: Construção com fila de 2, estratégia e vigia;
  Recrutamento com rodízio de todas as aldeias com composição definida,
  leva proporcional, saldo líquido, reserva em % do armazém, sem teto de fila,
  paladino fora. Completa → sai do rodízio; tudo completo → desliga.
- Erro de sessão/login: desliga o automático e registra no log, como hoje.
- Persistência por mundo, retomada após reload com as configurações intactas.

## (d) Limites honestos deste desenho

- **Precisa de ≥1 aba normal do jogo aberta e logada.** Com só a guia do
  painel aberta, nada roda — e o painel diz isso em vez de fingir.
- **Chrome fechado = tudo parado.** Rodar sem navegador é outro projeto
  (programa em servidor com sessão dele), fora deste desenho.
- Aba de fundo pode atrasar o vigia (ver acima) — o relógio principal, não.

## (e) Plano de construção e prova (quando ele aprovar)

1. **Construção primeiro, como piloto** (v1.7.0): separar as camadas, runtime
   compartilhado, eleição de líder. Recrutamento só depois do piloto provado.
2. **Recrutamento espelha** (v1.5.0) o mesmo esqueleto, trocando só o núcleo.
3. Publicação igual à de hoje: motor novo no Worker `tw-lab` (Cloudflare),
   arquivo no GitHub; **sem reinstalar carregador** se o `@match` atual já
   cobre — ele já roda em todo `game.php*`, então a princípio não precisa.
4. **Prova na tela dele, nesta ordem:**
   - Só uma aba do mapa aberta → os dois motores rodam (log + próxima
     verificação andando, sem abrir painel nenhum).
   - Abrir o painel, conferir status "rodando em outra aba", **fechar o
     painel** → o ciclo seguinte acontece na hora marcada mesmo assim.
   - Abrir 3 abas do jogo → um líder só por motor (log de assumir não se
     repete; nenhuma ordem duplicada).
   - Fechar a aba líder → outra assume em ≤15s e retoma o relógio.
   - Navegar (mapa → aldeia → quartel) com o motor rodando → sem perda de
     ciclo nem de configuração.
   - Ligar/desligar o automático **pelo painel** com o motor em outra aba →
     efeito em ~1–2s, confirmado no log dos dois lados.
   - Recarregar a página → configurações, rodízio e automático como estavam.

## (f) Decisões que faltam (dele)

1. **Guia do painel sozinha roda ou não?** Recomendação: **não** — painel é só
   janela; sem aba do jogo, ele mostra "parado". (A alternativa, painel virar
   líder na falta de aba do jogo, traz de volta a confusão de hoje.)
2. **Retomada automática:** abrindo o jogo com o automático salvo como ligado,
   o motor **retoma sozinho** (como os scripts antigos faziam) ou espera ele
   ligar? Recomendação: retoma sozinho — é o sentido de "rodar sem abrir guia".
3. **Sinal na tela do jogo:** além do painel, mostrar que está rodando?
   Recomendação: mínimo — um ponto de estado no botão lançador (ex.: título do
   botão ganha "· rodando"), sem painel novo nem texto a mais na tela.
