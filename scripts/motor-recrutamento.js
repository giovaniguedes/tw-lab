// ============================================================
// TW Lab — MOTOR do Recrutamento Automático · v1.5.0
//
// Este arquivo NÃO é um userscript: quem carrega ele é o carregador
// fino instalado no Tampermonkey (scripts/recrutamento-automatico.user.js),
// que a cada abertura de página busca o UI Kit (lib/tw-ui-kit.js) e
// este motor no GitHub, injeta os dois no contexto da página (kit
// primeiro) e executa. Se a busca falhar, o carregador injeta a
// última cópia boa guardada — e aí este motor avisa no log do painel
// que está rodando da cópia (window.__twlabOrigemRecrutamento).
// ============================================================

(function () {
    'use strict';

    // O UI Kit vem do lib/ do próprio tw-lab: quem injeta ele nesta página,
    // antes do motor, é o CARREGADOR (o .user.js fino do Tampermonkey).
    // Sem ele, nada feito: é o tombo que matou o Recruit V12 (kit de URL
    // externa morta) — aqui quem busca o kit é o carregador, da URL do repo.
    if (typeof TWUI === 'undefined') {
        console.error('[TW Lab Recrutamento] TWUI Kit não encontrado — o carregador não injetou o lib/tw-ui-kit.js.');
        return;
    }
    const ui = TWUI.create('twrec');

    // ============================================================
    // UNIDADES E PRÉDIOS (sem paladino e sem nobre — decisão da v1)
    // ============================================================
    const UNIDADES = {
        spear:    { nome: 'Lanceiro',      predio: 'barracks', patterns: ['Lanceiro', 'lanceiro'] },
        sword:    { nome: 'Espadachim',    predio: 'barracks', patterns: ['Espadachim', 'espadachim'] },
        axe:      { nome: 'Bárbaro',       predio: 'barracks', patterns: ['Bárbaro', 'bárbaro', 'Barbaro', 'barbaro'] },
        archer:   { nome: 'Arqueiro',      predio: 'barracks', patterns: ['Arqueiro', 'arqueiro'] },
        spy:      { nome: 'Explorador',    predio: 'stable',   patterns: ['Explorador', 'explorador'] },
        light:    { nome: 'Cav. Leve',     predio: 'stable',   patterns: ['Cavalaria leve', 'Cav. Leve'] },
        marcher:  { nome: 'Cav. Arqueira', predio: 'stable',   patterns: ['Arqueiro a cavalo', 'Cav. Arqueira', 'marcher'] },
        heavy:    { nome: 'Cav. Pesada',   predio: 'stable',   patterns: ['Cavalaria pesada', 'Cav. Pesada'] },
        ram:      { nome: 'Aríete',        predio: 'garage',   patterns: ['Aríete', 'ariete', 'Ariete'] },
        catapult: { nome: 'Catapulta',     predio: 'garage',   patterns: ['Catapulta', 'catapulta'] }
    };
    const PREDIOS = { barracks: 'Quartel', stable: 'Estábulo', garage: 'Oficina' };
    const ORDEM_PREDIOS = ['barracks', 'stable', 'garage'];
    const REC = ['wood', 'stone', 'iron'];
    const REC_NOME = { wood: 'madeira', stone: 'argila', iron: 'ferro' };

    // Presets herdados do Recruit V12 — só ponto de partida; o painel sobrescreve tudo.
    const PRESETS = {
        ataque: { nome: 'Ataque', alvo: { spear: 0, sword: 0, axe: 6000, archer: 0, spy: 0, light: 3000, marcher: 0, heavy: 0, ram: 300, catapult: 0 } },
        defesa: { nome: 'Defesa', alvo: { spear: 6000, sword: 6000, axe: 0, archer: 0, spy: 0, light: 0, marcher: 0, heavy: 1200, ram: 0, catapult: 0 } }
    };

    function unidadesDoPredio(predio) {
        return Object.keys(UNIDADES).filter(u => UNIDADES[u].predio === predio);
    }
    function iconeUnidade(u) {
        return `https://dsgvo.tribalwars.com.br/graphic/unit/unit_${u}.png`;
    }

    // ============================================================
    // ESTADO (por mundo/servidor)
    // ============================================================
    const MUNDO = location.host.split('.')[0];
    const VERSAO = '1.5.2'; // v1.5.2: perfil do mundo no log (v1.5.1: botão dividido com interruptor ON/OFF; v1.5.0: motor separado da interface — ver DESENHO-MOTOR-QUALQUER-ABA.md e ESTUDO-MUNDOS-144-146-147.md)
    const STORAGE_KEY = 'twlab_recruit_' + MUNDO;

    function estadoInicial() {
        return {
            aldeiaId: null,
            reservaPct: 10,     // % do armazém que NUNCA é gasto (por recurso)
            folgaPop: 0,        // população a manter livre além do alvo
            intervaloSeg: 60,   // intervalo base de segurança do automático
            auto: false,
            minimizado: false,
            editorAberto: false,
            composicoes: {},    // { [aldeiaId]: { preset: 'ataque'|'defesa'|'personalizado', alvo: {unidade: qtd} } }
            recrutadosSessao: 0,
            recrutadosTotal: 0,
            ciclos: 0
        };
    }
    let estado = estadoInicial();

    function salvar() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(estado)); } catch (e) {} }
    function carregar() {
        try {
            const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
            if (s && typeof s === 'object') estado = Object.assign(estado, s);
            if (!estado.composicoes || typeof estado.composicoes !== 'object') estado.composicoes = {};
            // Migração v1.0.0 → v1.1.0: na v1 a composição salva já estava EM USO
            // (a da aldeia selecionada era a composição ativa do script), então as
            // entradas antigas — que não têm a flag — nascem com definida = true,
            // pra nenhuma composição já salva se perder na virada pro rodízio.
            // Da v1.1 em diante, composição nova nasce com definida = false e só
            // entra no rodízio quando ele aplica um preset ou edita um número.
            Object.values(estado.composicoes).forEach(c => {
                if (c && typeof c === 'object' && c.definida === undefined) c.definida = true;
            });
        } catch (e) {}
    }

    // Composição de trabalho do painel (foco/editor): cria a entrada se não existir.
    // Entrada nova nasce NÃO definida (definida = false): aparecer no editor não
    // basta pra aldeia entrar no rodízio — só preset aplicado ou número editado define.
    function getComposicao(villageId) {
        if (!villageId) return { preset: 'ataque', definida: false, alvo: { ...PRESETS.ataque.alvo } };
        if (!estado.composicoes[villageId]) {
            estado.composicoes[villageId] = { preset: 'ataque', definida: false, alvo: { ...PRESETS.ataque.alvo } };
        }
        return estado.composicoes[villageId];
    }

    // Composição que vale pro rodízio: só a DEFINIDA por ele (preset aplicado ou
    // número editado no editor). Sem entrada, ou com definida = false, devolve null
    // e a aldeia é pulada no ciclo, com o motivo no log.
    function composicaoDefinida(villageId) {
        const c = estado.composicoes[villageId];
        return (c && c.definida) ? c : null;
    }

    // ============================================================
    // MODO GUIA (v1.2) — o painel vive numa guia própria
    //
    // Decisão do Giovani (27/12): nada de painel flutuante por cima do jogo.
    // Este userscript é o CARREGADOR, com dois modos:
    //  - nas telas normais do jogo, ele só injeta o botão discreto
    //    "Recrutamento" (floatBtn do kit), que abre a guia do painel;
    //  - na guia do painel, ele monta o dashboard completo e roda o motor.
    //
    // MECANISMO DA GUIA (marcador): a guia do painel é uma aba do próprio
    // domínio do jogo cuja URL carrega o parâmetro `twrecruit=dashboard`
    // (ex.: /game.php?village=123&twrecruit=dashboard). É o mecanismo mais
    // robusto disponível aqui porque:
    //  - parâmetro de query sobrevive a reload (F5) — a guia volta como painel;
    //  - o @match do script (game.php*) cobre a URL, então o carregador roda
    //    nela e intercepta o marcador ANTES de montar qualquer coisa do jogo;
    //  - hash (#) seria frágil: o jogo o ignora/reescreve em algumas telas, e
    //    um caminho próprio (/painel) cairia fora do @match e do servidor.
    // O parâmetro é próprio (twrecruit=dashboard) pra não colidir com os
    // parâmetros do jogo (village, screen, mode...) nem com os de outros
    // scripts do lab.
    // O screen/mode da URL original NÃO são carregados pra guia: a guia não é
    // uma tela do jogo, é o dashboard — só o village (aldeia em foco) vai junto.
    // ============================================================
    function ehGuiaPainel(href) {
        href = href || location.href;
        return /[?&]twrecruit=dashboard(?:&|#|$)/.test(href);
    }

    // Guarda simétrica (v1.2.1): a guia do dashboard do Painel de
    // Construção (marcador `twbuild=dashboard`) não é uma tela do jogo —
    // é a casa do outro painel. Sem esta guarda, o carregador injetaria o
    // botão "Recrutamento" por cima do dashboard dele (e o Construtor tem
    // a mesma guarda ao contrário: na guia daqui ele não injeta o dele).
    function ehGuiaConstrutor(href) {
        href = href || location.href;
        return /[?&]twbuild=dashboard(?:&|#|$)/.test(href);
    }

    // Monta a URL da guia do painel a partir da URL atual: mesmo domínio e
    // mesmo game.php, só com o village em foco e o marcador — o resto
    // (screen, mode, action...) fica pra trás de propósito.
    function urlPainel(href, villageId) {
        const u = new URL(href || location.href);
        const params = new URLSearchParams();
        if (villageId) params.set('village', villageId);
        params.set('twrecruit', 'dashboard');
        return u.origin + u.pathname + '?' + params.toString();
    }

    const MODO_GUIA = ehGuiaPainel();

    // ============================================================
    // RUNTIME COMPARTILHADO + LIDERANÇA (v1.5.0 — motor em qualquer aba)
    //
    // Desenho aprovado em 2026-12-28 (DESENHO-MOTOR-QUALQUER-ABA.md),
    // espelhando o piloto da Construção v1.7.0:
    //  - SERVIÇO: nas telas NORMAIS do jogo (sem marcador de dashboard de
    //    nenhum dos dois painéis), o motor roda aqui — rodízio, relógio e
    //    vigia — disputando a liderança entre abas: só UMA aba lidera.
    //  - PAINEL: a guia twrecruit=dashboard vira só janela/controle. Mostra o
    //    runtime ao vivo, escreve comandos e NUNCA lidera nem roda ciclos.
    //  - INERTE: na guia do painel irmão (Construção), nada roda nem aparece.
    //
    // Comunicação entre abas = localStorage (mesma origem):
    //  - RUNTIME_KEY: estado vivo (líder, último ciclo, próxima verificação,
    //    automático, contadores da sessão, log em anel de ~50 linhas e a
    //    fila de comandos do painel pro serviço).
    //  - LIDER_KEY: {aba, batimento, tela, desde} — batimento a cada 5s,
    //    expira em 15s sem renovar.
    // Configuração continua na STORAGE_KEY de sempre; runtime é separado.
    // As chaves são próprias do Recrutamento: os líderes de Construção e
    // Recrutamento são independentes e podem morar em abas diferentes.
    // ============================================================
    const MODO_PAINEL = MODO_GUIA;
    const MODO_INERTE = !MODO_GUIA && ehGuiaConstrutor();
    const MODO_SERVICO = !MODO_GUIA && !MODO_INERTE;
    const RUNTIME_KEY = 'twlab_runtime_recrutamento_' + MUNDO;
    const LIDER_KEY = 'twlab_lider_recrutamento_' + MUNDO;
    const ABA_SESSION_KEY = 'twlab_aba_recrutamento_id';
    const LIDER_BATIMENTO_MS = 5000;
    const LIDER_EXPIRA_MS = 15000;
    const COMANDO_TTL_MS = 15000; // comando de ação imediata (Recrutar agora) velho demais é ignorado

    // Id desta aba: mora no sessionStorage pra sobreviver à navegação entre
    // telas do jogo (a mesma aba retoma a liderança na hora, sem esperar expirar).
    const TAB_ID = (() => {
        try {
            let id = sessionStorage.getItem(ABA_SESSION_KEY);
            if (!id) { id = 'aba-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); sessionStorage.setItem(ABA_SESSION_KEY, id); }
            return id;
        } catch (e) { return 'aba-' + Math.random().toString(36).slice(2, 10); }
    })();

    let souLider = false;
    let liderTimer = null, servicoTimer = null, painelTimer = null;
    let ultimoSeqLogExibido = 0;
    let processandoComandos = false;

    function runtimePadrao() {
        return { versao: VERSAO, auto: !!estado.auto, lider: null, ultimoCiclo: null, proximaVerificacao: null, contadores: { ciclos: 0, recrutados: 0 }, seq: 0, log: [], comandos: [], atualizadoEm: 0 };
    }
    function lerRuntime() {
        try {
            const rt = JSON.parse(localStorage.getItem(RUNTIME_KEY) || 'null');
            if (rt && Array.isArray(rt.log) && Array.isArray(rt.comandos)) return Object.assign(runtimePadrao(), rt);
        } catch (e) {}
        return runtimePadrao();
    }
    function salvarRuntime(rt) { try { rt.atualizadoEm = Date.now(); localStorage.setItem(RUNTIME_KEY, JSON.stringify(rt)); } catch (e) {} }
    function runtimePatch(fn) { const rt = lerRuntime(); fn(rt); salvarRuntime(rt); return rt; }

    // Log compartilhado: entra no anel do runtime (quem estiver com o painel
    // aberto enxerga) e, se ESTA aba for o painel, desenha na hora.
    function registrarLogRuntime(msg, tipo) {
        const rt = lerRuntime();
        rt.seq = (rt.seq || 0) + 1;
        const entrada = { seq: rt.seq, t: Date.now(), msg, tipo: tipo || 'info' };
        rt.log.push(entrada);
        if (rt.log.length > 50) rt.log = rt.log.slice(-50);
        salvarRuntime(rt);
        return entrada;
    }

    function telaAtualDescricao() {
        const scr = new URLSearchParams(location.search).get('screen');
        return scr ? `aba do jogo (${scr})` : 'aba do jogo';
    }
    function lerLider() {
        try { const l = JSON.parse(localStorage.getItem(LIDER_KEY) || 'null'); return (l && l.aba) ? l : null; } catch (e) { return null; }
    }
    function liderVivo(l) {
        l = l || lerLider();
        return !!(l && (Date.now() - (l.batimento || 0)) <= LIDER_EXPIRA_MS);
    }
    function escreverLider(desde) {
        const l = { aba: TAB_ID, batimento: Date.now(), tela: telaAtualDescricao(), desde: desde || Date.now() };
        try { localStorage.setItem(LIDER_KEY, JSON.stringify(l)); } catch (e) {}
        runtimePatch(rt => { rt.lider = l; });
        return l;
    }

    // Comandos do painel pro serviço: fila no runtime, com id e (pros de ação
    // imediata) validade curta — comando velho não executa atrasado.
    function enviarComando(tipo, extra) {
        const cmd = Object.assign({ id: 'cmd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7), tipo, em: Date.now() }, extra || {});
        runtimePatch(rt => { rt.comandos.push(cmd); if (rt.comandos.length > 20) rt.comandos = rt.comandos.slice(-20); });
        return cmd;
    }

    // ============================================================
    // UTILIDADES
    // ============================================================
    const esperar = (ms) => new Promise(r => setTimeout(r, ms));
    const jitter = (base, pct) => base * (1 + (Math.random() * 2 - 1) * (pct || 0.15));
    function fmtNum(n) { return (Math.floor(n) || 0).toLocaleString('pt-BR'); }
    function fmtTempo(seg) {
        if (!isFinite(seg)) return '—';
        if (seg <= 0) return 'agora';
        const m = Math.ceil(seg / 60);
        if (m < 60) return `~${m} min`;
        const h = Math.floor(m / 60);
        return `~${h}h${String(m % 60).padStart(2, '0')}`;
    }
    function fmtDuracao(seg) {
        if (!seg || seg <= 0) return '—';
        const h = Math.floor(seg / 3600), m = Math.round((seg % 3600) / 60);
        return h > 0 ? `${h}h${String(m).padStart(2, '0')}` : `${m}min`;
    }
    // Log (v1.5): toda mensagem entra no anel do runtime (a aba líder escreve,
    // o painel espelha); na guia do painel, desenha na hora no log do kit.
    function log(msg, tipo) {
        const entrada = registrarLogRuntime(msg, tipo || 'info');
        if (MODO_PAINEL) { ui.log(msg, tipo || 'info'); ultimoSeqLogExibido = Math.max(ultimoSeqLogExibido, entrada.seq); }
    }

    // Extrai um objeto JS embutido no HTML (mesma técnica do Painel de Construção)
    function extrairObjeto(source, marcador) {
        const i = source.indexOf(marcador);
        if (i === -1) return null;
        const ini = source.indexOf('{', i + marcador.length);
        if (ini === -1) return null;
        let depth = 0, str = false, ch = '', esc = false;
        for (let j = ini; j < source.length; j++) {
            const c = source[j];
            if (esc) { esc = false; continue; }
            if (c === '\\' && str) { esc = true; continue; }
            if (!str && (c === '"' || c === "'")) { str = true; ch = c; continue; }
            if (str && c === ch) { str = false; continue; }
            if (!str) {
                if (c === '{') depth++;
                else if (c === '}') { depth--; if (depth === 0) { try { return JSON.parse(source.substring(ini, j + 1)); } catch (e) { return null; } } }
            }
        }
        return null;
    }

    // Página de login no lugar da tela do jogo = sessão caiu → parada segura.
    function ehPaginaLogin(html, url) {
        if (url && /screen=login|index\.php/.test(url) && !/screen=train|screen=barracks/.test(url)) return true;
        return /<input[^>]+type="password"/i.test(html || '') || /id="login"/i.test(html || '');
    }

    // ============================================================
    // LEITURA DO JOGO
    // ============================================================
    let CUSTOS = null; // { unidade: {wood, stone, iron, pop, build_time} } — config oficial do mundo

    async function carregarCustos() {
        if (CUSTOS) return CUSTOS;
        try {
            const res = await fetch('/interface.php?func=get_unit_info', { credentials: 'same-origin' });
            if (!res.ok) return null;
            const doc = new DOMParser().parseFromString(await res.text(), 'text/xml');
            const out = {};
            doc.querySelectorAll('config > *').forEach(el => {
                const g = (tag) => { const n = el.querySelector(tag); return n ? (parseFloat(n.textContent) || 0) : 0; };
                out[el.tagName] = { wood: g('wood'), stone: g('stone'), iron: g('iron'), pop: g('pop'), build_time: g('build_time') };
            });
            if (!Object.keys(out).length) return null;
            CUSTOS = out;
            return out;
        } catch (e) { return null; }
    }

    // Unidades que existem neste mundo (config oficial ∩ unidades treináveis da v1)
    function unidadesDoMundo() {
        if (!CUSTOS) return Object.keys(UNIDADES);
        return Object.keys(UNIDADES).filter(u => CUSTOS[u]);
    }

    // ============================================================
    // PERFIL DO MUNDO (v1.5.2) — get_config lido uma vez por mundo
    // (ESTUDO-MUNDOS-144-146-147.md, melhoria 2). Cache sem expiração em
    // `twlab_perfil_<mundo>`: a config do mundo não muda. A linha de log
    // sai UMA vez, quando o cache nasce; nas cargas seguintes, silêncio.
    // Falha na leitura = sem perfil, sem erro pro usuário.
    // (O Recrutamento não tem estratégias: aqui é só a linha de perfil.)
    // ============================================================
    const PERFIL_KEY = 'twlab_perfil_' + MUNDO;
    let PERFIL_MUNDO = null;
    function linhaPerfil(p) {
        const num = v => v == null ? '—' : String(v);
        const simNao = v => v == null ? '—' : (v ? 'sim' : 'não');
        const ativa = v => v == null ? '—' : (v ? 'ativa' : 'inativa');
        const ativo = v => v == null ? '—' : (v ? 'ativo' : 'inativo');
        const numero = MUNDO.replace(/\D/g, '') || MUNDO;
        return `Perfil do mundo ${numero}: velocidade ${num(p.speed)} · unidades ${num(p.unit_speed)} · produção base ${num(p.base_production)} · arqueiros: ${simNao(p.archer)} · igreja: ${ativa(p.church)} · torre de vigia: ${ativa(p.watchtower)} · saque: ${ativo(p.hauls)} · coleta: ${ativa(p.scavenging)}`;
    }
    async function carregarPerfilMundo() {
        if (PERFIL_MUNDO) return PERFIL_MUNDO;
        try {
            const salvo = JSON.parse(localStorage.getItem(PERFIL_KEY) || 'null');
            if (salvo) { PERFIL_MUNDO = salvo; return salvo; } // cache hit: silêncio
        } catch (e) {}
        try {
            const res = await fetch('/interface.php?func=get_config', { credentials: 'same-origin' });
            if (!res.ok) return null;
            const doc = new DOMParser().parseFromString(await res.text(), 'text/xml');
            const raiz = doc.querySelector('config');
            if (!raiz) return null;
            const filho = (pai, tag) => { const n = pai ? pai.querySelector(tag) : null; return n ? n.textContent.trim() : null; };
            const num = tag => { const v = parseFloat(filho(raiz, tag)); return isNaN(v) ? null : v; };
            const flag = tag => { const v = filho(raiz, tag); return v == null ? null : (v === '1' ? 1 : 0); };
            const snob = raiz.querySelector('snob');
            const goldTxt = filho(snob, 'gold');
            const perfil = {
                speed: num('speed'), unit_speed: num('unit_speed'), base_production: num('base_production'),
                archer: flag('archer'), church: flag('church'), watchtower: flag('watchtower'),
                hauls: flag('hauls'), scavenging: flag('scavenging'),
                snob_gold: goldTxt == null ? null : (goldTxt === '1' ? 1 : 0)
            };
            PERFIL_MUNDO = perfil;
            try { localStorage.setItem(PERFIL_KEY, JSON.stringify(perfil)); } catch (e) {}
            log(linhaPerfil(perfil)); // só na primeira busca: o cache acabou de nascer
            return perfil;
        } catch (e) { return null; }
    }

    async function minhasAldeias() {
        try {
            const res = await fetch('/map/village.txt', { credentials: 'same-origin' });
            const txt = await res.text();
            const meuId = window.game_data?.player?.id;
            return txt.trim().split('\n').map(l => {
                const [id, name, x, y, player, points] = l.split(',');
                return { id: parseInt(id), nome: decodeURIComponent((name || '').replace(/\+/g, ' ')), coord: `${x}|${y}`, player: parseInt(player), pontos: parseInt(points) || 0 };
            }).filter(v => v.player === meuId).sort((a, b) => a.nome.localeCompare(b.nome));
        } catch (e) { return []; }
    }

    // Casa uma linha de fila/produção com a unidade: ícone primeiro; senão o nome
    // mais específico (padrões mais longos primeiro — "Arqueiro a cavalo" antes de "Arqueiro").
    function unidadeDaLinha(row, candidatas) {
        const img = row.querySelector('img[src*="unit_"]');
        if (img) {
            const m = (img.getAttribute('src') || '').match(/unit_([a-z]+)\.png/);
            if (m && candidatas.includes(m[1])) return m[1];
        }
        const texto = row.textContent || '';
        const ordenadas = [...candidatas].sort((a, b) =>
            Math.max(...UNIDADES[b].patterns.map(p => p.length)) - Math.max(...UNIDADES[a].patterns.map(p => p.length)));
        for (const u of ordenadas) {
            if (UNIDADES[u].patterns.some(p => texto.includes(p))) return u;
        }
        return null;
    }

    // Lê a aldeia inteira numa requisição só (tela train) — herança do Recruit V12:
    // população, recursos, tropas na aldeia + produção + fila, com SALDO LÍQUIDO
    // (dispensa conta negativo). Devolve null em erro de leitura; { sessaoErro } se caiu.
    async function lerAldeia(villageId) {
        let res;
        try {
            res = await fetch(`/game.php?village=${villageId}&screen=train`, { credentials: 'same-origin' });
        } catch (e) { return null; }
        if (!res.ok) return null;
        const html = await res.text();
        if (ehPaginaLogin(html, res.url)) return { sessaoErro: true };
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const mundo = unidadesDoMundo();

        // Recursos/população/produção: o game_data embutido é o DESTA aldeia
        const gd = extrairObjeto(html, 'game_data =');
        const v = (gd && gd.village) ? gd.village : {};
        const numDoc = (id) => { const el = doc.getElementById(id); return el ? parseInt((el.textContent || '').replace(/\D/g, '')) || 0 : null; };
        const recursos = {
            wood: numDoc('wood') ?? Math.floor(v.wood || 0),
            stone: numDoc('stone') ?? Math.floor(v.stone || 0),
            iron: numDoc('iron') ?? Math.floor(v.iron || 0),
            storageMax: numDoc('storage') ?? Math.floor(v.storage_max || 0)
        };
        const prodH = {
            wood: (v.wood_prod || 0) * 3600,
            stone: (v.stone_prod || 0) * 3600,
            iron: (v.iron_prod || 0) * 3600
        };
        let popAtual = numDoc('pop_current'), popMax = numDoc('pop_max');
        if (popAtual == null) {
            const a = doc.getElementById('pop_current_label'), b = doc.getElementById('pop_max_label');
            if (a && b) { popAtual = parseInt(a.textContent) || 0; popMax = parseInt(b.textContent) || 0; }
        }
        if (popAtual == null) { popAtual = Math.floor(v.pop || 0); popMax = Math.floor(v.pop_max || 0); }

        // Tropas: zera tudo e preenche pelo saldo líquido
        const tropas = {};
        mundo.forEach(u => tropas[u] = { naAldeia: 0, emProducao: 0, naFila: 0, total: 0 });

        // Na aldeia: linhas da tabela de treino (ícone identifica a unidade;
        // a contagem é a célula numérica que o V12 lia — com busca de reserva)
        const linhas = doc.querySelectorAll('tr.row_a, tr.row_b');
        const vistas = new Set();
        linhas.forEach(row => {
            const u = unidadeDaLinha(row, mundo);
            if (!u || vistas.has(u)) return;
            vistas.add(u);
            const cells = row.querySelectorAll('td');
            let qtd = null;
            if (cells[2] && /^\s*\d+\s*$/.test(cells[2].textContent || '')) qtd = parseInt(cells[2].textContent) || 0;
            if (qtd == null) {
                for (const c of cells) {
                    const t = (c.textContent || '').trim();
                    if (/^\d+$/.test(t) && !c.querySelector('input')) { qtd = parseInt(t) || 0; break; }
                }
            }
            if (qtd != null) tropas[u].naAldeia = qtd;
        });

        // Em produção (tr.lit) e na fila (tr#trainorder_*) — com sinal (dispensa é negativo)
        const filaFimPorPredio = {}; // timestamp (ms) do fim da fila de cada prédio
        const agora = Date.now();
        const somarLinha = (row, campo) => {
            const u = unidadeDaLinha(row, mundo);
            if (!u) return;
            const m = (row.textContent || '').match(/(-?\d+)/);
            if (m) tropas[u][campo] += parseInt(m[1]) || 0;
            const et = row.querySelector('[data-endtime]');
            if (et) {
                let t = parseInt(et.getAttribute('data-endtime'), 10);
                if (t && t < 1e11) t = t * 1000;
                const predio = UNIDADES[u].predio;
                if (t > agora - 60000 && (!filaFimPorPredio[predio] || t > filaFimPorPredio[predio])) filaFimPorPredio[predio] = t;
            }
        };
        doc.querySelectorAll('tr.lit').forEach(row => somarLinha(row, 'emProducao'));
        doc.querySelectorAll('tr[id^="trainorder_"]').forEach(row => somarLinha(row, 'naFila'));
        mundo.forEach(u => { tropas[u].total = tropas[u].naAldeia + tropas[u].emProducao + tropas[u].naFila; });

        // Tempo de fila por prédio: pelo fim real (data-endtime); sem ele, estima
        // pela soma (fila × tempo base da config do mundo) — é estimativa, marcada com ~
        const filaSegPorPredio = {};
        for (const predio of ORDEM_PREDIOS) {
            if (filaFimPorPredio[predio]) filaSegPorPredio[predio] = Math.max(0, Math.round((filaFimPorPredio[predio] - agora) / 1000));
            else {
                let s = 0, tem = false;
                unidadesDoPredio(predio).forEach(u => {
                    const f = Math.max(0, (tropas[u]?.naFila || 0) + (tropas[u]?.emProducao || 0));
                    if (f > 0 && CUSTOS?.[u]) { s += f * CUSTOS[u].build_time; tem = true; }
                });
                filaSegPorPredio[predio] = tem ? Math.round(s) : 0;
            }
        }

        const info = aldeias.find(a => a.id === villageId);
        return {
            id: villageId,
            nome: info?.nome || v.name || 'Aldeia',
            coord: info?.coord || v.coord || '',
            recursos, prodH,
            popAtual: popAtual || 0, popMax: popMax || 0,
            popLivre: Math.max(0, (popMax || 0) - (popAtual || 0)),
            tropas, unidadesMundo: mundo,
            filaFimPorPredio, filaSegPorPredio
        };
    }

    // Tela de um prédio: CSRF + máximo recrutável de cada unidade (o "(N)" do jogo)
    async function telaPredio(villageId, predio) {
        let res;
        try {
            res = await fetch(`/game.php?village=${villageId}&screen=${predio}`, { credentials: 'same-origin' });
        } catch (e) { return null; }
        if (!res.ok) return null;
        const html = await res.text();
        if (ehPaginaLogin(html, res.url)) return { sessaoErro: true };
        const csrf = (html.match(/"csrf":"([a-f0-9]+)"/i) || html.match(/name="h" value="([^"]+)"/) ||
                      html.match(/[&?]h=([a-f0-9]+)/i) || [])[1] || window.game_data?.csrf || '';
        const maximos = {};
        for (const m of html.matchAll(/<a id="([a-z]+)_\d+_a"[^>]*>\((\d+)\)<\/a>/gi)) {
            maximos[m[1]] = parseInt(m[2]) || 0;
        }
        return { csrf, maximos };
    }

    // Enfileira pelo POST nativo de treino (padrão V7/V12) — nunca por clique simulado.
    async function treinar(villageId, predio, unidade, qtd, csrf) {
        if (!csrf) return { ok: false, motivo: 'CSRF não encontrado na tela do prédio' };
        try {
            const formData = new URLSearchParams();
            formData.set(unidade, String(qtd));
            formData.set('h', csrf);
            const res = await fetch(`/game.php?village=${villageId}&screen=${predio}&action=train&h=${csrf}`, {
                method: 'POST', credentials: 'same-origin',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest' },
                body: formData.toString()
            });
            const texto = await res.text();
            if (ehPaginaLogin(texto, res.url)) return { ok: false, sessaoErro: true, motivo: 'sessão caiu' };
            let json = null; try { json = JSON.parse(texto); } catch (e) {}
            if (json?.response?.success) return { ok: true };
            if (json?.response?.error) return { ok: false, motivo: json.response.error };
            if (json?.error) { const m = Array.isArray(json.error) ? json.error[0] : json.error; return { ok: false, motivo: String(m) }; }
            // Caixa de erro do próprio jogo: a recusa vem com as palavras dele
            const caixaErro = texto.match(/<div class="error[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
            if (caixaErro) {
                const motivo = caixaErro[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || 'o jogo recusou';
                return { ok: false, motivo, filaCheia: /fila|queue/i.test(motivo) };
            }
            if (/recursos insuficientes|insufficient resources/i.test(texto)) return { ok: false, motivo: 'recursos insuficientes (o jogo recusou)' };
            if (texto.includes('train_form') || texto.includes(`name="${unidade}"`)) return { ok: true }; // voltou a tela do prédio: enfileirou
            return { ok: false, motivo: 'resposta não reconhecida do jogo' };
        } catch (e) { return { ok: false, motivo: e.message }; }
    }

    // (Na v1.0/v1.1 existia aqui um recursosAoVivo() que lia os contadores do
    // topo da aldeia aberta pro vigia. Na v1.2 o painel mora na guia própria,
    // onde esses contadores não existem — o vigia lê a aldeia por requisição;
    // ver a adaptação em vigiaTick(), na seção do modo automático.)

    // ============================================================
    // INTELIGÊNCIA (separada da UI, como o recomendar() do Painel)
    // ============================================================
    function custoDe(q) {
        const c = { wood: 0, stone: 0, iron: 0 };
        for (const [u, n] of Object.entries(q || {})) {
            if (!n || !CUSTOS?.[u]) continue;
            REC.forEach(r => c[r] += CUSTOS[u][r] * n);
        }
        return c;
    }
    function popDe(q) {
        return Object.entries(q || {}).reduce((s, [u, n]) => s + (n || 0) * (CUSTOS?.[u]?.pop || 0), 0);
    }

    // Falta por unidade (alvo − saldo líquido), progresso e conclusão
    function avaliar(dados, comp) {
        const faltas = {};
        let somaAlvo = 0, somaSaldo = 0, completo = true, temAlvo = false;
        dados.unidadesMundo.forEach(u => {
            const alvo = Math.max(0, comp.alvo[u] || 0);
            const saldo = dados.tropas[u]?.total || 0;
            const falta = Math.max(0, alvo - saldo);
            faltas[u] = falta;
            if (alvo > 0) {
                temAlvo = true;
                somaAlvo += alvo; somaSaldo += Math.min(saldo, alvo);
                if (falta > 0) completo = false;
            }
        });
        return {
            faltas, temAlvo,
            completo: temAlvo && completo,
            percentual: somaAlvo > 0 ? Math.floor((somaSaldo / somaAlvo) * 100) : 0
        };
    }

    // Uma leva proporcional à falta (ponderada por população — fórmula do V12),
    // em rodadas: cada rodada distribui a população restante na proporção da falta
    // que resta e corta pelo recurso restante; as rodadas seguintes gastam a sobra.
    // Devolve { q, popUsada } sem passar de falta, população nem recurso dados.
    function levaProporcional(faltas, popDisp, dispRec) {
        const q = {};
        faltas.forEach(x => q[x.u] = 0);
        let popRest = Math.max(0, popDisp);
        const disp = { ...dispRec };
        for (let rodada = 0; rodada < 3; rodada++) {
            const rest = faltas.map(x => ({ u: x.u, falta: x.falta - q[x.u] })).filter(x => x.falta > 0);
            if (!rest.length || popRest <= 0) break;
            const W = rest.reduce((s, x) => s + x.falta * (CUSTOS[x.u]?.pop || 1), 0);
            if (W <= 0) break;
            const add = {};
            for (const x of rest) {
                const pu = CUSTOS[x.u]?.pop || 1;
                add[x.u] = Math.min(x.falta, Math.floor((popRest * (x.falta * pu / W)) / pu));
            }
            // garante ao menos 1 de cada unidade que caiba (o V12 fazia o mesmo)
            for (const x of rest) {
                if (add[x.u] > 0) continue;
                const c = CUSTOS[x.u];
                if (c && popRest >= c.pop && REC.every(r => disp[r] >= c[r])) add[x.u] = 1;
            }
            // corta pelos recursos restantes
            const custoAdd = custoDe(add);
            let f = 1;
            for (const r of REC) if (custoAdd[r] > disp[r]) f = Math.min(f, disp[r] / custoAdd[r]);
            if (f < 1) for (const u of Object.keys(add)) add[u] = Math.floor(add[u] * f);
            let somouPop = 0;
            for (const u of Object.keys(add)) { q[u] += add[u]; somouPop += add[u] * (CUSTOS[u]?.pop || 0); }
            if (somouPop <= 0) break;
            popRest -= somouPop;
            const c2 = custoDe(add);
            REC.forEach(r => disp[r] -= c2[r]);
        }
        return { q, popUsada: Math.max(0, popDisp) - popRest, dispRest: disp };
    }

    // Calcula a leva de TODOS os prédios com os cofres compartilhados da aldeia:
    // recursos acima da reserva (% do armazém) e população livre (menos a folga)
    // são os tetos; cada prédio recebe sua leva proporcional e os cofres são debitados.
    function calcularLeva(dados, comp, av) {
        const piso = {};
        REC.forEach(r => piso[r] = Math.ceil(dados.recursos.storageMax * (estado.reservaPct || 0) / 100));
        const disp = {};
        REC.forEach(r => disp[r] = Math.max(0, dados.recursos[r] - piso[r]));
        let popDisp = Math.max(0, dados.popLivre - (estado.folgaPop || 0));

        const levas = {}; // { predio: { unidade: qtd } }
        let totalUnidades = 0, cortouRecurso = false, cortouPop = false;

        for (const predio of ORDEM_PREDIOS) {
            const faltas = unidadesDoPredio(predio)
                .filter(u => dados.unidadesMundo.includes(u))
                .map(u => ({ u, falta: av.faltas[u] || 0 }))
                .filter(x => x.falta > 0);
            if (!faltas.length) continue;
            if (popDisp <= 0) { cortouPop = true; continue; }
            // quanto sairia SEM o corte de recursos (pra saber se o recurso é o gargalo)
            const semCorte = levaProporcional(faltas, popDisp, { wood: Infinity, stone: Infinity, iron: Infinity });
            const comCorte = levaProporcional(faltas, popDisp, disp);
            const qtdSem = Object.values(semCorte.q).reduce((s, n) => s + n, 0);
            const qtdCom = Object.values(comCorte.q).reduce((s, n) => s + n, 0);
            if (qtdCom < qtdSem) cortouRecurso = true;
            if (qtdCom <= 0) continue;
            levas[predio] = comCorte.q;
            totalUnidades += qtdCom;
            popDisp -= comCorte.popUsada;
            REC.forEach(r => disp[r] = comCorte.dispRest[r]);
        }
        if (av.temAlvo && !av.completo && popDisp <= 0 && totalUnidades === 0) cortouPop = true;
        return { levas, totalUnidades, piso, cortouRecurso, cortouPop };
    }

    // ETA (segundos) até os recursos cobrirem uma próxima leva de referência
    // (proporcional, limitada a 200 de população) ACIMA da reserva. Também devolve
    // os valores absolutos que o vigia local espera ver nos contadores do topo.
    function etaProximaLeva(dados, comp, av, piso) {
        const faltasTodas = dados.unidadesMundo
            .map(u => ({ u, falta: av.faltas[u] || 0 }))
            .filter(x => x.falta > 0);
        if (!faltasTodas.length) return { segundos: 0, esperaAlvo: null };
        const popRef = Math.min(Math.max(0, dados.popLivre - (estado.folgaPop || 0)), 200);
        if (popRef <= 0) return { segundos: Infinity, esperaAlvo: null };
        const ref = levaProporcional(faltasTodas, popRef, { wood: Infinity, stone: Infinity, iron: Infinity });
        const custo = custoDe(ref.q);
        let segundos = 0;
        const esperaAlvo = {};
        for (const r of REC) {
            esperaAlvo[r] = piso[r] + custo[r];
            const falta = custo[r] - Math.max(0, dados.recursos[r] - piso[r]);
            if (falta > 0) {
                if (dados.prodH[r] <= 0) segundos = Infinity;
                else if (isFinite(segundos)) segundos = Math.max(segundos, (falta / dados.prodH[r]) * 3600);
            }
        }
        return { segundos, esperaAlvo };
    }

    // ============================================================
    // CICLO DE RECRUTAMENTO (rodízio por todas as aldeias — v1.1)
    // ============================================================
    let painel = null, aldeias = [], dadosAldeia = null;
    let cicloRodando = false, timerAuto = null, vigiaTimer = null;

    // Rodízio: resumo da última leitura de cada aldeia (pra tabela do painel),
    // conjunto das aldeias que já bateram a composição nesta sessão (ficam FORA
    // do rodízio até a composição mudar ou a página recarregar) e os recursos
    // que o vigia espera ver na aldeia do despertar mais próximo pra acordar
    // o rodízio mais cedo.
    const resumoAldeias = {};          // { [aldeiaId]: { percentual, completo, semComp, vazia, popLivre, status } }
    const completasNaSessao = new Set();
    let esperaAlvos = {};              // { [aldeiaId]: { wood, stone, iron } }
    let ultimasPuladas = '';           // assinatura das puladas do último ciclo (pra não repetir o aviso)

    function aldeiaSelecionada() { return estado.aldeiaId || window.game_data?.village?.id || null; }

    async function atualizar(motivo) {
        const vid = aldeiaSelecionada();
        if (!vid) return null;
        const d = await lerAldeia(vid);
        if (!d) { if (motivo !== 'silencioso') log('Não consegui ler a tela de treino desta aldeia.', 'error'); return null; }
        if (d.sessaoErro) { desligarAuto('sessão caiu — faça login de novo'); log('A sessão caiu. Automático desligado.', 'error'); return null; }
        dadosAldeia = d;
        render();
        return d;
    }

    // Lê TODAS as aldeias (sem recrutar) pra montar a tabela do rodízio e o
    // detalhe da aldeia em foco. Usado na abertura do painel e no botão
    // "Carregar dados". Aldeia sem composição definida só ganha o status —
    // a leitura dela serve pra mostrar a população livre na tabela.
    async function carregarTodas() {
        if (!CUSTOS) await carregarCustos();
        if (!aldeias.length) aldeias = await minhasAldeias();
        for (const a of aldeias) {
            const dados = await lerAldeia(a.id);
            if (!dados) continue;
            if (dados.sessaoErro) { desligarAuto('sessão caiu — faça login de novo'); log('A sessão caiu. Automático desligado.', 'error'); return; }
            if (String(dados.id) === String(aldeiaSelecionada())) dadosAldeia = dados;
            const comp = composicaoDefinida(a.id);
            if (comp) {
                const av = avaliar(dados, comp);
                registrarResumo(dados, av, comp);
                if (av.completo) completasNaSessao.add(a.id); else completasNaSessao.delete(a.id);
            } else {
                resumoAldeias[a.id] = Object.assign({}, resumoAldeias[a.id], {
                    percentual: null, completo: false, semComp: true, vazia: false,
                    popLivre: dados.popLivre, status: 'sem composição definida'
                });
            }
        }
        render();
    }

    // Executa as levas calculadas: por prédio, lê a tela (CSRF + máximos do jogo),
    // corta a leva pelo máximo do jogo e enfileira unidade a unidade pelo POST nativo.
    async function executarLevas(dados, comp, av, leva) {
        let recrutado = 0, filaCheia = false;
        for (const predio of ORDEM_PREDIOS) {
            if (abortarCiclo) break;
            const q0 = leva.levas[predio];
            if (!q0) continue;
            const tela = await telaPredio(dados.id, predio);
            if (!tela) { log(`${dados.nome} · ${PREDIOS[predio]}: não consegui abrir a tela do prédio.`, 'error'); continue; }
            if (tela.sessaoErro) { desligarAuto('sessão caiu — faça login de novo'); break; }
            for (const [u, qtdBruta] of Object.entries(q0)) {
                if (qtdBruta <= 0) continue;
                if (abortarCiclo) break;
                const maxJogo = tela.maximos[u];
                const qtd = maxJogo == null ? 0 : Math.min(qtdBruta, maxJogo);
                if (qtd <= 0) {
                    log(`${dados.nome} · ${PREDIOS[predio]}: ${UNIDADES[u].nome} — o jogo não permite recrutar agora (máximo 0).`, 'warning');
                    continue;
                }
                if (qtd < qtdBruta) log(`${dados.nome} · ${PREDIOS[predio]}: leva de ${UNIDADES[u].nome} cortada de ${fmtNum(qtdBruta)} pra ${fmtNum(qtd)} pelo máximo do jogo.`, 'warning');
                const r = await treinar(dados.id, predio, u, qtd, tela.csrf);
                if (r.ok) {
                    recrutado += qtd;
                    estado.recrutadosSessao += qtd;
                    estado.recrutadosTotal += qtd;
                    salvar();
                    if (dados.tropas[u]) { dados.tropas[u].naFila += qtd; dados.tropas[u].total += qtd; }
                    log(`${dados.nome} · ${PREDIOS[predio]}: +${fmtNum(qtd)} ${UNIDADES[u].nome} enfileirados.`, 'success');
                } else {
                    if (r.sessaoErro) { desligarAuto('sessão caiu — faça login de novo'); return { recrutado, filaCheia }; }
                    if (r.filaCheia) filaCheia = true;
                    log(`${dados.nome} · ${PREDIOS[predio]}: ${UNIDADES[u].nome} não entrou — ${r.motivo}.`, 'error');
                }
                await esperar(jitter(450, 0.35));
            }
        }
        return { recrutado, filaCheia };
    }

    let abortarCiclo = false; // ligado pelo botão Parar/desligarAuto: o ciclo em curso para no próximo passo

    // Guarda o resumo da última avaliação de uma aldeia (linha da tabela do rodízio)
    function registrarResumo(dados, av, comp) {
        const faltaTotal = Object.values(av.faltas || {}).reduce((s, n) => s + n, 0);
        resumoAldeias[dados.id] = {
            percentual: av.temAlvo ? av.percentual : null,
            completo: !!av.completo,
            semComp: false,
            vazia: !av.temAlvo,
            popLivre: dados.popLivre,
            status: av.completo ? 'completa'
                : (!av.temAlvo ? 'composição vazia'
                : `ativa — faltam ${fmtNum(faltaTotal)}`)
        };
    }

    // Um ciclo de UMA aldeia já lida: avalia, recruta o que couber e devolve o
    // resumo (é o motor da v1, agora parametrizado pela aldeia — o rodízio chama
    // isto pra cada aldeia, com exatamente as mesmas guardas da v1.0.0).
    async function executarCicloAldeia(dados) {
        const comp = composicaoDefinida(dados.id);
        const av = avaliar(dados, comp);
        registrarResumo(dados, av, comp);
        if (av.completo) return { completo: true, recrutado: 0 };
        const leva = calcularLeva(dados, comp, av);
        if (leva.totalUnidades <= 0) {
            const motivos = [];
            if (leva.cortouPop) motivos.push('população livre acabou (ou ficou só a folga configurada)');
            if (leva.cortouRecurso) motivos.push(`recursos acima da reserva (${estado.reservaPct}% do armazém) não cobrem nenhuma leva`);
            log(`${dados.nome}: ainda falta tropa, mas a leva não saiu: ${motivos.join('; ') || 'nada recrutável agora'}.`, 'warning');
            const eta = etaProximaLeva(dados, comp, av, leva.piso);
            return { completo: false, recrutado: 0, etaSegundos: eta.segundos, esperaAlvo: eta.esperaAlvo, piso: leva.piso };
        }
        if (leva.cortouRecurso) log(`${dados.nome}: leva cortada pela reserva de ${estado.reservaPct}% do armazém — recrutando só o que passa dela.`, 'warning');
        const res = await executarLevas(dados, comp, av, leva);
        const avDepois = avaliar(dados, comp);
        registrarResumo(dados, avDepois, comp);
        if (avDepois.completo) return { completo: true, recrutado: res.recrutado };
        const eta = etaProximaLeva(dados, comp, avDepois, leva.piso);
        return {
            completo: false, recrutado: res.recrutado, filaCheia: res.filaCheia,
            etaSegundos: eta.segundos, esperaAlvo: eta.esperaAlvo,
            fimFila: fimDaFilaMaisCedo(dados)
        };
    }

    // O RODÍZIO (v1.1): percorre TODAS as aldeias da conta, na ordem da lista,
    // aplicando a cada uma a mesma lógica da v1.0.0. Regras do rodízio:
    //  - aldeia SEM composição definida é pulada (aviso resumido no log, uma vez
    //    por mudança no conjunto de puladas — não a cada ciclo);
    //  - composição definida mas toda zerada ("composição vazia") também é pulada;
    //  - aldeia que bate a composição entra em completasNaSessao e SAI do rodízio
    //    (editar a composição dela no editor devolve a aldeia pro rodízio);
    //  - erro de sessão em qualquer leitura/POST para TUDO na hora (desligarAuto).
    // Devolve o resumo do passe: quem chamou (automático) agenda o próximo pelo
    // despertar mais cedo entre as aldeias ativas.
    async function executarRodizio() {
        abortarCiclo = false;
        if (!CUSTOS) await carregarCustos();
        if (!CUSTOS) { log('Não consegui ler os custos oficiais do mundo (get_unit_info).', 'error'); return null; }
        const lista = await minhasAldeias();
        if (lista.length) aldeias = lista;
        if (!aldeias.length) { log('Não consegui listar suas aldeias (village.txt).', 'error'); return null; }

        let recrutadoTotal = 0, definidas = 0, completas = 0;
        let menorEta = Infinity, fimFilaCedo = null, algumaFilaCheia = false;
        const puladas = [], vazias = [];
        esperaAlvos = {};
        vigiaAldeiaId = null; // o vigia (v1.2) acompanha a dona do menor ETA deste passe

        for (const a of aldeias) {
            if (abortarCiclo) break;
            const comp = composicaoDefinida(a.id);
            if (!comp) {
                resumoAldeias[a.id] = Object.assign({}, resumoAldeias[a.id], {
                    percentual: null, completo: false, semComp: true, status: 'sem composição definida'
                });
                puladas.push(a.nome);
                continue;
            }
            definidas++;
            if (completasNaSessao.has(a.id)) {
                completas++;
                resumoAldeias[a.id] = Object.assign({}, resumoAldeias[a.id], { completo: true, status: 'completa' });
                continue;
            }
            const dados = await lerAldeia(a.id);
            if (!dados) { log(`${a.nome}: não consegui ler a tela de treino — pulando neste ciclo.`, 'error'); continue; }
            if (dados.sessaoErro) { desligarAuto('sessão caiu — faça login de novo'); log('A sessão caiu. Automático desligado.', 'error'); return { sessaoErro: true }; }
            if (String(dados.id) === String(aldeiaSelecionada())) dadosAldeia = dados;
            const av0 = avaliar(dados, comp);
            if (!av0.temAlvo) {
                resumoAldeias[a.id] = Object.assign({}, resumoAldeias[a.id], {
                    percentual: null, completo: false, semComp: false, vazia: true,
                    popLivre: dados.popLivre, status: 'composição vazia'
                });
                vazias.push(a.nome);
                continue;
            }
            if (av0.completo) {
                completasNaSessao.add(a.id);
                completas++;
                registrarResumo(dados, av0, comp);
                log(`${a.nome} (${a.coord}): composição completa (${av0.percentual}%). Saiu do rodízio.`, 'success');
                continue;
            }
            const info = await executarCicloAldeia(dados);
            if (info) {
                recrutadoTotal += info.recrutado || 0;
                if (info.completo) {
                    completasNaSessao.add(a.id);
                    completas++;
                    log(`${a.nome} (${a.coord}): composição completa com esta leva. Saiu do rodízio.`, 'success');
                } else {
                    if (info.filaCheia && info.fimFila) {
                        algumaFilaCheia = true;
                        if (!fimFilaCedo || info.fimFila < fimFilaCedo) fimFilaCedo = info.fimFila;
                    }
                    if (isFinite(info.etaSegundos) && info.etaSegundos > 0) {
                        if (info.etaSegundos < menorEta) { menorEta = info.etaSegundos; vigiaAldeiaId = a.id; }
                        if (info.esperaAlvo) esperaAlvos[a.id] = info.esperaAlvo;
                    } else if (info.etaSegundos === 0) menorEta = 0;
                }
            }
            render();
            await esperar(jitter(600, 0.4));
        }

        // Aviso das puladas só quando o conjunto muda (não repetir a cada ciclo)
        const chavePuladas = puladas.join('|') + '#' + vazias.join('|');
        if (chavePuladas && chavePuladas !== ultimasPuladas) {
            if (puladas.length) log(`Fora do rodízio, sem composição definida: ${puladas.join(', ')}. Defina a composição de uma aldeia pelo foco + "Composição" pra ela entrar.`, 'warning');
            if (vazias.length) log(`Fora do rodízio, com a composição toda zerada: ${vazias.join(', ')}.`, 'warning');
        }
        ultimasPuladas = chavePuladas;

        estado.ciclos++;
        salvar();
        render();
        if (definidas === 0) {
            log('Nenhuma aldeia tem composição definida — o rodízio não tem o que fazer.', 'warning');
            return { semComposicao: true, recrutado: 0 };
        }
        return {
            recrutado: recrutadoTotal,
            todasCompletas: (definidas - completas) <= 0,
            etaSegundos: menorEta, fimFila: fimFilaCedo, filaCheia: algumaFilaCheia
        };
    }

    function fimDaFilaMaisCedo(dados) {
        const fins = Object.values(dados.filaFimPorPredio || {}).filter(Boolean);
        return fins.length ? Math.min(...fins) : null;
    }

    // ============================================================
    // MODO AUTOMÁTICO (agendamento pelo relógio + vigia, espelho do Painel)
    // ============================================================
    function agendarAuto(info) {
        if (!estado.auto) return;
        let delay, modo;
        if (info && info.todasCompletas) return; // o cicloAuto já desligou
        if (info && info.recrutado > 0) { delay = 6000; modo = 'conferir as filas'; }
        else if (info && info.filaCheia && info.fimFila) { delay = info.fimFila - Date.now() + 4000; modo = 'relógio da fila'; }
        else if (info && isFinite(info.etaSegundos) && info.etaSegundos > 0) {
            // info.etaSegundos já é o MENOR ETA entre as aldeias ativas do rodízio:
            // o despertador é o mais cedo de todas (e o vigia acompanha justamente
            // essa aldeia, lendo os recursos dela por requisição a cada 20s).
            delay = info.etaSegundos * 1000 + 5000; modo = 'relógio dos recursos';
        } else {
            delay = Math.max(15, estado.intervaloSeg) * 1000 * (0.7 + Math.random() * 0.6); modo = 'intervalo base';
        }
        delay = Math.max(10000, Math.min(delay * (1 + Math.random() * 0.08), 15 * 60 * 1000));
        const em = Date.now() + delay;
        const quando = new Date(em).toLocaleTimeString('pt-BR');
        runtimePatch(rt => { rt.proximaVerificacao = { em, quando, modo }; rt.auto = true; });
        ui.updateStat('twrec-stat-prox', quando);
        const el = document.getElementById('twrec-prox');
        if (el) el.textContent = `Próxima verificação: ${quando} (${modo})`;
        if (modo !== 'intervalo base') log(`Próxima verificação às ${quando} (${modo}).`);
        timerAuto = setTimeout(cicloAuto, delay);
    }

    // Um passe completo do rodízio (ler → avaliar → recrutar), com a trava de
    // um ciclo por vez de sempre. Registra o passe no runtime (último ciclo e
    // contadores espelhados do estado) pra o painel mostrar sem rodar nada.
    async function executarCiclo() {
        if (cicloRodando) return null;
        cicloRodando = true;
        runtimePatch(rt => { rt.ultimoCiclo = Date.now(); });
        let info = null;
        try { info = await executarRodizio(); }
        catch (e) { log('Erro no ciclo automático: ' + e.message, 'error'); }
        cicloRodando = false;
        runtimePatch(rt => { rt.contadores.ciclos = estado.ciclos || 0; rt.contadores.recrutados = estado.recrutadosSessao || 0; });
        return info;
    }
    // Paradas que encerram o automático depois de um passe (as de sempre:
    // nada definido pra recrutar, ou tudo completo). Devolve true se desligou.
    function aposCicloDesliga(info) {
        if (info && info.semComposicao && estado.auto) { desligarAuto('nenhuma aldeia com composição definida'); return true; }
        if (info && info.todasCompletas && estado.auto) { desligarAuto('todas as composições completas'); return true; }
        return false;
    }
    async function cicloAuto() {
        if (!estado.auto) return;
        if (MODO_SERVICO && !souLider) return; // só a aba líder roda ciclo
        if (cicloRodando) { agendarAuto(null); return; }
        const info = await executarCiclo();
        if (!info) return;
        if (aposCicloDesliga(info)) return;
        agendarAuto(info);
    }
    // Forçar verificação (comando do painel — o "Recrutar agora"): um passe
    // agora; se o automático estiver ligado, reagenda a partir dele; se
    // estiver desligado, é só o passe.
    async function executarForcar() {
        if (cicloRodando) return;
        const info = await executarCiclo();
        if (!info) return;
        if (aposCicloDesliga(info)) return;
        if (estado.auto) agendarAuto(info);
        else runtimePatch(rt => { rt.proximaVerificacao = null; });
    }

    // Vigia (20s) — ADAPTADO NA v1.2. A FUNÇÃO é a mesma de sempre: acordar o
    // rodízio antes do despertador quando os recursos da leva em espera
    // completarem (ex.: coleta que voltou). O que mudou foi a FONTE DE LEITURA:
    // na v1.0/v1.1 o painel flutuava sobre a tela do jogo e o vigia lia os
    // contadores do topo da aldeia aberta, sem requisição; na guia própria
    // esses contadores NÃO existem. Agora, a cada 20s, o vigia faz UMA leitura
    // leve (a mesma tela train do lerAldeia) só da aldeia com o despertar mais
    // próximo — a dona do menor ETA do último passe, registrada em
    // vigiaAldeiaId — e compara os recursos dela com o alvo em esperaAlvos.
    // As demais aldeias seguem acordando pelo relógio (agendarAuto).
    let vigiaAldeiaId = null;  // aldeia do despertar mais próximo (alvo do vigia)
    let vigiaEmCurso = false;  // trava: uma leitura leve por vez

    async function vigiaTick() {
        if (!estado.auto || vigiaEmCurso) return;
        if (MODO_SERVICO && !souLider) return; // vigia é da aba líder
        const vid = vigiaAldeiaId;
        if (vid == null) return;
        const alvo = esperaAlvos[vid];
        if (!alvo) return;
        vigiaEmCurso = true;
        try {
            const dados = await lerAldeia(vid);
            if (!estado.auto) return; // desligou no meio da leitura: não acorda nada
            if (!dados) return;       // leitura falhou: o relógio resolve no horário marcado
            if (dados.sessaoErro) { desligarAuto('sessão caiu — faça login de novo'); log('A sessão caiu. Automático desligado.', 'error'); return; }
            if (REC.every(r => dados.recursos[r] >= (alvo[r] || 0))) {
                log('Recursos completaram antes do previsto — verificando agora.', 'success');
                delete esperaAlvos[vid];
                vigiaAldeiaId = null;
                if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
                cicloAuto();
            }
        } finally { vigiaEmCurso = false; }
    }
    function iniciarVigia() { if (!vigiaTimer) vigiaTimer = setInterval(vigiaTick, 20000); }
    function pararVigia() { if (vigiaTimer) { clearInterval(vigiaTimer); vigiaTimer = null; } esperaAlvos = {}; vigiaAldeiaId = null; }

    // Ligar/desligar cientes do modo (v1.5):
    //  - no PAINEL, viram comando pro serviço (+ estado salvo, que é a fonte
    //    que o serviço sincroniza); o painel não tem timer nenhum pra mexer.
    //  - no SERVIÇO líder, aplicam na hora; no serviço não-líder, só salvam —
    //    quem aplica é a aba líder, via comando/sincronização.
    function ligarAuto() {
        estado.auto = true; salvar();
        runtimePatch(rt => { rt.auto = true; });
        pintarBotaoAuto();
        atualizarRotuloBotao();
        if (MODO_PAINEL) {
            enviarComando('ligar');
            if (liderVivo()) log('Automático ligado pelo painel — o motor roda na aba do jogo.', 'success');
            else log('Automático ligado, mas parado — nenhuma aba do jogo aberta. Abra uma tela do jogo pra o motor assumir.', 'warning');
            atualizarStatusMotor();
            return;
        }
        log('Automático ligado — rodízio por todas as aldeias com composição definida, leva proporcional, reserva respeitada.', 'success');
        if (souLider) { iniciarVigia(); cicloAuto(); }
    }
    function desligarAuto(motivo) {
        const estava = estado.auto;
        estado.auto = false; salvar();
        runtimePatch(rt => { rt.auto = false; rt.proximaVerificacao = null; });
        if (MODO_PAINEL) {
            enviarComando('desligar', { motivo: motivo || null });
            pintarBotaoAuto();
            if (estava && motivo) log('Automático desligado: ' + motivo, 'warning');
            atualizarStatusMotor();
            return;
        }
        abortarCiclo = true; // se um ciclo estiver no meio, ele para no próximo passo
        pararVigia();
        if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
        pintarBotaoAuto();
        atualizarRotuloBotao();
        ui.updateStat('twrec-stat-prox', '—');
        const el = document.getElementById('twrec-prox');
        if (el) el.textContent = '';
        if (estava && motivo) log('Automático desligado: ' + motivo, 'warning');
    }
    function pintarBotaoAuto() {
        const btn = document.getElementById('twrec-btn-auto');
        if (!btn) return;
        btn.textContent = estado.auto ? 'Parar automático' : 'Ativar automático';
        btn.className = 'twrec-btn ' + (estado.auto ? 'twrec-btn-danger' : 'twrec-btn-primary');
    }

    // Sinal discreto (decisão aprovada): o próprio botão lançador ganha
    // "· rodando" quando o automático está ligado E há uma aba líder viva,
    // e a pílula do interruptor mostra ON/OFF pelo estado do automático.
    // Nada de painel novo nem texto extra na tela do jogo.
    function atualizarRotuloBotao() {
        const rotulo = document.getElementById('twrec-float-label');
        if (!rotulo) return;
        const txt = (estado.auto && liderVivo()) ? `Recrutamento · v${VERSAO} · rodando` : `Recrutamento · v${VERSAO}`;
        if (rotulo.textContent !== txt) rotulo.textContent = txt;
        const interruptor = document.getElementById('twrec-float-switch');
        if (interruptor) {
            const onTxt = estado.auto ? 'ON' : 'OFF';
            if (interruptor.textContent !== onTxt) interruptor.textContent = onTxt;
            interruptor.style.background = estado.auto ? 'var(--twui-green)' : 'transparent';
            interruptor.style.color = estado.auto ? '#101510' : 'var(--twui-text-dim)';
            interruptor.style.borderColor = estado.auto ? 'transparent' : 'var(--twui-border)';
        }
    }

    // ============================================================
    // SERVIÇO DE FUNDO (v1.5) — comandos, sincronização e liderança
    // (espelho do piloto da Construção v1.7, com as chaves do Recrutamento)
    // ============================================================
    async function tratarComando(cmd) {
        const expirado = cmd.expiraEm && Date.now() > cmd.expiraEm;
        if (cmd.tipo === 'ligar') {
            if (!estado.auto) { estado.auto = true; salvar(); runtimePatch(rt => { rt.auto = true; }); log('Automático ligado pelo painel.', 'success'); iniciarVigia(); cicloAuto(); }
            else if (!timerAuto && !cicloRodando) { iniciarVigia(); cicloAuto(); }
        } else if (cmd.tipo === 'desligar') {
            if (estado.auto) desligarAuto(cmd.motivo || 'desligado pelo painel');
            else runtimePatch(rt => { rt.auto = false; rt.proximaVerificacao = null; });
        } else if (cmd.tipo === 'forcar') {
            if (expirado) { log('Comando de recrutamento chegou velho demais — ignorado.', 'warning'); return; }
            if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
            executarForcar();
        } else if (cmd.tipo === 'config') {
            carregar(); // painel mexeu na configuração: relê da chave de sempre
            if (cmd.aldeiaId != null) {
                // Composição daquela aldeia mudou no editor: se ela estava
                // completa nesta sessão, volta a ser avaliada no rodízio —
                // o mesmo efeito que editar tinha quando era um contexto só.
                completasNaSessao.delete(cmd.aldeiaId);
                completasNaSessao.delete(String(cmd.aldeiaId));
                completasNaSessao.delete(Number(cmd.aldeiaId));
            }
        }
    }
    async function processarComandos() {
        if (!souLider || processandoComandos) return;
        const rt = lerRuntime();
        if (!rt.comandos.length) return;
        const cmds = rt.comandos;
        runtimePatch(r => { r.comandos = []; });
        processandoComandos = true;
        try { for (const cmd of cmds) { try { await tratarComando(cmd); } catch (e) {} } }
        finally { processandoComandos = false; }
    }
    // O estado salvo é a fonte da verdade do liga/desliga: se o painel (ou
    // outra guia) mudou estado.auto na chave de configuração, a líder adota.
    // Caso especial: se a chave SUMIU, foi o Reset do painel — a líder volta
    // pros padrões em memória em vez de ressalvar a configuração apagada.
    function sincronizarAutoComStorage() {
        if (!souLider) return;
        let bruto = null;
        try { bruto = localStorage.getItem(STORAGE_KEY); } catch (e) {}
        if (bruto === null) {
            const jaPadrao = !estado.auto && !Object.keys(estado.composicoes || {}).length && (estado.recrutadosTotal || 0) === 0;
            if (!jaPadrao) {
                estado = estadoInicial();
                completasNaSessao.clear();
                pararVigia();
                if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
                runtimePatch(rt => { rt.auto = false; rt.proximaVerificacao = null; });
                log('Configurações resetadas pelo painel — voltei pros padrões.', 'warning');
            }
            return;
        }
        const antes = estado.auto;
        carregar();
        if (estado.auto === antes) return;
        if (estado.auto) { runtimePatch(rt => { rt.auto = true; }); log('Automático ligado — retomando.', 'success'); iniciarVigia(); cicloAuto(); }
        else desligarAuto('desligado em outra guia');
    }
    function retomarPosAssumir() {
        if (!estado.auto) { runtimePatch(rt => { rt.auto = false; }); return; }
        runtimePatch(rt => { rt.auto = true; });
        iniciarVigia();
        const prox = lerRuntime().proximaVerificacao;
        if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
        if (prox && prox.em > Date.now() + 1000) {
            // Relógio salvo ainda no futuro: agenda só o restante.
            timerAuto = setTimeout(cicloAuto, prox.em - Date.now());
            log(`Retomando: próxima verificação às ${prox.quando} (${prox.modo}).`);
        } else {
            // Vencida (ou inexistente): roda em segundos.
            const em = Date.now() + 2000;
            runtimePatch(rt => { rt.proximaVerificacao = { em, quando: new Date(em).toLocaleTimeString('pt-BR'), modo: 'retomada' }; });
            timerAuto = setTimeout(cicloAuto, 2000);
        }
    }
    function tentarAssumir() {
        const atual = lerLider();
        if (atual && atual.aba !== TAB_ID && liderVivo(atual)) { souLider = false; return false; }
        const jaEraMeu = !!(atual && atual.aba === TAB_ID);
        escreverLider(jaEraMeu ? atual.desde : Date.now());
        if (!souLider) {
            souLider = true;
            log('Motor assumido por esta aba');
            if (window.__twlabOrigemRecrutamento === 'cache') log('Aviso: não consegui buscar a versão nova na Cloudflare — rodando da cópia local guardada (pode não ser a mais nova).', 'warning');
            else if (window.__twlabOrigemRecrutamento === 'cloudflare') log('Versão carregada da Cloudflare (fonte principal).');
            retomarPosAssumir();
        }
        return true;
    }
    function batimentoLider() {
        if (souLider) {
            const atual = lerLider();
            if (!atual || atual.aba !== TAB_ID) {
                // Outra aba assumiu (esta ficou congelada além da expiração):
                // desce em silêncio e para tudo que é de líder.
                souLider = false;
                pararVigia();
                if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
                return;
            }
            escreverLider(atual.desde);
        } else {
            tentarAssumir();
        }
    }
    function checarRelogioAoVoltar() {
        if (!souLider || !estado.auto || cicloRodando) return;
        const prox = lerRuntime().proximaVerificacao;
        if (prox && prox.em <= Date.now()) {
            if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
            cicloAuto();
        }
    }
    function iniciarServico() {
        if (estado.aldeiaId == null) {
            const vid = window.game_data?.village?.id || null;
            if (vid) { estado.aldeiaId = vid; salvar(); }
        }
        carregarPerfilMundo(); // v1.5.2: perfil do mundo (loga uma vez, quando o cache nasce)
        tentarAssumir();
        liderTimer = setInterval(batimentoLider, LIDER_BATIMENTO_MS);
        servicoTimer = setInterval(() => {
            if (!souLider) carregar(); // aba não-líder: rótulo/interruptor sempre com o estado fresco
            atualizarRotuloBotao();
            if (souLider) { processarComandos(); sincronizarAutoComStorage(); }
        }, 2000);
        if (typeof window.addEventListener === 'function') {
            window.addEventListener('storage', (e) => {
                if (e && (e.key === RUNTIME_KEY || e.key === STORAGE_KEY)) {
                    if (souLider) { processarComandos(); sincronizarAutoComStorage(); }
                    atualizarRotuloBotao();
                }
            });
            window.addEventListener('focus', checarRelogioAoVoltar);
            window.addEventListener('beforeunload', () => {
                if (souLider) { try { localStorage.removeItem(LIDER_KEY); } catch (e) {} runtimePatch(rt => { rt.lider = null; }); }
            });
        }
        if (typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', () => { if (!document.hidden) checarRelogioAoVoltar(); });
    }

    // ============================================================
    // PAINEL (v1.5) — status ao vivo do runtime + espelho do log
    // ============================================================
    function atualizarStatusMotor() {
        if (!MODO_PAINEL) return;
        const lider = lerLider();
        const vivo = liderVivo(lider);
        const rt = lerRuntime();
        ui.updateStat('twrec-stat-motor', vivo ? `Rodando — ${lider.tela}` : 'Parado — nenhuma aba do jogo aberta');
        const prox = rt.proximaVerificacao;
        ui.updateStat('twrec-stat-prox', (vivo && prox) ? prox.quando : '—');
        const proxEl = document.getElementById('twrec-prox');
        if (proxEl) proxEl.textContent = (vivo && prox) ? `Próxima verificação: ${prox.quando} (${prox.modo}) — na aba do jogo` : (vivo ? '' : 'Motor parado: nenhuma aba do jogo aberta.');
    }
    function espelharLogRuntime() {
        const rt = lerRuntime();
        for (const entrada of rt.log) {
            if (entrada.seq > ultimoSeqLogExibido) { ui.log(entrada.msg, entrada.tipo); ultimoSeqLogExibido = entrada.seq; }
        }
    }
    function iniciarRefreshPainel() {
        if (painelTimer) return;
        painelTimer = setInterval(() => {
            const antes = estado.auto;
            carregar();
            if (estado.auto !== antes) pintarBotaoAuto();
            if (painel) renderStatsGerais();
            atualizarStatusMotor();
            espelharLogRuntime();
        }, 2000);
        if (typeof window.addEventListener === 'function') window.addEventListener('storage', (e) => {
            if (e && (e.key === RUNTIME_KEY || e.key === LIDER_KEY)) { atualizarStatusMotor(); espelharLogRuntime(); }
        });
    }

    // ============================================================
    // GUIA DO PAINEL (v1.2) — lançador nas telas do jogo + dashboard na guia
    //
    // Nas telas do jogo, o carregador injeta só o botão "Recrutamento"
    // (floatBtn do kit, padrão visual do UI Kit, sem emoji). Na guia do
    // painel (URL com o marcador — ver MODO GUIA), o dashboard é montado no
    // MODO NATIVO do kit: renderApp() apaga o document.body e os componentes
    // (header, configBar, statsStrip, toolbar, mainLayout com log lateral)
    // ocupam a tela cheia — era pra isso que o renderApp existia (é o padrão
    // dashboard do V12). A folha de adaptação do painel flutuante da v1.0/v1.1
    // (posição fixa, arrastar, log embaixo) SUMIU: sobra só o mínimo que o CSS
    // nativo do kit não cobre — respiro do conteúdo e a grade do editor.
    // ============================================================
    function injetarEstilosDashboard() {
        if (document.getElementById('twrec-dash-style')) return;
        const st = document.createElement('style');
        st.id = 'twrec-dash-style';
        st.textContent = `
            #twrec-content { padding: 12px 16px; }
            .twrec-editor-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 6px; margin: 6px 0 10px; }
            .twrec-editor-item { display: flex; align-items: center; gap: 6px; background: var(--twui-bg-card); border: 1px solid var(--twui-border); border-radius: 6px; padding: 5px 8px; font-size: 11px; }
            .twrec-editor-item img { width: 18px; height: 18px; }
            .twrec-editor-item input { width: 74px; margin-left: auto; background: var(--twui-bg); border: 1px solid var(--twui-border); color: var(--twui-text); border-radius: 4px; padding: 3px 5px; text-align: center; font-size: 11px; }
        `;
        document.head.appendChild(st);
    }

    // Modo jogo: só o botão lançador. Um clique abre (ou foca) a guia do
    // painel — window.open com nome fixo reaproveita a mesma guia.
    function montarBotaoLancador() {
        ui.injectStyles();
        // Botão dividido (decisão aprovada): o texto abre o painel; a
        // pílula ON/OFF na ponta é um interruptor que liga/desliga o
        // automático SEM abrir o painel (clique nela não propaga).
        ui.floatBtn(`<span id="twrec-float-label">Recrutamento · v${VERSAO}</span><span id="twrec-float-switch" title="Ligar/desligar o automático" style="display:inline-block;margin-left:7px;padding:1px 8px;border-radius:999px;font-size:10px;font-weight:bold;letter-spacing:.5px;cursor:pointer;border:1px solid var(--twui-border);background:transparent;color:var(--twui-text-dim);">OFF</span>`, () => {
            const vid = window.game_data?.village?.id || estado.aldeiaId || null;
            window.open(urlPainel(location.href, vid), 'TWLabRecrutamento');
        });
        const interruptor = document.getElementById('twrec-float-switch');
        if (interruptor) interruptor.addEventListener('click', alternarAutoPeloInterruptor);
        atualizarRotuloBotao();
    }
    // Interruptor do botão: relê a configuração (o estado desta aba pode
    // estar velho se ela não é a líder), manda o comando pro runtime e,
    // se esta aba é a líder, processa na hora; senão a líder processa
    // pelo evento storage / ciclo de 2s — mesmo caminho dos comandos
    // do painel. Ligar sem líder viva: esta aba assume na próxima
    // eleição (batimento de 5s) e o comando é processado em seguida.
    function alternarAutoPeloInterruptor(ev) {
        if (ev) { ev.stopPropagation(); ev.preventDefault(); }
        carregar();
        enviarComando(estado.auto ? 'desligar' : 'ligar');
        if (souLider) processarComandos();
        atualizarRotuloBotao();
    }

    // Modo guia: o dashboard completo, no modo nativo do kit.
    function montarDashboard() {
        if (painel) return;
        ui.injectStyles();
        ui.renderApp(); // apaga o body da tela do jogo e cria o #twrec-app em tela cheia
        painel = ui.app();
        injetarEstilosDashboard();
        document.title = `Recrutamento Automático · v${VERSAO} · ${MUNDO}`;

        ui.header('TW Lab — Recrutamento Automático', `v${VERSAO} · ${MUNDO}`);

        ui.configBar([
            { label: 'Aldeia (foco)', id: 'twrec-cfg-aldeia', type: 'select', value: aldeiaSelecionada(), options: aldeias.map(a => ({ value: a.id, label: `${a.nome} (${a.coord})` })) },
            { label: 'Reserva', id: 'twrec-cfg-reserva', type: 'number', value: estado.reservaPct, min: 0, max: 90, step: 1, unit: '% do armazém' },
            { label: 'Folga de população', id: 'twrec-cfg-folga', type: 'number', value: estado.folgaPop, min: 0, step: 1, unit: 'pop' },
            { label: 'Verificar a cada', id: 'twrec-cfg-intervalo', type: 'number', value: estado.intervaloSeg, min: 15, max: 600, step: 5, unit: 's (base)' }
        ], (id, val) => {
            if (id === 'twrec-cfg-aldeia') {
                estado.aldeiaId = parseInt(val) || null; salvar(); enviarComando('config');
                log('Foco trocado — é a aldeia mostrada no detalhe e editada em "Composição" (o rodízio cobre todas). Lendo os dados dela...');
                if (estado.editorAberto) renderEditor();
                atualizar();
            } else if (id === 'twrec-cfg-reserva') {
                estado.reservaPct = Math.max(0, Math.min(95, Math.round(val) || 0)); salvar(); enviarComando('config');
                log(`Reserva ajustada pra ${estado.reservaPct}% do armazém (por recurso).`);
                render();
            } else if (id === 'twrec-cfg-folga') {
                estado.folgaPop = Math.max(0, Math.round(val) || 0); salvar(); enviarComando('config');
                log(`Folga de população: ${fmtNum(estado.folgaPop)}.`);
                render();
            } else if (id === 'twrec-cfg-intervalo') {
                estado.intervaloSeg = Math.max(15, Math.min(600, Math.round(val) || 60)); salvar(); enviarComando('config');
            }
        });

        ui.statsStrip([
            { title: 'Aldeias no rodízio', items: [{ icon: '', id: 'twrec-stat-aldeias' }] },
            { title: 'Progresso geral (média)', items: [{ icon: '', id: 'twrec-stat-prog' }] },
            { title: 'Recrutados (sessão / total)', items: [{ icon: '', id: 'twrec-stat-sessao' }, { icon: '/', id: 'twrec-stat-total' }] },
            { title: 'Motor', items: [{ icon: '', id: 'twrec-stat-motor' }] },
            { title: 'Próxima verificação', items: [{ icon: '', id: 'twrec-stat-prox' }] }
        ]);

        ui.toolbar(
            ui.btnHTML('twrec-btn-carregar', 'Carregar dados', 'warning') +
            ui.btnHTML('twrec-btn-auto', 'Ativar automático', 'primary') +
            ui.btnHTML('twrec-btn-uma-vez', 'Recrutar agora', 'ghost') +
            ui.btnHTML('twrec-btn-comp', 'Composição', 'ghost') +
            ui.btnHTML('twrec-btn-reset', 'Reset', 'danger'),
            `<span id="twrec-prox" style="font-size:11px;"></span>`
        );

        ui.mainLayout(`
            <div id="twrec-resumo" style="font-size:12px;margin-bottom:10px;">Carregando...</div>
            <div style="font-weight:700;font-size:12px;margin:6px 0 4px;">Rodízio — todas as aldeias</div>
            <div style="overflow-x:auto;margin-bottom:12px;">
                ${ui.tableHTML(['Aldeia', 'Composição', 'Pop livre', 'Progresso', 'Status'], 'twrec-tbody-rodizio')}
            </div>
            <div id="twrec-editor" style="display:${estado.editorAberto ? 'block' : 'none'};margin-bottom:12px;"></div>
            <div style="font-weight:700;font-size:12px;margin:6px 0 4px;">Detalhe da aldeia em foco</div>
            <div style="overflow-x:auto;">
                ${ui.tableHTML(['Unidade', 'Saldo líquido', 'Alvo', 'Falta', 'Progresso'], 'twrec-tbody')}
            </div>`,
            'Registro de atividades'
        );

        // Eventos
        document.getElementById('twrec-btn-carregar').addEventListener('click', async (e) => {
            ui.btnLoading('twrec-btn-carregar', 'Lendo...');
            await carregarTodas();
            ui.btnRestore('twrec-btn-carregar', 'Carregar dados');
        });
        document.getElementById('twrec-btn-auto').addEventListener('click', () => {
            if (estado.auto) desligarAuto('parado por você');
            else ligarAuto();
        });
        // "Recrutar agora" (v1.5): no painel, NÃO roda o rodízio aqui — vira
        // comando 'forcar' (com validade curta) pra aba líder do jogo, que é
        // quem executa o passe. Sem aba do jogo viva, nem enfileira.
        document.getElementById('twrec-btn-uma-vez').addEventListener('click', () => {
            if (!liderVivo()) { log('Nenhuma aba do jogo aberta — o comando de recrutar não foi enviado. Abra uma tela do jogo pra o motor rodar.', 'warning'); return; }
            enviarComando('forcar', { expiraEm: Date.now() + COMANDO_TTL_MS });
            log('Comando enviado: recrutar agora (executa a aba do jogo).');
        });
        document.getElementById('twrec-btn-comp').addEventListener('click', () => {
            estado.editorAberto = !estado.editorAberto; salvar();
            const ed = document.getElementById('twrec-editor');
            if (ed) ed.style.display = estado.editorAberto ? 'block' : 'none';
            if (estado.editorAberto) renderEditor();
        });
        document.getElementById('twrec-btn-reset').addEventListener('click', () => {
            if (!confirm('Resetar TODAS as configurações do Recrutamento Automático neste mundo? A página será recarregada.')) return;
            desligarAuto();
            localStorage.removeItem(STORAGE_KEY);
            location.reload();
        });

        pintarBotaoAuto();
        atualizarStatusMotor();
    }

    // ============================================================
    // RENDER (estatísticas gerais + tabela do rodízio + detalhe do foco)
    // ============================================================
    function renderStatsGerais() {
        let definidas = 0, completas = 0, somaPct = 0, comPct = 0;
        for (const a of aldeias) {
            if (!composicaoDefinida(a.id)) continue;
            definidas++;
            const r = resumoAldeias[a.id];
            if (r && r.completo) completas++;
            if (r && r.percentual != null) { somaPct += r.percentual; comPct++; }
        }
        ui.updateStat('twrec-stat-aldeias', aldeias.length
            ? `${definidas - completas} ativas · ${completas} completas · ${aldeias.length} no total`
            : '—');
        ui.updateStat('twrec-stat-prog', comPct ? Math.floor(somaPct / comPct) + '%' : '—');
        ui.updateStat('twrec-stat-sessao', estado.recrutadosSessao);
        ui.updateStat('twrec-stat-total', estado.recrutadosTotal);
    }

    function renderRodizio() {
        const tbody = document.getElementById('twrec-tbody-rodizio');
        if (!tbody) return;
        if (!aldeias.length) {
            tbody.innerHTML = ui.emptyRowHTML('', 'Nenhuma aldeia encontrada', 'Confira se você está logado', 5);
            return;
        }
        const foco = aldeiaSelecionada();
        let html = '';
        for (const a of aldeias) {
            const comp = composicaoDefinida(a.id);
            const r = resumoAldeias[a.id];
            const nomeComp = comp
                ? (comp.preset === 'personalizado' ? 'Personalizado' : (PRESETS[comp.preset]?.nome || 'Personalizado'))
                : '—';
            const pct = (comp && r && r.percentual != null) ? r.percentual : null;
            const status = (r && r.status) || (comp ? 'aguardando leitura' : 'sem composição definida');
            html += `<tr>
                <td><span class="twrec-village-name">${a.nome}</span> <span style="color:var(--twui-text-dim);font-size:10px;">(${a.coord})</span>${String(a.id) === String(foco) ? ' <span style="font-size:10px;color:var(--twui-green);">foco</span>' : ''}</td>
                <td>${nomeComp}</td>
                <td>${r && r.popLivre != null ? fmtNum(r.popLivre) : '—'}</td>
                <td>${pct != null ? `<div class="twrec-fill-bar"><div class="twrec-fill-inner" style="width:${pct}%;background:var(--twui-green);"></div></div><span style="font-size:10px;">${pct}%</span>` : '—'}</td>
                <td>${status}</td>
            </tr>`;
        }
        tbody.innerHTML = html;
    }

    function render() {
        if (!painel) return;
        renderStatsGerais();
        renderRodizio();
        const vid = aldeiaSelecionada();
        const resumo = document.getElementById('twrec-resumo');
        const tbody = document.getElementById('twrec-tbody');
        if (!dadosAldeia || String(dadosAldeia.id) !== String(vid)) {
            if (resumo) resumo.innerHTML = 'Sem dados da aldeia em foco ainda — clique em <b>Carregar dados</b>.';
            if (tbody) tbody.innerHTML = ui.emptyRowHTML('', 'Nenhum dado carregado', 'Carregue os dados das aldeias', 5);
            return;
        }
        const d = dadosAldeia;
        const definida = composicaoDefinida(vid);
        const comp = definida || { preset: 'personalizado', alvo: {} };
        const av = avaliar(d, comp);

        const pisoTxt = REC.map(r => `${REC_NOME[r]} ≥ ${fmtNum(Math.ceil(d.recursos.storageMax * (estado.reservaPct || 0) / 100))}`).join(' · ');
        if (resumo) resumo.innerHTML =
            `<b>${d.nome}</b> <span style="opacity:.7">(${d.coord})</span> — ` +
            `Madeira <b>${fmtNum(d.recursos.wood)}</b> · Argila <b>${fmtNum(d.recursos.stone)}</b> · Ferro <b>${fmtNum(d.recursos.iron)}</b> · ` +
            `Armazém <b>${fmtNum(d.recursos.storageMax)}</b> · Pop <b>${fmtNum(d.popAtual)}/${fmtNum(d.popMax)}</b><br>` +
            `<span style="opacity:.75">Reserva de ${estado.reservaPct}% intocável: ${pisoTxt}. ` +
            (!definida ? 'Esta aldeia está <b>fora do rodízio</b> (sem composição definida) — abra "Composição" pra definir a dela.'
                : av.completo ? '<b>Composição completa.</b>'
                : av.temAlvo ? `Progresso: <b>${av.percentual}%</b> da composição.`
                : 'Composição toda zerada — esta aldeia está fora do rodízio.') + '</span>';

        let html = '';
        for (const predio of ORDEM_PREDIOS) {
            const units = unidadesDoPredio(predio).filter(u => d.unidadesMundo.includes(u));
            if (!units.length) continue;
            const filaSeg = d.filaSegPorPredio[predio] || 0;
            const unidadesFalta = units.reduce((s, u) => s + (av.faltas[u] || 0), 0);
            const statusPredio = units.every(u => (comp.alvo[u] || 0) === 0) ? 'sem alvo'
                : unidadesFalta === 0 ? 'completo' : 'faltam ' + fmtNum(unidadesFalta);
            html += `<tr><td colspan="5" style="background:var(--twui-bg-card);font-weight:700;color:var(--twui-green);">
                        ${PREDIOS[predio]} <span style="font-weight:400;color:var(--twui-text-dim);">· fila ${filaSeg > 0 ? fmtDuracao(filaSeg) : 'vazia'} · ${statusPredio}</span>
                     </td></tr>`;
            for (const u of units) {
                const t = d.tropas[u] || { naAldeia: 0, emProducao: 0, naFila: 0, total: 0 };
                const alvo = Math.max(0, comp.alvo[u] || 0);
                const pct = alvo > 0 ? Math.min(100, Math.floor((t.total / alvo) * 100)) : 0;
                const partes = [`na aldeia ${fmtNum(t.naAldeia)}`];
                if (t.emProducao !== 0) partes.push(`produção ${t.emProducao > 0 ? '+' : ''}${fmtNum(t.emProducao)}`);
                if (t.naFila !== 0) partes.push(`fila ${t.naFila > 0 ? '+' : ''}${fmtNum(t.naFila)}`);
                html += `<tr>
                    <td><img src="${iconeUnidade(u)}" style="width:18px;height:18px;vertical-align:middle;"> <span class="twrec-village-name">${UNIDADES[u].nome}</span></td>
                    <td><b>${fmtNum(t.total)}</b> <span style="color:var(--twui-text-dim);font-size:10px;">(${partes.join(' · ')})</span></td>
                    <td>${fmtNum(alvo)}</td>
                    <td>${av.faltas[u] > 0 ? fmtNum(av.faltas[u]) : '—'}</td>
                    <td>${alvo > 0 ? `<div class="twrec-fill-bar"><div class="twrec-fill-inner" style="width:${pct}%;background:var(--twui-green);"></div></div><span style="font-size:10px;">${pct}%</span>` : '<span style="opacity:.6">sem alvo</span>'}</td>
                </tr>`;
            }
        }
        if (tbody) tbody.innerHTML = html || ui.emptyRowHTML('', 'Nenhuma unidade neste mundo', '', 5);
    }

    // ============================================================
    // EDITOR DE COMPOSIÇÃO (grade editável por prédio + presets)
    // ============================================================
    function presetQueCasa(alvo) {
        for (const [k, p] of Object.entries(PRESETS)) {
            if (Object.keys(UNIDADES).every(u => (alvo[u] || 0) === (p.alvo[u] || 0))) return k;
        }
        return 'personalizado';
    }

    function renderEditor() {
        const ed = document.getElementById('twrec-editor');
        if (!ed) return;
        const vid = aldeiaSelecionada();
        const comp = getComposicao(vid);
        const mundo = dadosAldeia?.unidadesMundo || unidadesDoMundo();
        const nomePreset = comp.preset === 'personalizado' ? 'Personalizado' : (PRESETS[comp.preset]?.nome || 'Personalizado');
        const infoFoco = aldeias.find(a => String(a.id) === String(vid));

        let html = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
            <b>Composição-alvo</b>
            <span style="font-size:11px;opacity:.75">de <b>${infoFoco ? `${infoFoco.nome} (${infoFoco.coord})` : 'aldeia em foco'}</b> · preset atual: <b id="twrec-preset-nome">${nomePreset}</b></span>
            <button id="twrec-preset-ataque" class="twrec-btn twrec-btn-ghost twrec-btn-sm">Aplicar Ataque</button>
            <button id="twrec-preset-defesa" class="twrec-btn twrec-btn-ghost twrec-btn-sm">Aplicar Defesa</button>
        </div>
        ${comp.definida ? '' : '<div style="font-size:11px;color:var(--twui-yellow, #d8a723);margin-bottom:6px;">Esta aldeia ainda está FORA do rodízio: aplique um preset ou ajuste um número pra definir a composição dela.</div>'}
        <div style="font-size:11px;opacity:.75;margin-bottom:6px;">Os números são o TOTAL final desejado por unidade (aldeia + produção + fila, pelo saldo líquido). Mudou um número, já salvou — e o preset vira Personalizado. Zerar TODOS os números tira a aldeia do rodízio (composição vazia). Editar a composição de uma aldeia completa devolve ela pro rodízio.</div>`;

        for (const predio of ORDEM_PREDIOS) {
            const units = unidadesDoPredio(predio).filter(u => mundo.includes(u));
            if (!units.length) continue;
            html += `<div style="font-weight:700;font-size:11px;margin-top:6px;">${PREDIOS[predio]}</div><div class="twrec-editor-grid">`;
            for (const u of units) {
                html += `<label class="twrec-editor-item">
                    <img src="${iconeUnidade(u)}" alt=""> ${UNIDADES[u].nome}
                    <input type="number" min="0" step="1" value="${Math.max(0, comp.alvo[u] || 0)}" data-comp="${u}">
                </label>`;
            }
            html += `</div>`;
        }
        ed.innerHTML = html;

        const aplicarPreset = (k) => {
            comp.alvo = { ...PRESETS[k].alvo };
            comp.preset = k;
            comp.definida = true;               // definir a composição põe a aldeia no rodízio
            completasNaSessao.delete(vid);      // e devolve uma aldeia completa pro rodízio
            salvar(); enviarComando('config', { aldeiaId: vid }); // o serviço faz o mesmo delete na memória dele
            renderEditor(); render();
            log(`Preset ${PRESETS[k].nome} aplicado na aldeia em foco — ela está no rodízio. Ajuste os números na grade se quiser.`);
        };
        document.getElementById('twrec-preset-ataque')?.addEventListener('click', () => aplicarPreset('ataque'));
        document.getElementById('twrec-preset-defesa')?.addEventListener('click', () => aplicarPreset('defesa'));
        ed.querySelectorAll('[data-comp]').forEach(inp => inp.addEventListener('change', () => {
            const u = inp.dataset.comp;
            comp.alvo[u] = Math.max(0, Math.round(parseFloat(inp.value) || 0));
            comp.preset = presetQueCasa(comp.alvo);
            comp.definida = true;               // número editado = composição definida (aldeia no rodízio)
            completasNaSessao.delete(vid);      // alvo mudou: se estava completa, volta a ser avaliada
            salvar(); enviarComando('config', { aldeiaId: vid }); // o serviço faz o mesmo delete na memória dele
            const lbl = document.getElementById('twrec-preset-nome');
            if (lbl) lbl.textContent = comp.preset === 'personalizado' ? 'Personalizado' : PRESETS[comp.preset].nome;
            render();
        }));
    }

    // ============================================================
    // INÍCIO (o carregador: três modos — ver as seções MODO GUIA e RUNTIME)
    // ============================================================
    carregar();
    if (MODO_INERTE) {
        // Guia do painel irmão (Construção): nada roda nem aparece aqui —
        // um dashboard não flutua sobre o outro, e esta guia não é tela do jogo.
    } else if (MODO_SERVICO) {
        // Tela normal do jogo (v1.5): botão lançador + SERVIÇO DE FUNDO.
        // O motor roda aqui (se esta aba vencer a eleição de líder), sem
        // precisar da guia do painel aberta. Automático salvo como ligado
        // RETOMA SOZINHO ao assumir a liderança (decisão aprovada).
        montarBotaoLancador();
        iniciarServico();
    } else {
        // Guia do painel (v1.5): só JANELA E CONTROLE. O renderApp troca o
        // corpo da página pelo dashboard, que lê o runtime ao vivo, mostra o
        // log do serviço e manda comandos — mas NUNCA lidera nem roda ciclo.
        // As leituras daqui (carregarTodas/atualizar) são só pra EXIBIÇÃO das
        // tabelas. Fechar esta guia não para mais nada.
        (async () => {
            aldeias = await minhasAldeias();
            const focoUrl = new URLSearchParams(location.search).get('village');
            if (focoUrl) estado.aldeiaId = parseInt(focoUrl) || estado.aldeiaId;
            if (!estado.aldeiaId) estado.aldeiaId = window.game_data?.village?.id || aldeias[0]?.id || null;
            await carregarCustos();
            montarDashboard();
            if (estado.editorAberto) renderEditor();
            espelharLogRuntime(); // repõe o histórico do serviço antes das mensagens desta guia
            await carregarPerfilMundo(); // v1.5.2: perfil do mundo (loga uma vez, quando o cache nasce)
            iniciarRefreshPainel();
            await carregarTodas();
            if (!dadosAldeia) await atualizar('silencioso');
            if (!CUSTOS) log('Não consegui ler os custos oficiais do mundo — o recrutamento fica parado até conseguir.', 'error');
            log('Painel pronto (guia própria) — aqui é só janela e controle: quem roda o motor é uma aba normal do jogo. Pode fechar esta guia que o motor continua. O rodízio cobre todas as aldeias com composição definida.');
            if (window.__twlabOrigemRecrutamento === 'cache') log('Aviso: não consegui buscar a versão nova na Cloudflare — rodando da cópia local guardada (pode não ser a mais nova).', 'warning');
            else if (window.__twlabOrigemRecrutamento === 'cloudflare') log('Versão carregada da Cloudflare (fonte principal).');
            atualizarStatusMotor();
            if (estado.auto && !liderVivo()) log('Automático está ligado, mas parado — nenhuma aba do jogo aberta.', 'warning');
        })();
    }
})();
