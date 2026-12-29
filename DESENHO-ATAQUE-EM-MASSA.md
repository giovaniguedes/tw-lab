# Desenho — Ataque em Massa (Farm) · tw-lab

Rascunho de desenho, 2026-12-28, a pedido dele ("Vai pensando no script de
ataque em massa. Ótimo para farm"). **Nada construído** — segue o fluxo do
tw-lab: desenho → aprovação dele → piloto local → ele manda publicar.

Terceiro script do laboratório, irmão da Construção (v1.7.2) e do
Recrutamento (v1.5.2): mesmo modelo (carregador fino no Tampermonkey, motor
na Cloudflare, painel em guia própria, motor rodando em qualquer aba do
jogo com eleição de líder e interruptor ON/OFF no botão lançador).

---

## 1. Objetivo

Farmar aldeias bárbaras em sequência a partir de uma aldeia dele: o motor
percorre a lista de alvos, monta o ataque com o modelo de tropas escolhido,
envia pela Praça de reunião e registra o resultado — parando quando as
tropas acabam e retomando quando elas voltam, no ritmo que ele configurar.

**Mundo-alvo: o 144** (saque ativo, aldeia dele em (530|776), K75, criada
pra farmar). Nos mundos sem saque (146/147), farmar bárbara não rende
recurso — o script lê o perfil do mundo (melhoria 2 da v1.7.2/v1.5.2) e,
com `hauls = 0`, avisa e não roda.

## 2. De onde vêm os alvos (decisão 1)

Duas fontes, combináveis:

- **Automática (principal):** os dados públicos do mundo
  (`/map/village.txt` — id, nome, x, y, dono, pontos) filtrados por
  **dono = 0 (bárbaras)**, dentro de um **raio em campos** configurável a
  partir da aldeia ativa, ordenados por distância. Bárbaras novas entram
  sozinhas na lista quando os dados atualizam; conquistadas/excluídas saem.
- **Manual:** ele cola coordenadas (uma por linha ou separadas) pra somar
  alvos fora do raio ou tirar alvos específicos (lista de exclusões).

Cada alvo guarda estado próprio: última visita, último resultado (cheio /
parcial / vazio / bateu em tropa), recursos vistos no último relatório.

## 3. Quanto mandar pra cada alvo (decisão 2)

Dois modos, ele escolhe por aldeia:

- **Modelo fixo:** composição digitada por ele (ex.: 5 cav. leve por
  ataque). Simples e previsível — é o modo clássico de farm.
- **Pelo relatório (estilo assistente de saque):** o motor lê os relatórios
  de exploração/ataque da aldeia e calcula a tropa mínima cuja **capacidade
  de carga** cubra os recursos que o alvo tinha na última leitura, com uma
  margem configurável. Alvo sem leitura = cai no modelo fixo. Alvo que
  voltou **vazio** duas vezes seguidas esfria (intervalo maior); alvo que
  bateu em tropa/muralha sai da rotação até ele reativar.

Regras do jogo embutidas, lidas do `get_config` do mundo (não chutadas):
**limite de fake de 1%** (o ataque precisa valer ≥1% dos pontos da aldeia
alvo em tropas — se o modelo fixo ficar abaixo, o motor completa ou pula e
avisa), **attack_gap** do mundo (200 ms no 144) como piso do intervalo
entre comandos, e capacidade de carga oficial das unidades
(`get_unit_info`).

## 4. Como o envio acontece

Pelo fluxo real da Praça de reunião (`screen=place`): preenche alvo e
tropas, passa pela tela de confirmação e confirma — o mesmo princípio dos
outros motores (nada de atalho por fora da interface do jogo). A aba líder
(sistema da v1.7.x) é quem executa; o painel é só a janela de controle.

**Limite honesto:** de tempos em tempos o jogo mostra uma **proteção
anti-bot** (verificação humana) no meio dos envios. Quando ela aparece, o
motor **pausa tudo e avisa no log/painel** — ele resolve na tela e o motor
retoma de onde parou. Não existe contorno pra isso no desenho; é pausa, não
erro.

## 5. Ritmo e rodízio

- Fila de alvos ordenada por **distância** (ida mais curta primeiro) ou por
  **último resultado** (cheios primeiro) — configurável.
- **Intervalo entre envios** configurável (piso = attack_gap do mundo);
  sugestão padrão: alguns segundos, ritmo humano.
- Tropas insuficientes pro próximo ataque → motor **espera o retorno** das
  tropas que estão fora (lê os comandos da aldeia) e retoma sozinho.
- Botão **Parar** de verdade no painel + interruptor no botão lançador, no
  padrão dos outros dois scripts. Fechar todas as abas do jogo para tudo
  (mesmo limite dos outros motores — sem navegador, sem motor).

## 6. Painel (guia própria, UI Kit, versão no título)

- **Cabeçalho:** aldeia ativa, mundo, estado do motor (rodando/parado),
  tropas em casa e fora.
- **Alvos:** a lista com coord, distância, pontos, último resultado e
  último saque; botões de excluir/reativar por alvo; campo de raio e de
  coordenadas manuais.
- **Modelo de ataque:** modo (fixo / pelo relatório), composição do modelo
  fixo, margem do modo relatório.
- **Ritmo:** intervalo entre envios, ordem da fila, liga/desliga.
- **Log:** cada envio com alvo, tropas e resultado quando o relatório
  chega; avisos (fake, tropa insuficiente, proteção anti-bot, mundo sem
  saque).

## 7. O que fica FORA (v1)

- Atacar jogadores **pela lista automática** (ela é só de bárbaras; alvo
  de jogador só digitado manualmente — decisão dele na seção 8.3).
- Fakes, trens de nobres, apoio, coleta (scavenging) — são outros scripts.
- Multi-aldeia simultânea: a v1 farma **da aldeia ativa**; rodízio entre
  aldeias dele (como o Recrutamento faz) é desenho pra v2 se ele quiser.

## 8. Decisões pra ele

1. **Alvos:** ✅ **automática por raio + ajuste manual** (decidido por ele
   em 2026-12-28 17:38).
2. **Tropa por alvo:** ✅ **os dois modos já na v1** — fixo + pelo
   relatório (decidido por ele em 2026-12-28 17:45).
3. **Alvo de jogador digitado:** ✅ **permitido, só via coordenada manual**
   (decidido por ele em 2026-12-28 17:48) — a lista automática por raio
   segue só de bárbaras; alvo de jogador entra digitado, passa pelas
   mesmas regras (modelo de tropa, intervalo, limite de fake) e fica
   marcado na lista como alvo de jogador.
4. **Nome do script:** ✅ **Ataque em Massa** (decidido por ele em
   2026-12-28 17:48). Título do painel: "Ataque em Massa v1.0.0 · brXXX";
   botão lançador: "Ataque em Massa · v1.0.0".

**Desenho fechado em 2026-12-28** — as 4 decisões tomadas. Próximo passo,
quando ele mandar: construir a v1.0.0 local (motor + carregador
`ataque-em-massa.user.js`, marcador de dashboard `twfarm=dashboard`,
chaves `twlab_runtime_farm_<mundo>` / `twlab_lider_farm_<mundo>`), testar
com harness e publicar só com o "publica" dele.

---

## Construção local da v1.0.0 (28/12)

Construída LOCALMENTE, sem publicar nada (Cloudflare e GitHub intocados):

- `scripts/motor-ataque-massa.js` — motor v1.0.0 (~1.560 linhas): serviço
  de fundo com eleição de líder, runtime `twlab_runtime_farm_<mundo>`,
  botão dividido com interruptor, perfil do mundo com bloqueio de mundo
  sem saque, alvos automáticos por raio via `/map/village.txt` (cache de
  10 min) + manuais/exclusões, modos fixo e relatório (carga × recursos +
  margem), limite de fake completando a composição, envio pelo fluxo real
  da Praça (POST do form da página + POST do form de confirmação),
  pausa total na proteção anti-bot, espera agendada pro retorno mais
  cedo das tropas e leitura de relatórios novos alimentando o estado
  dos alvos (cheio/parcial/vazio/tropa, esfriar com 2 vazios, sair da
  rotação ao bater em tropa).
- `scripts/ataque-em-massa.user.js` — carregador fino v1.0.0, espelho do
  do Recrutamento (motor em
  `https://tw-lab.giovani-guedes.workers.dev/motor-ataque-massa.js`).
- Validação: `node --check` OK nos dois arquivos; harness novo
  `/tmp/harness-farm.js` com **32/32 testes passando** — filtro/ordenação
  de alvos, manual de jogador e exclusão, fake limit, modo relatório com
  e sem margem, bloqueio hauls=0, fluxo completo de envio + relatório
  atualizando o alvo, anti-bot pausando sem confirmar, tropa
  insuficiente agendando pro retorno, eleição de líder/retomada e
  painel sozinho em "Parado".
- Ajuste fino durante a construção: no modo "retorno das tropas", a
  próxima verificação é agendada NO retorno mais cedo (sem o teto de
  15 min que os irmãos usam pros outros modos), como manda a seção 5.
- Pendente pra quando ele mandar publicar: subir o motor pro Worker
  `tw-lab` (rota `/motor-ataque-massa.js`) e o par pro GitHub — e a
  prova no jogo dele, no 144.

**Correção v1.0.1 (28/12, mesmo dia):** no teste dele, o botão lançador do
Ataque em Massa apareceu **sobreposto** ao do Recrutamento — a v1.0.0 chamou
o `floatBtn` sem posição e caiu no padrão (topo 10px, a fileira do
Recrutamento). Corrigido: fileiras dos lançadores passam a ser
Recrutamento 10 · Construção 48 · **Ataque em Massa 86**. Só o motor mudou
(posição + versão); carregador segue 1.0.0.

**Decisão pós-teste + v1.0.2 (28/12):** no primeiro farm real (modelo dele:
Bárbaro/machado = 5; 27 em casa), saíram 5, 5, 15 e 17 — o complemento do
fake. Ele decidiu: **manda exatamente o configurado/calculado; alvo que não
cabe no fake é pulado e avisado no log** — nada de completar. A v1.0.2
também aplica o **mínimo absoluto de 5 habitantes** por ataque (o jogo
recusou um envio de 3 no teste; piso = maior entre o fake e 5). A regra
vale pros dois modos (fixo e relatório).

**Achado ao vivo + correção v1.0.3 (28/12, 19:26):** o motor agendou
"próxima verificação 19:59:42 (retorno das tropas)" num ciclo sem tropa;
depois a tropa voltou (7 Bárbaros em casa, modelo = 5) e nada reavaliou —
e a aba que assumiu o motor **honrou o horário guardado** em vez de rodar
um ciclo novo. Correção: `retomarPosAssumir()` ignora o horário guardado
e roda um ciclo em ~2s; o ciclo relê a Praça e reagenda pro retorno se
ainda faltar tropa. Aguardando o "publica" dele.

**Rótulo honesto — v1.0.4 (28/12):** o "retorno mais cedo" era, na verdade,
o menor `data-endtime` da Praça, que mistura chegadas ao alvo e retornos
(provado no comando 404159904: chegada 19:59:38 × retorno real 21:31:25).
Variável virou `proximoEvento`, modo virou "próxima chegada/retorno" e os
textos do painel/log acompanham. O comportamento de agendar não muda —
acordar na chegada e reagendar é correto; errado era o nome.

**Rechecagem durante a espera — v1.0.5 (28/12, pedido dele: "precisa de
uma verificação sempre pois posso produzir mais"):** na espera por tropas
com próximo evento a mais de 5 min, o motor acorda a cada 5 min
(modo "rechecagem — produção de tropas"), relê a Praça e relança se a
produção completou o modelo; o evento segue como limite (o que vier
primeiro). Log anuncia a rechecagem só quando o motivo muda, pra não
inundar. Aguardando o "publica" dele.

**Anti-repetição — v1.0.6 (28/12, diagnóstico + aprovação dele):** ele
conferiu na Visão geral ataques repetidos em rajada (2–3× pro mesmo alvo,
8–28s entre envios). Diagnóstico no código: lista sem duplicatas e laço
correto num passe — a causa é liderança duplicada (batimento de 5s
estrangulado pelo Chrome em aba de fundo × expiração de 15s; duas abas
líderes com cópias próprias do estado se sobrescrevendo). Correções:
(1) antes de CADA envio, revalida a liderança pelo registro
compartilhado e relê o estado fresco, trocando o est do alvo e pulando
se ele ganhou descanso/desativação — quem mandou primeiro carimba;
(2) expiração do líder 15s → 90s (fechar a aba segue trocando na hora,
pela remoção da chave no beforeunload). Aguardando o "publica" dele.
