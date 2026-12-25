# Estudo — Artigo 78 do Suporte InnoGames (Tribal Wars)

- **Título/tema:** "Jogabilidade" — página-índice (categoria) do Apoio ao Cliente do Tribal Wars
- **URL:** https://support.innogames.com/kb/TribalWars/pt_BR/articles/78
- **Data da leitura:** 2026-12-25
- **Natureza da página:** não é um artigo com texto próprio; é a listagem de sub-artigos da categoria "Jogabilidade"

## Sub-artigos listados no índice

O que são bandeiras? · O que é Mercado e como você pode negociar? · O que são relatórios e como usá-los? · O que acontece se minha conta for noblada, reiniciada ou apagada? · Como faço pra apagar um edifício? · Quando é que se ganha um Mundo? · Posso pausar o Jogo? · Posso usar a função modo férias no meu celular? · Por que não consigo ver a opção para convidar novos amigos? · O que é o item Reposicionar? · Minha aldeia está no lado errado do mapa · Meu chat está desativado · Relíquias (2 artigos) · Perguntas frequentes — Mecânica e funções do jogo · Perguntas frequentes — Modo Casual, Reinícios e o que é mantido

## Sub-artigos lidos na íntegra (seleção por relevância)

### 1. Perguntas frequentes — Mecânica e funções do jogo
URL: https://support.innogames.com/kb/TribalWars/pt_BR/5970/Perguntas-frequentes--Mec%C3%A2nica-e-fun%C3%A7%C3%B5es-do-jogo

- Explica mecânicas: proteção de iniciantes (razão 20:1), bônus noturno, Torre de vigia (raio e limite de comandos), Igreja (influência vale para todas as tropas na área), Fortaleza, aldeias rúnicas, habilidades de tribo, mentoria, grupos dinâmicos/manuais.
- Traz a ordem de evolução sugerida oficialmente para o início da aldeia:

> "1. Minas de madeira/argila/ferro. 2. Armazém e Fazenda. 3. Quartel e um pequeno exército defensivo. 4. Muralha e economia contínua."

- Reforça que detalhes (horários, percentuais, limites) variam por mundo: "Verifica a tela de configurações do mundo".

### 2. Perguntas frequentes — Modo Casual, Reinícios e o que é mantido
URL: https://support.innogames.com/kb/TribalWars/pt_BR/5992/Perguntas-frequentes--Modo-Casual-Rein%C3%ADcios-e-o-que-%C3%A9-mantido

- Reiniciar/noblar/excluir apaga o progresso do mundo; mantém-se apenas PP não vinculado ao mundo.
- Sem relação com scripts, automação ou construção assistida.

### 3. Como faço pra apagar um edifício? (demolição)
URL: https://support.innogames.com/kb/TribalWars/pt_BR/261/Como-fa%C3%A7o-pra-apagar-um-edif%C3%ADcio

> "Para apagar um edifício, vá até o Edifício principal e abra a guia Demolição. Essa opção fica disponível quando o Edifício principal atinge o nível 15 e a lealdade da vila está em 100."

> "os edifícios básicos, como a Sede, o Esconderijo, o Armazém e a Fazenda, não podem ser rebaixados para um nível inferior ao 1"

### 4. Posso pausar o Jogo?
URL: https://support.innogames.com/kb/TribalWars/pt_BR/1292/Posso-pausar-o-Jogo

> "Não, o Tribal Wars é um multijogador constante que você não pode Pausar ou tirar do Pausado."

- A alternativa oficial para ausência é o Modo Férias.

## O que o artigo 78 NÃO contém (achado principal)

Percorridos o índice e os sub-artigos ligados, **não há nenhuma regra, proibição ou permissão sobre scripts, userscripts, Tampermonkey, ferramentas externas, automação, bots, keep-alive/reload ou punições por uso de script** em toda a categoria "Jogabilidade". As regras vinculantes sobre scripts e automação do Tribal Wars ficam nas **Regras oficiais do jogo** (documento próprio, fora desta categoria da base de conhecimento) — este artigo não é a fonte delas.

## Impacto no TW Lab

1. **Nem autoriza, nem proíbe.** O artigo 78 e seus sub-artigos não dizem nada sobre o painel de construção, o modo automático via fetch, o keep-alive ou o wake lock. Nenhuma decisão do projeto pode se apoiar neste artigo como permissão — e ele também não cria nenhum risco novo. A referência normativa para automação continua sendo o documento de Regras do jogo, que não foi o objeto deste estudo.
2. **O mundo não pausa — o desenho por relógio está alinhado.** A confirmação oficial de que o jogo é "um multijogador constante que você não pode Pausar" reforça a premissa da v1.1.0: filas andam em tempo real com o jogador ausente, então agendar a próxima verificação pelo fim da obra (e não por polling cego) é o comportamento coerente com a mecânica oficial.
3. **Ordem oficial de evolução valida as estratégias.** A prioridade sugerida pelo próprio suporte (recursos → Armazém/Fazenda → Quartel → Muralha/economia) é compatível com as estratégias embutidas no painel (Farmador/Economia), com os guardiões de armazém e fazenda atuando exatamente no ponto 2 dessa ordem.
4. **Demolição tem regra própria, se um dia entrar no escopo.** Rebaixar edifício só via guia Demolição do Edifício Principal, exigindo Principal nível 15 e lealdade 100, com piso de nível 1 para Principal, Esconderijo, Armazém e Fazenda. O painel hoje só constrói; qualquer função futura de demolição precisa respeitar essas travas do jogo.
5. **Tudo varia por mundo.** O FAQ repete que limites e percentuais constam das configurações de cada mundo — mesma lição já aplicada no painel (fator de tempo lido do `get_building_info` do próprio mundo, fila de 2 sem premium conforme a wiki oficial).
