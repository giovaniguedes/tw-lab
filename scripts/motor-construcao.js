// ============================================================
// TW Lab — MOTOR do Painel de Construção Inteligente · v1.7.0
//
// Este arquivo NÃO é um userscript: quem carrega ele é o carregador
// fino instalado no Tampermonkey (scripts/painel-construcao.user.js),
// que a cada abertura de página busca o UI Kit (lib/tw-ui-kit.js) e
// este motor no GitHub, injeta os dois no contexto da página (kit
// primeiro) e executa. Se a busca falhar, o carregador injeta a
// última cópia boa guardada — e aí este motor avisa no log do painel
// que está rodando da cópia (window.__twlabOrigemConstrucao).
// ============================================================

(function () {
    'use strict';

    // O UI Kit vem do lib/ do próprio tw-lab: quem injeta ele nesta página,
    // antes do motor, é o CARREGADOR (o .user.js fino do Tampermonkey).
    // Sem ele, nada feito: é o tombo que matou o Recruit V12 (kit de URL
    // externa morta) — aqui quem busca o kit é o carregador, da URL do repo.
    if (typeof TWUI === 'undefined') {
        console.error('[TW Lab Construção] TWUI Kit não encontrado — o carregador não injetou o lib/tw-ui-kit.js.');
        return;
    }
    const ui = TWUI.create('twbuild');

    // ============================================================
    // EDIFÍCIOS
    // ============================================================
    const EDIFICIOS = {
        main: 'Edifício principal', barracks: 'Quartel', stable: 'Estábulo',
        garage: 'Oficina', church: 'Igreja', church_f: 'Igreja', watchtower: 'Torre de vigia',
        snob: 'Academia', smith: 'Ferreiro', place: 'Praça de reunião', statue: 'Estátua',
        market: 'Mercado', wood: 'Bosque', stone: 'Poço de argila', iron: 'Mina de ferro',
        farm: 'Fazenda', storage: 'Armazém', hide: 'Esconderijo', wall: 'Muralha'
    };
    const IDS = Object.keys(EDIFICIOS);

    function alvosPadrao() {
        const a = {};
        IDS.forEach(k => a[k] = 1);
        ['main', 'farm', 'storage', 'wood', 'stone', 'iron'].forEach(k => a[k] = 30);
        ['barracks', 'market'].forEach(k => a[k] = 25);
        ['stable', 'smith', 'wall', 'watchtower'].forEach(k => a[k] = 20);
        a.garage = 15; a.hide = 10; a.church = 3; a.church_f = 1;
        return a;
    }

    // ============================================================
    // ESTRATÉGIAS (ordem de prioridade + ajustes de alvo)
    // ============================================================
    const ESTRATEGIAS = {
        farmador: {
            nome: 'Farmador — Mundo 144 (saque ativo)',
            ordem: ['wood', 'stone', 'iron', 'main', 'storage', 'farm', 'barracks', 'market', 'smith', 'stable', 'wall', 'hide', 'place', 'statue', 'garage', 'snob', 'watchtower', 'church'],
            alvos: {}
        },
        economia: {
            nome: 'Economia primeiro',
            ordem: ['wood', 'stone', 'iron', 'storage', 'farm', 'main', 'market', 'hide', 'barracks', 'smith', 'stable', 'wall', 'place', 'statue', 'garage', 'snob', 'watchtower', 'church'],
            alvos: {}
        },
        nobre: {
            nome: 'Corrida pro nobre',
            ordem: ['main', 'wood', 'stone', 'iron', 'storage', 'farm', 'smith', 'market', 'barracks', 'stable', 'snob', 'wall', 'hide', 'place', 'statue', 'garage', 'watchtower', 'church'],
            alvos: { main: 20, smith: 20, market: 10 }
        },
        defesa: {
            nome: 'Defesa cedo',
            ordem: ['wood', 'stone', 'iron', 'wall', 'main', 'storage', 'farm', 'barracks', 'hide', 'smith', 'market', 'stable', 'place', 'statue', 'garage', 'snob', 'watchtower', 'church'],
            alvos: { wall: 20, hide: 10 }
        }
    };

    // ============================================================
    // ESTADO (por mundo/servidor)
    // ============================================================
    const MUNDO = location.host.split('.')[0];
    const VERSAO = '1.7.2'; // v1.7.2: igreja por mundo + perfil do mundo no log (v1.7.1: botão dividido com interruptor ON/OFF; v1.7.0: motor separado da interface — ver DESENHO-MOTOR-QUALQUER-ABA.md e ESTUDO-MUNDOS-144-146-147.md)
    const STORAGE_KEY = 'twlab_builder_' + MUNDO;
    const SLOTS_FILA = 2; // fila padrão sem premium; o jogo recusa além disso e o painel trata o erro

    let estado = {
        estrategia: 'farmador',
        ordem: [...ESTRATEGIAS.farmador.ordem],
        alvos: alvosPadrao(),
        auto: false,
        intervaloSeg: 30,
        minimizado: false, // legado do painel flutuante (≤v1.3): sem uso na guia — mantido só pela persistência
        aldeiaId: null
    };

    function salvar() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(estado)); } catch (e) {} }
    function carregar() {
        try {
            const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
            if (s && Array.isArray(s.ordem) && s.alvos) estado = Object.assign(estado, s);
        } catch (e) {}
        // garante que ids novos entrem na ordem
        IDS.forEach(id => { if (!estado.ordem.includes(id)) estado.ordem.push(id); if (estado.alvos[id] == null) estado.alvos[id] = alvosPadrao()[id]; });
    }

    // ============================================================
    // MODO GUIA (v1.4) — o painel vive numa guia própria
    //
    // Decisão do Giovani (27/12): nada de painel flutuante por cima do jogo.
    // Este userscript é o CARREGADOR, com dois modos:
    //  - nas telas normais do jogo, ele só injeta o botão discreto
    //    "Construção" (floatBtn do kit), que abre a guia do painel;
    //  - na guia do painel, ele monta o dashboard completo e roda o motor.
    //
    // MECANISMO DA GUIA (marcador): a guia do painel é uma aba do próprio
    // domínio do jogo cuja URL carrega o parâmetro `twbuild=dashboard`
    // (ex.: /game.php?village=123&twbuild=dashboard). É o mecanismo mais
    // robusto disponível aqui porque:
    //  - parâmetro de query sobrevive a reload (F5) — a guia volta como painel;
    //  - o @match do script (game.php*) cobre a URL, então o carregador roda
    //    nela e intercepta o marcador ANTES de montar qualquer coisa do jogo;
    //  - hash (#) seria frágil: o jogo o ignora/reescreve em algumas telas, e
    //    um caminho próprio (/painel) cairia fora do @match e do servidor.
    // O parâmetro é próprio (twbuild=dashboard) pra não colidir com os
    // parâmetros do jogo (village, screen, mode...) nem com o marcador do
    // Recrutamento (twrecruit=dashboard) e outros scripts do lab.
    // O screen/mode da URL original NÃO são carregados pra guia: a guia não é
    // uma tela do jogo, é o dashboard — só o village (aldeia em foco) vai junto.
    // ============================================================
    function ehGuiaPainel(href) {
        href = href || location.href;
        return /[?&]twbuild=dashboard(?:&|#|$)/.test(href);
    }

    // A guia de OUTRO painel do lab (hoje: o Recrutamento) não é tela do jogo:
    // o lançador não se injeta nela, pra um dashboard não flutuar sobre o outro.
    function ehGuiaDeOutroPainel(href) {
        href = href || location.href;
        return /[?&]twrecruit=dashboard(?:&|#|$)/.test(href);
    }

    // Monta a URL da guia do painel a partir da URL atual: mesmo domínio e
    // mesmo game.php, só com o village em foco e o marcador — o resto
    // (screen, mode, action...) fica pra trás de propósito.
    function urlPainel(href, villageId) {
        const u = new URL(href || location.href);
        const params = new URLSearchParams();
        if (villageId) params.set('village', villageId);
        params.set('twbuild', 'dashboard');
        return u.origin + u.pathname + '?' + params.toString();
    }

    const MODO_GUIA = ehGuiaPainel();

    // ============================================================
    // RUNTIME COMPARTILHADO + LIDERANÇA (v1.7.0 — motor em qualquer aba)
    //
    // Desenho aprovado em 2026-12-28 (DESENHO-MOTOR-QUALQUER-ABA.md):
    //  - SERVIÇO: nas telas NORMAIS do jogo (sem marcador de dashboard de
    //    nenhum dos dois painéis), o motor roda aqui — ciclos, relógio e
    //    vigia — disputando a liderança entre abas: só UMA aba lidera.
    //  - PAINEL: a guia twbuild=dashboard vira só janela/controle. Mostra o
    //    runtime ao vivo, escreve comandos e NUNCA lidera nem roda ciclos.
    //  - INERTE: na guia do painel irmão (Recrutamento), nada roda nem aparece.
    //
    // Comunicação entre abas = localStorage (mesma origem):
    //  - RUNTIME_KEY: estado vivo (líder, último ciclo, próxima verificação,
    //    automático, contadores da sessão, log em anel de ~50 linhas e a
    //    fila de comandos do painel pro serviço).
    //  - LIDER_KEY: {aba, batimento, tela, desde} — batimento a cada 5s,
    //    expira em 15s sem renovar.
    // Configuração continua na STORAGE_KEY de sempre; runtime é separado.
    // ============================================================
    const MODO_PAINEL = MODO_GUIA;
    const MODO_INERTE = !MODO_GUIA && ehGuiaDeOutroPainel();
    const MODO_SERVICO = !MODO_GUIA && !MODO_INERTE;
    const RUNTIME_KEY = 'twlab_runtime_construcao_' + MUNDO;
    const LIDER_KEY = 'twlab_lider_construcao_' + MUNDO;
    const ABA_SESSION_KEY = 'twlab_aba_construcao_id';
    const LIDER_BATIMENTO_MS = 5000;
    const LIDER_EXPIRA_MS = 15000;
    const COMANDO_TTL_MS = 15000; // forçar/construir velhos demais são ignorados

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
        return { versao: VERSAO, auto: !!estado.auto, lider: null, ultimoCiclo: null, proximaVerificacao: null, contadores: { ciclos: 0, obras: 0 }, seq: 0, log: [], comandos: [], atualizadoEm: 0 };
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
    // LEITURA DO JOGO (mesma base comprovada dos scripts antigos)
    // ============================================================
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
        if (url && /screen=login|index\.php/.test(url) && !/screen=main/.test(url)) return true;
        return /<input[^>]+type="password"/i.test(html || '') || /id="login"/i.test(html || '');
    }

    async function fetchAldeia(villageId) {
        const res = await fetch(`/game.php?village=${villageId}&screen=main`, { credentials: 'same-origin' });
        if (!res.ok) return null;
        const html = await res.text();
        if (ehPaginaLogin(html, res.url)) return { sessaoErro: true };
        const buildings = extrairObjeto(html, 'BuildingMain.buildings = ');
        if (!buildings) return null;
        const oc = html.match(/BuildingMain\.order_count\s*=\s*(\d+)/);
        const up = html.match(/upgrade_building_link\s*=\s*'([^']+)'/);
        return { buildings, orderCount: oc ? parseInt(oc[1]) : 0, upgradeLink: up ? up[1] : null, fimFila: extrairFimFila(html), recursos: extrairRecursos(html) };
    }

    // Recursos/produção DESTA aldeia, lidos da própria página buscada (v1.4):
    // os contadores do topo e o game_data embutido na tela principal são os da
    // aldeia pedida. É a fonte que substitui os contadores da página aberta —
    // na guia própria não há página do jogo por trás do painel.
    function extrairRecursos(html) {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const numDoc = (id) => { const el = doc.getElementById(id); return el ? parseInt((el.textContent || '').replace(/\D/g, '')) || 0 : null; };
        const gd = extrairObjeto(html, 'game_data =');
        const v = (gd && gd.village) ? gd.village : {};
        return {
            wood: numDoc('wood') ?? Math.floor(v.wood || 0),
            stone: numDoc('stone') ?? Math.floor(v.stone || 0),
            iron: numDoc('iron') ?? Math.floor(v.iron || 0),
            pop: numDoc('pop_current') ?? Math.floor(v.pop || 0),
            popMax: numDoc('pop_max') ?? Math.floor(v.pop_max || 0),
            storageMax: numDoc('storage') ?? Math.floor(v.storage_max || 0),
            prodH: { // game_data traz produção por segundo
                wood: (v.wood_prod || 0) * 3600,
                stone: (v.stone_prod || 0) * 3600,
                iron: (v.iron_prod || 0) * 3600
            }
        };
    }

    // Lê o relógio da fila: o instante em que a primeira ordem termina (libera vaga).
    // Procura o data-endtime dos contadores na região da fila; se não achar, lê o
    // texto do contador (h:mm:ss). Se nada servir, devolve null e quem chamou usa o intervalo.
    function extrairFimFila(html) {
        const ini = html.indexOf('build_queue');
        const trecho = ini >= 0 ? html.slice(ini, ini + 20000) : html;
        const agora = Date.now();
        const fins = [];
        for (const m of trecho.matchAll(/data-endtime="(\d+)"/g)) {
            let t = parseInt(m[1], 10);
            if (t < 1e11) t = t * 1000; // veio em segundos
            if (t > agora - 60000 && t < agora + 86400000) fins.push(t);
        }
        if (fins.length) return Math.min(...fins);
        const c = trecho.match(/(\d{1,3}):(\d{2}):(\d{2})/);
        if (c) return agora + ((+c[1]) * 3600 + (+c[2]) * 60 + (+c[3])) * 1000;
        return null;
    }

    async function minhasAldeias() {
        try {
            const res = await fetch('/map/village.txt', { credentials: 'same-origin' });
            const txt = await res.text();
            const meuId = window.game_data?.player?.id;
            return txt.trim().split('\n').map(l => {
                const [id, name, x, y, player, points] = l.split(',');
                return { id: parseInt(id), nome: decodeURIComponent((name || '').replace(/\+/g, ' ')), coord: `${x}|${y}`, player: parseInt(player), pontos: parseInt(points) || 0 };
            }).filter(v => v.player === meuId);
        } catch (e) { return []; }
    }

    async function construir(villageId, buildingId, upgradeLink) {
        if (!upgradeLink) return { ok: false, motivo: 'link de construção não encontrado' };
        try {
            const res = await fetch(`${upgradeLink}&id=${buildingId}`, {
                method: 'POST', credentials: 'same-origin',
                headers: { 'X-Requested-With': 'XMLHttpRequest' }
            });
            const text = await res.text();
            let json = null; try { json = JSON.parse(text); } catch (e) {}
            if (json?.response?.success) return { ok: true };
            if (json?.response?.error) return { ok: false, motivo: json.response.error };
            if (json?.error) { const m = Array.isArray(json.error) ? json.error[0] : json.error; return { ok: false, motivo: m }; }
            if (/BuildingMain\.buildings/.test(text)) return { ok: true };
            return { ok: false, motivo: 'resposta não reconhecida do jogo' };
        } catch (e) { return { ok: false, motivo: e.message }; }
    }

    // ============================================================
    // INTELIGÊNCIA
    // ============================================================
    // Recursos da aldeia selecionada: na v1.4 eles vêm da última leitura por
    // requisição (fetchAldeia → dados.recursos), porque na guia própria não
    // existem os contadores do topo da tela do jogo que a v1.3 lia do DOM.
    // Sem leitura ainda, cai pros valores do game_data da página (a guia
    // carrega o game.php da aldeia em foco por baixo do dashboard).
    function recursosAtuais() {
        if (dados && dados.recursos) return dados.recursos;
        const v = window.game_data?.village || {};
        return {
            wood: Math.floor(v.wood || 0),
            stone: Math.floor(v.stone || 0),
            iron: Math.floor(v.iron || 0),
            pop: Math.floor(v.pop || 0),
            popMax: Math.floor(v.pop_max || 0),
            storageMax: Math.floor(v.storage_max || 0),
            prodH: { // game_data traz produção por segundo
                wood: (v.wood_prod || 0) * 3600,
                stone: (v.stone_prod || 0) * 3600,
                iron: (v.iron_prod || 0) * 3600
            }
        };
    }

    // Quanto falta e em quanto tempo a produção cobre (só vale pra aldeia aberta na tela)
    function etaPara(b, rec) {
        const falta = {
            wood: Math.max(0, (b.wood || 0) - rec.wood),
            stone: Math.max(0, (b.stone || 0) - rec.stone),
            iron: Math.max(0, (b.iron || 0) - rec.iron)
        };
        let segundos = 0;
        for (const r of ['wood', 'stone', 'iron']) {
            if (falta[r] > 0) {
                if (rec.prodH[r] <= 0) return { falta, segundos: Infinity };
                segundos = Math.max(segundos, (falta[r] / rec.prodH[r]) * 3600);
            }
        }
        return { falta, segundos };
    }

    function fmtTempo(seg) {
        if (!isFinite(seg)) return '—';
        if (seg <= 0) return 'agora';
        const m = Math.ceil(seg / 60);
        if (m < 60) return `~${m} min`;
        const h = Math.floor(m / 60);
        return `~${h}h${String(m % 60).padStart(2, '0')}`;
    }
    function fmtNum(n) { return (n || 0).toLocaleString('pt-BR'); }
    function fmtDuracao(seg) {
        if (!seg) return '';
        const h = Math.floor(seg / 3600), m = Math.round((seg % 3600) / 60);
        return h > 0 ? `${h}h${String(m).padStart(2, '0')}` : `${m}min`;
    }

    // Avalia cada edifício e devolve o estado dele
    function avaliar(b, rec, ehAldeiaAtual) {
        if (!b) return { estado: 'ausente' };
        const nivel = parseInt(b.level) || 0;
        const alvo = estado.alvos[b.id] ?? 30;
        if (b.order != null) return { estado: 'na_fila', nivel };
        if (nivel >= alvo) return { estado: 'no_alvo', nivel };
        if (!b.can_build) {
            // tenta nomear o pré-requisito a partir do erro do jogo
            return { estado: 'pre_requisito', nivel, detalhe: b.error || 'requisitos não atendidos' };
        }
        if (b.error) {
            if (/recursos dispon/i.test(b.error)) {
                const eta = ehAldeiaAtual ? etaPara(b, rec) : { falta: null, segundos: Infinity };
                return { estado: 'sem_recursos', nivel, eta };
            }
            if (/fazenda/i.test(b.error)) return { estado: 'sem_fazenda', nivel, detalhe: b.error };
            if (/armazém|armazem/i.test(b.error)) return { estado: 'sem_armazem', nivel, detalhe: b.error };
            return { estado: 'erro', nivel, detalhe: b.error };
        }
        // can_build e sem erro: confere população disponível
        if (ehAldeiaAtual && b.pop && (rec.pop + b.pop) > rec.popMax) return { estado: 'sem_fazenda', nivel, detalhe: 'população passa do limite da fazenda' };
        return { estado: 'pronto', nivel };
    }

    // Pré-requisitos oficiais de construção (suporte InnoGames, art. 572 e ligados)
    const REQUISITOS = {
        barracks: { main: 3 },
        smith: { main: 5, barracks: 1 },
        stable: { main: 10, barracks: 5, smith: 5 },
        garage: { main: 10, smith: 10 },
        market: { main: 3, storage: 2 },
        snob: { main: 20, smith: 20, market: 10 },
        watchtower: { main: 5, farm: 5 },
        church: { main: 5, farm: 5 },
        wall: { barracks: 1 }
    };

    // O que falta de pré-requisito pra um edifício: [{id, precisa, atual, naFila}]
    function faltantes(buildings, id) {
        const req = REQUISITOS[id];
        if (!req) return [];
        const out = [];
        for (const [rid, niv] of Object.entries(req)) {
            const rb = buildings[rid];
            const atual = rb ? (parseInt(rb.level) || 0) : 0;
            if (atual < niv) out.push({ id: rid, precisa: niv, atual, naFila: !!(rb && rb.order != null) });
        }
        return out;
    }

    // Se 'id' está travado por pré-requisito, acha o edifício construível que destrava
    // (seguindo a cadeia). Devolve {id, motivo} no formato da recomendação, ou null.
    function resolverPreRequisito(buildings, rec, ehAtual, id, profundidade) {
        if (profundidade > 4) return null;
        for (const f of faltantes(buildings, id)) {
            if (f.naFila) continue; // já está na fila, é questão de tempo
            const fav = avaliar(buildings[f.id], rec, ehAtual);
            if (fav.estado === 'pronto') {
                return { id: f.id, motivo: `Pré-requisito: ${EDIFICIOS[id]} pede ${EDIFICIOS[f.id]} nv ${f.precisa} (atual ${f.atual}) — construindo ele primeiro` };
            }
            if (fav.estado === 'pre_requisito') {
                const r = resolverPreRequisito(buildings, rec, ehAtual, f.id, profundidade + 1);
                if (r) return r;
            }
        }
        return null;
    }

    // Fator de crescimento do tempo de obra por nível — lido da config pública do
    // próprio mundo (get_building_info); se a leitura falhar, usa 1.2 (padrão do jogo).
    // A MESMA leitura (v1.7.2) captura o conjunto de edifícios que EXISTE neste
    // mundo (ids presentes no XML): é dele que saem a lista e a ordem efetivas.
    let FATORES_TEMPO = {};
    let EDIFICIOS_DO_MUNDO = null; // Set de ids do mundo; null = leitura falhou → lista completa (comportamento antigo)
    let fatoresCarregados = false;
    async function carregarFatores() {
        if (fatoresCarregados) return;
        fatoresCarregados = true;
        try {
            const res = await fetch('/interface.php?func=get_building_info', { credentials: 'same-origin' });
            if (!res.ok) return;
            const doc = new DOMParser().parseFromString(await res.text(), 'text/xml');
            const ids = new Set();
            doc.querySelectorAll('config > *').forEach(el => {
                ids.add(el.tagName);
                const f = el.querySelector('build_time_factor');
                if (f) FATORES_TEMPO[el.tagName] = parseFloat(f.textContent) || 1.2;
            });
            if (ids.size) EDIFICIOS_DO_MUNDO = ids;
        } catch (e) { /* segue no padrão */ }
    }

    // Lista efetiva de edifícios DESTE mundo (v1.7.2): os que o
    // get_building_info do mundo realmente tem. Sem leitura (falha), vale a
    // lista completa de sempre.
    function edificiosEfetivos() {
        if (!EDIFICIOS_DO_MUNDO) return [...IDS];
        return IDS.filter(id => EDIFICIOS_DO_MUNDO.has(id));
    }
    // Ordem efetiva (v1.7.2): a ordem salva filtrada pelos edifícios do
    // mundo, SEM reescrever o estado salvo — é função de leitura. A posição
    // do 'church' expande pra ['church_f', 'church'] (só os que existirem):
    // em mundo com igreja, a primeira igreja (church_f, alvo padrão 1) passa
    // a poder ser recomendada; em mundo sem igreja, as duas somem da ordem.
    function ordemEfetiva() {
        const efetivos = new Set(edificiosEfetivos());
        const out = [];
        const push = id => { if (efetivos.has(id) && !out.includes(id)) out.push(id); };
        for (const id of estado.ordem) {
            if (id === 'church' || id === 'church_f') { push('church_f'); push('church'); }
            else push(id);
        }
        for (const id of edificiosEfetivos()) push(id);
        return out;
    }

    // ============================================================
    // PERFIL DO MUNDO (v1.7.2) — get_config lido uma vez por mundo
    // (ESTUDO-MUNDOS-144-146-147.md, melhoria 2). Cache sem expiração em
    // `twlab_perfil_<mundo>`: a config do mundo não muda. A linha de log
    // sai UMA vez, quando o cache nasce; nas cargas seguintes, silêncio.
    // Falha na leitura = sem perfil, sem erro pro usuário.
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
    // Aviso da estratégia Farmador em mundo sem saque (v1.7.2): a estratégia
    // nasceu pro Mundo 144 (saque ativo); em mundo com o saque inativo ela
    // segue como ordem econômica, mas ele merece o aviso — uma vez por
    // montagem do painel ou troca pra ela, sem repetir em loop.
    function avisoSaqueFarmador() {
        if (estado.estrategia === 'farmador' && PERFIL_MUNDO && PERFIL_MUNDO.hauls === 0) {
            log('A estratégia Farmador foi feita pro saque, mas este mundo está com o saque inativo.', COR.amarelo);
        }
    }

    // Tempo total de obra do nível atual (contando o que está na fila) até o alvo
    function tempoTotalAteAlvo(b) {
        if (!b || !b.build_time) return null;
        const alvo = estado.alvos[b.id] ?? 30;
        const atual = (parseInt(b.level) || 0) + (b.order != null ? 1 : 0);
        const n = alvo - atual;
        if (n <= 0) return null;
        const f = FATORES_TEMPO[b.id] || 1.2;
        let soma = 0, t = b.build_time;
        for (let i = 0; i < n; i++) { soma += t; t *= f; }
        return soma;
    }

    // Guardiões + prioridade: devolve a recomendação da próxima obra
    function recomendar(buildings, rec, ehAldeiaAtual) {
        // Guardião do armazém: recurso estourando = armazém primeiro
        if (ehAldeiaAtual && rec.storageMax > 0) {
            const maior = Math.max(rec.wood, rec.stone, rec.iron);
            const bArm = buildings.storage;
            if (maior >= rec.storageMax * 0.95 && bArm && bArm.order == null && (parseInt(bArm.level) || 0) < (estado.alvos.storage ?? 30) && bArm.can_build && !bArm.error) {
                return { id: 'storage', motivo: 'Guardião: armazém quase cheio — recurso vai começar a se perder' };
            }
        }
        for (const id of ordemEfetiva()) {
            const b = buildings[id];
            const av = avaliar(b, rec, ehAldeiaAtual);
            if (av.estado === 'pronto') {
                // Guardião da fazenda: se a obra recomendada estoura a pop, fazenda antes
                if (ehAldeiaAtual && id !== 'farm' && b.pop && (rec.pop + b.pop) > rec.popMax) {
                    const bFaz = buildings.farm;
                    if (bFaz && bFaz.can_build && !bFaz.error && bFaz.order == null) return { id: 'farm', motivo: 'Guardião: a próxima obra estoura a população — fazenda primeiro' };
                }
                return { id, motivo: 'Próxima da sua ordem de prioridade que já dá pra construir' };
            }
            if (av.estado === 'pre_requisito') {
                const r = resolverPreRequisito(buildings, rec, ehAldeiaAtual, id, 0);
                if (r) return r;
            }
        }
        // nada pronto: mostra a espera mais curta entre os sem-recursos da ordem
        let melhor = null;
        for (const id of ordemEfetiva()) {
            const av = avaliar(buildings[id], rec, ehAldeiaAtual);
            if (av.estado === 'sem_recursos' && av.eta && isFinite(av.eta.segundos)) {
                if (!melhor || av.eta.segundos < melhor.av.eta.segundos) melhor = { id, av };
            }
        }
        if (melhor) return { id: melhor.id, motivo: `Nada pronto agora — esta é a espera mais curta: ${fmtTempo(melhor.av.eta.segundos)}`, esperar: true, segundos: melhor.av.eta.segundos };
        return null;
    }

    // ============================================================
    // PAINEL
    // ============================================================
    // As cores do painel são as variáveis do UI Kit (v1.4): as linhas da lista
    // e os selos seguem com o HTML/inline styles de sempre — só a fonte da cor
    // mudou, do hex próprio da v1.3 pros tokens do kit.
    const COR = { bg: 'var(--twui-bg)', card: 'var(--twui-bg-card)', linha: 'var(--twui-border)', texto: 'var(--twui-text)', dim: 'var(--twui-text-dim)', acento: 'var(--twui-orange-light)', verde: 'var(--twui-green)', vermelho: 'var(--twui-red)', amarelo: 'var(--twui-yellow)' };
    let painel = null, dados = null, aldeias = [], timerAuto = null, construindoAgora = false;
    let esperaAlvo = null, vigiaTimer = null; // vigia de recursos (v1.3.0; leitura adaptada na v1.4)

    // Log do painel: na guia, quem desenha é o painel de log do UI Kit
    // (mainLayout). A assinatura log(msg, cor) é a de sempre — as cores do
    // painel viram os tipos do kit (verde=success, vermelho=error, amarelo=warning).
    function log(msg, cor) {
        const tipo = cor === COR.verde ? 'success' : cor === COR.vermelho ? 'error' : cor === COR.amarelo ? 'warning' : 'info';
        const entrada = registrarLogRuntime(msg, tipo);
        if (MODO_PAINEL) { ui.log(msg, tipo); ultimoSeqLogExibido = Math.max(ultimoSeqLogExibido, entrada.seq); }
    }

    function aldeiaAtualId() {
        return estado.aldeiaId || window.game_data?.village?.id || null;
    }

    async function atualizar() {
        const vid = aldeiaAtualId();
        if (!vid) return;
        const d = await fetchAldeia(vid);
        if (!d) { log('Não consegui ler a tela de construção desta aldeia.', COR.vermelho); return; }
        if (d.sessaoErro) { dados = null; desligarAuto('sessão caiu — faça login de novo'); log('A sessão caiu. Automático desligado.', COR.vermelho); return; }
        dados = d;
        render();
    }

    function seloEstado(av) {
        switch (av.estado) {
            case 'pronto': return `<span style="color:${COR.verde}">pronto pra construir</span>`;
            case 'na_fila': return `<span style="color:${COR.amarelo}">na fila</span>`;
            case 'no_alvo': return `<span style="color:${COR.dim}">nível-alvo atingido</span>`;
            case 'sem_recursos': return `<span style="color:${COR.amarelo}">faltam recursos${av.eta && isFinite(av.eta.segundos) ? ' — dá em ' + fmtTempo(av.eta.segundos) : ''}</span>`;
            case 'sem_fazenda': return `<span style="color:${COR.vermelho}">precisa de fazenda maior</span>`;
            case 'sem_armazem': return `<span style="color:${COR.vermelho}">precisa de armazém maior</span>`;
            case 'pre_requisito': return `<span style="color:${COR.vermelho}">pré-requisito: ${av.detalhe}</span>`;
            case 'ausente': return `<span style="color:${COR.dim}">não existe neste mundo</span>`;
            default: return `<span style="color:${COR.vermelho}">${av.detalhe || 'indisponível'}</span>`;
        }
    }

    function render() {
        if (!painel || !dados) return;
        const vid = aldeiaAtualId();
        // Na guia (v1.4), os recursos são os da leitura por requisição da aldeia
        // selecionada (fetchAldeia): tendo leitura, valem ETA, guardiões e o
        // cheque de população — como na v1.3 eles valiam pra aldeia aberta na tela.
        const recOk = !!(dados && dados.recursos);
        const rec = recursosAtuais();
        const { buildings, orderCount } = dados;
        const info = aldeias.find(a => a.id === vid) || { nome: window.game_data?.village?.name || 'Aldeia', coord: window.game_data?.village?.coord || '' };

        document.getElementById('twbuild-aldeia-nome').textContent = `${info.nome} (${info.coord})`;
        document.getElementById('twbuild-recursos').innerHTML = `Madeira <b>${fmtNum(rec.wood)}</b> · Argila <b>${fmtNum(rec.stone)}</b> · Ferro <b>${fmtNum(rec.iron)}</b> · Armazém <b>${fmtNum(rec.storageMax)}</b> · Pop <b>${fmtNum(rec.pop)}/${fmtNum(rec.popMax)}</b>`;
        ui.updateStat('twbuild-stat-fila', `${orderCount}/${SLOTS_FILA}${orderCount >= SLOTS_FILA ? ' (cheia)' : ''}`);

        // Recomendação
        const recBox = document.getElementById('twbuild-recomendacao');
        const sugestao = orderCount < SLOTS_FILA ? recomendar(buildings, rec, recOk) : null;
        if (orderCount >= SLOTS_FILA) {
            recBox.innerHTML = `<b style="color:${COR.amarelo}">Fila cheia.</b> <span style="color:${COR.dim}">Quando uma obra terminar, a próxima sugestão aparece aqui.</span>`;
        } else if (sugestao) {
            const b = buildings[sugestao.id];
            recBox.innerHTML = `<b style="color:${COR.acento}">Sugestão: ${EDIFICIOS[sugestao.id]} → nível ${(parseInt(b?.level) || 0) + 1}</b><br><span style="color:${COR.dim}">${sugestao.motivo}</span>`
                + (sugestao.esperar ? '' : ` <button data-build="${sugestao.id}" style="margin-left:6px;background:${COR.acento};color:#000;border:none;border-radius:5px;padding:3px 10px;font-weight:bold;cursor:pointer">Construir</button>`);
        } else {
            recBox.innerHTML = `<span style="color:${COR.dim}">Nada pra sugerir agora — tudo no alvo, na fila ou travado por pré-requisito.</span>`;
        }

        // Lista de edifícios na ordem de prioridade — v1.7.2: pela ordem
        // EFETIVA (edifícios que existem neste mundo); ↑/↓ mexem na ordem
        // salva por id, via moverEfetivo().
        const lista = document.getElementById('twbuild-lista');
        lista.innerHTML = '';
        ordemEfetiva().forEach((id) => {
            const b = buildings[id];
            if (!b && !EDIFICIOS[id]) return;
            const av = avaliar(b, rec, recOk);
            if (av.estado === 'ausente') return; // mundo sem esse edifício: nem mostra
            if (av.estado === 'pre_requisito') {
                const f = faltantes(buildings, id);
                if (f.length) av.detalhe = f.map(x => `${EDIFICIOS[x.id]} nv ${x.precisa} (atual ${x.atual}${x.naFila ? ', na fila' : ''})`).join(' · ');
            }
            const tempoTotal = tempoTotalAteAlvo(b);
            const nivel = av.nivel ?? (parseInt(b?.level) || 0);
            const custo = b ? [b.wood ? `Mad ${fmtNum(b.wood)}` : '', b.stone ? `Arg ${fmtNum(b.stone)}` : '', b.iron ? `Fer ${fmtNum(b.iron)}` : '', b.pop ? `Pop ${b.pop}` : '', b.build_time ? fmtDuracao(b.build_time) : ''].filter(Boolean).join(' · ') : '';
            const row = document.createElement('div');
            row.style.cssText = `background:${COR.card};border:1px solid ${COR.linha};border-radius:8px;padding:7px 9px;display:flex;flex-direction:column;gap:3px;`;
            row.innerHTML = `
                <div style="display:flex;align-items:center;gap:6px;">
                    <span style="flex:1;font-size:12px;"><b>${EDIFICIOS[id]}</b> <span style="color:${COR.dim}">nv ${nivel} → alvo</span></span>
                    <input type="number" data-alvo="${id}" value="${estado.alvos[id] ?? 30}" min="0" max="30" style="width:44px;background:${COR.bg};border:1px solid ${COR.linha};color:${COR.texto};border-radius:4px;text-align:center;font-size:11px;padding:2px;">
                    <button data-up="${id}" title="Subir na prioridade" style="background:${COR.bg};border:1px solid ${COR.linha};color:${COR.dim};border-radius:4px;cursor:pointer;padding:2px 6px;">↑</button>
                    <button data-down="${id}" title="Descer na prioridade" style="background:${COR.bg};border:1px solid ${COR.linha};color:${COR.dim};border-radius:4px;cursor:pointer;padding:2px 6px;">↓</button>
                    ${av.estado === 'pronto' && orderCount < SLOTS_FILA ? `<button data-build="${id}" style="background:${COR.acento};color:#000;border:none;border-radius:5px;padding:3px 9px;font-weight:bold;cursor:pointer;font-size:11px;">Construir</button>` : ''}
                </div>
                <div style="font-size:10px;color:${COR.dim}">${custo}</div>
                ${tempoTotal ? `<div style="font-size:10px;color:${COR.dim}">até o alvo ${estado.alvos[id] ?? 30}: ~${fmtDuracao(tempoTotal)} de obra</div>` : ''}
                <div style="font-size:10px;">${seloEstado(av)}</div>`;
            lista.appendChild(row);
        });

        painel.querySelectorAll('[data-build]').forEach(btn => btn.addEventListener('click', () => acaoConstruirPainel(btn.dataset.build)));
        painel.querySelectorAll('[data-alvo]').forEach(inp => inp.addEventListener('change', () => {
            estado.alvos[inp.dataset.alvo] = Math.max(0, Math.min(30, parseInt(inp.value) || 0));
            salvar(); enviarComando('config'); render();
        }));
        painel.querySelectorAll('[data-up]').forEach(btn => btn.addEventListener('click', () => moverEfetivo(btn.dataset.up, -1)));
        painel.querySelectorAll('[data-down]').forEach(btn => btn.addEventListener('click', () => moverEfetivo(btn.dataset.down, 1)));
    }

    // ↑/↓ da lista (v1.7.2): a lista mostra a ordem EFETIVA, mas quem se
    // move é a ordem SALVA. church_f e church dividem o mesmo slot salvo
    // ('church'): mover um contra o outro não faz nada; mover contra um
    // vizinho de outro slot troca os dois slots na ordem salva.
    function moverEfetivo(id, dir) {
        const ef = ordemEfetiva();
        const i = ef.indexOf(id);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= ef.length) return;
        const slot = x => (x === 'church' || x === 'church_f') ? 'church' : x;
        const sa = slot(ef[i]), sb = slot(ef[j]);
        if (sa === sb) return;
        const ia = estado.ordem.indexOf(sa), ib = estado.ordem.indexOf(sb);
        if (ia < 0 || ib < 0) return;
        [estado.ordem[ia], estado.ordem[ib]] = [estado.ordem[ib], estado.ordem[ia]];
        salvar(); enviarComando('config'); render();
    }

    // No painel (v1.7), "Construir" NÃO executa o POST aqui: vira comando pro
    // serviço na aba do jogo (quem tem a liderança constrói, com releitura).
    // Sem aba do jogo viva, nem enfileira — comando de obra velho é perigoso.
    function acaoConstruirPainel(buildingId) {
        if (!liderVivo()) { log('Nenhuma aba do jogo aberta — o comando de construir não foi enviado. Abra uma tela do jogo pra o motor rodar.', COR.amarelo); return; }
        enviarComando('construir', { buildingId, expiraEm: Date.now() + COMANDO_TTL_MS });
        log(`Comando enviado: construir ${EDIFICIOS[buildingId]} (executa a aba do jogo).`);
    }

    async function acaoConstruir(buildingId) {
        if (construindoAgora) return;
        construindoAgora = true;
        const vid = aldeiaAtualId();
        log(`Construindo ${EDIFICIOS[buildingId]}...`);
        const r = await construir(vid, buildingId, dados?.upgradeLink);
        if (r.ok) {
            runtimePatch(rt => { rt.contadores.obras = (rt.contadores.obras || 0) + 1; });
            log(`${EDIFICIOS[buildingId]} entrou na fila.`, COR.verde);
            await atualizar();
        } else {
            log(`Não foi: ${r.motivo}`, COR.vermelho);
            if (/sess|login/i.test(r.motivo || '')) desligarAuto('sessão caiu');
        }
        construindoAgora = false;
    }

    // ============================================================
    // MODO AUTOMÁTICO (com jitter humano e parada segura)
    // ============================================================
    function agendarAuto(sug, construiu) {
        if (!estado.auto) return;
        esperaAlvo = null;
        let delay, modo;
        if (construiu) { delay = 6000; modo = 'conferir a fila'; }
        else if (dados && dados.orderCount >= SLOTS_FILA && dados.fimFila) {
            delay = dados.fimFila - Date.now() + 4000; modo = 'relógio da obra';
        } else if (sug && sug.esperar && isFinite(sug.segundos)) {
            delay = sug.segundos * 1000 + 5000; modo = 'relógio dos recursos';
            const alvo = dados && dados.buildings[sug.id];
            if (alvo) esperaAlvo = { id: sug.id, wood: alvo.wood, stone: alvo.stone, iron: alvo.iron };
        } else {
            delay = Math.max(15, estado.intervaloSeg) * 1000 * (0.7 + Math.random() * 0.6); modo = 'intervalo base';
        }
        delay = Math.max(10000, Math.min(delay * (1 + Math.random() * 0.08), 15 * 60 * 1000));
        const em = Date.now() + delay;
        const quando = new Date(em).toLocaleTimeString('pt-BR');
        runtimePatch(rt => { rt.proximaVerificacao = { em, quando, modo }; rt.auto = true; });
        ui.updateStat('twbuild-stat-prox', quando);
        const prox = document.getElementById('twbuild-prox');
        if (prox) prox.textContent = `Próxima verificação: ${quando} (${modo})`;
        if (modo !== 'intervalo base') log(`Próxima verificação às ${quando} (${modo}).`);
        timerAuto = setTimeout(cicloAuto, delay);
    }
    // Um passe completo (ler → recomendar → construir no máximo 1 obra).
    // Trava de um ciclo por vez, como sempre; quem agenda é o chamador.
    let cicloRodando = false;
    async function executarCiclo() {
        if (cicloRodando) return null;
        cicloRodando = true;
        runtimePatch(rt => { rt.ultimoCiclo = Date.now(); rt.contadores.ciclos = (rt.contadores.ciclos || 0) + 1; });
        let sug = null, construiu = false;
        try {
            await atualizar();
            if (dados) {
                const rec = recursosAtuais();
                const recOk = !!(dados && dados.recursos);
                sug = recomendar(dados.buildings, rec, recOk);
                if (dados.orderCount < SLOTS_FILA && sug && !sug.esperar) { await acaoConstruir(sug.id); construiu = true; }
            }
        } catch (e) { log('Erro no ciclo automático: ' + e.message, COR.vermelho); }
        finally { cicloRodando = false; }
        return { sug, construiu };
    }
    async function cicloAuto() {
        if (!estado.auto) return;
        if (MODO_SERVICO && !souLider) return; // só a aba líder roda ciclo
        const r = await executarCiclo();
        if (r) agendarAuto(r.sug, r.construiu);
    }
    // Forçar verificação (comando do painel): um passe agora; se o automático
    // estiver ligado, reagenda a partir dele; se estiver desligado, é só o passe.
    async function executarForcar() {
        if (cicloRodando) return;
        const r = await executarCiclo();
        if (!r) return;
        if (estado.auto) agendarAuto(r.sug, r.construiu);
        else runtimePatch(rt => { rt.proximaVerificacao = null; });
    }
    // Vigia de recursos — ADAPTADO NA v1.4. A FUNÇÃO é a mesma da v1.3.0:
    // acordar o ciclo antes do despertador quando o custo da obra em espera
    // completar (ex.: coleta que voltou). O que mudou foi a FONTE DE LEITURA:
    // na v1.3.0 o painel flutuava sobre a tela do jogo e o vigia lia os
    // contadores do topo da aldeia aberta, sem requisição; na guia própria
    // esses contadores NÃO existem. Agora, a cada 20s, o vigia faz UMA leitura
    // leve por requisição (a mesma tela principal do fetchAldeia) da aldeia
    // selecionada e compara os recursos dela com o custo em esperaAlvo.
    // Leitura que falhar não acorda nada (o relógio resolve no horário), e
    // sessão caída nessa leitura desliga o automático — mesma adaptação do
    // Recrutamento v1.2.0.
    let vigiaEmCurso = false; // trava: uma leitura leve por vez
    async function vigiaRecursosTick() {
        if (!estado.auto || !esperaAlvo || vigiaEmCurso) return;
        if (MODO_SERVICO && !souLider) return;
        const vid = aldeiaAtualId();
        if (!vid) return;
        vigiaEmCurso = true;
        try {
            const d = await fetchAldeia(vid);
            if (!estado.auto || !esperaAlvo) return; // desligou/zerou no meio da leitura: não acorda nada
            if (!d) return;                          // leitura falhou: o relógio resolve no horário marcado
            if (d.sessaoErro) { desligarAuto('sessão caiu — faça login de novo'); return; }
            const rec = d.recursos;
            if (rec && rec.wood >= esperaAlvo.wood && rec.stone >= esperaAlvo.stone && rec.iron >= esperaAlvo.iron) {
                log('Recursos completaram antes do previsto — verificando agora.', COR.verde);
                esperaAlvo = null;
                if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
                cicloAuto();
            }
        } finally { vigiaEmCurso = false; }
    }
    function iniciarVigia() { if (!vigiaTimer) vigiaTimer = setInterval(vigiaRecursosTick, 20000); }
    function pararVigia() { if (vigiaTimer) { clearInterval(vigiaTimer); vigiaTimer = null; } esperaAlvo = null; }
    function pintarBotaoAuto() {
        const btn = document.getElementById('twbuild-btn-auto');
        if (btn) {
            btn.textContent = estado.auto ? 'Parar automático' : 'Ativar automático';
            btn.className = 'twbuild-btn ' + (estado.auto ? 'twbuild-btn-danger' : 'twbuild-btn-primary');
        }
        ui.updateStat('twbuild-stat-auto', estado.auto ? 'Ligado' : 'Desligado');
    }
    // Ligar/desligar cientes do modo (v1.7):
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
            if (liderVivo()) log('Automático ligado pelo painel — o motor roda na aba do jogo.', COR.verde);
            else log('Automático ligado, mas parado — nenhuma aba do jogo aberta. Abra uma tela do jogo pra o motor assumir.', COR.amarelo);
            atualizarStatusMotor();
            return;
        }
        log('Modo automático ligado — seguindo a ordem de prioridade.', COR.verde);
        if (souLider) { iniciarVigia(); cicloAuto(); }
    }
    function desligarAuto(motivo) {
        estado.auto = false; salvar();
        runtimePatch(rt => { rt.auto = false; rt.proximaVerificacao = null; });
        if (MODO_PAINEL) {
            enviarComando('desligar', { motivo: motivo || null });
            pintarBotaoAuto();
            if (motivo) log('Automático desligado: ' + motivo, COR.amarelo);
            atualizarStatusMotor();
            return;
        }
        pararVigia();
        if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
        pintarBotaoAuto();
        atualizarRotuloBotao();
        ui.updateStat('twbuild-stat-prox', '—');
        const prox = document.getElementById('twbuild-prox');
        if (prox) prox.textContent = '';
        if (motivo) log('Automático desligado: ' + motivo, COR.amarelo);
    }

    // ============================================================
    // SERVIÇO DE FUNDO (v1.7) — comandos, sincronização e liderança
    // ============================================================
    async function tratarComando(cmd) {
        const expirado = cmd.expiraEm && Date.now() > cmd.expiraEm;
        if (cmd.tipo === 'ligar') {
            if (!estado.auto) { estado.auto = true; salvar(); runtimePatch(rt => { rt.auto = true; }); log('Automático ligado pelo painel.', COR.verde); iniciarVigia(); cicloAuto(); }
            else if (!timerAuto && !cicloRodando) { iniciarVigia(); cicloAuto(); }
        } else if (cmd.tipo === 'desligar') {
            if (estado.auto) desligarAuto(cmd.motivo || 'desligado pelo painel');
            else runtimePatch(rt => { rt.auto = false; rt.proximaVerificacao = null; });
        } else if (cmd.tipo === 'forcar') {
            if (expirado) { log('Comando de verificação chegou velho demais — ignorado.', COR.amarelo); return; }
            if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
            executarForcar();
        } else if (cmd.tipo === 'construir') {
            if (expirado) { log('Comando de construir chegou velho demais — ignorado.', COR.amarelo); return; }
            await atualizar(); // releitura fresca antes do POST, como no ciclo
            if (dados && !dados.sessaoErro) await acaoConstruir(cmd.buildingId);
        } else if (cmd.tipo === 'config') {
            carregar(); // painel mexeu na configuração: relê da chave de sempre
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
    function sincronizarAutoComStorage() {
        if (!souLider) return;
        const antes = estado.auto;
        carregar();
        if (estado.auto === antes) return;
        if (estado.auto) { runtimePatch(rt => { rt.auto = true; }); log('Automático ligado — retomando.', COR.verde); iniciarVigia(); cicloAuto(); }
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
            if (window.__twlabOrigemConstrucao === 'cache') log('Aviso: não consegui buscar a versão nova na Cloudflare — rodando da cópia local guardada (pode não ser a mais nova).', COR.amarelo);
            else if (window.__twlabOrigemConstrucao === 'cloudflare') log('Versão carregada da Cloudflare (fonte principal).');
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
        carregarFatores(); // v1.7.2: conjunto de edifícios do mundo (ordem/lista efetivas)
        carregarPerfilMundo(); // v1.7.2: perfil do mundo (loga uma vez, quando o cache nasce)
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
    // PAINEL (v1.7) — status ao vivo do runtime + espelho do log
    // ============================================================
    function atualizarStatusMotor() {
        if (!MODO_PAINEL) return;
        const lider = lerLider();
        const vivo = liderVivo(lider);
        const rt = lerRuntime();
        ui.updateStat('twbuild-stat-motor', vivo ? `Rodando — ${lider.tela}` : 'Parado — nenhuma aba do jogo aberta');
        ui.updateStat('twbuild-stat-auto', estado.auto ? 'Ligado' : 'Desligado');
        const prox = rt.proximaVerificacao;
        ui.updateStat('twbuild-stat-prox', (vivo && prox) ? prox.quando : '—');
        const proxEl = document.getElementById('twbuild-prox');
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
            atualizarStatusMotor();
            espelharLogRuntime();
        }, 2000);
        if (typeof window.addEventListener === 'function') window.addEventListener('storage', (e) => {
            if (e && (e.key === RUNTIME_KEY || e.key === LIDER_KEY)) { atualizarStatusMotor(); espelharLogRuntime(); }
        });
    }

    // ============================================================
    // GUIA DO PAINEL (v1.4) — lançador nas telas do jogo + dashboard na guia
    //
    // Nas telas do jogo, o carregador injeta só o botão "Construção"
    // (floatBtn do kit, padrão visual do UI Kit, sem emoji). Na guia do
    // painel (URL com o marcador — ver MODO GUIA), o dashboard é montado no
    // MODO NATIVO do kit: renderApp() apaga o document.body e os componentes
    // (header, configBar, statsStrip, toolbar, mainLayout com log lateral)
    // ocupam a tela cheia — era pra isso que o renderApp existia (é o padrão
    // dashboard do V12, o mesmo do Recrutamento v1.2). A montagem antiga do
    // painel flutuante (posição fixa, arrastar, minimizar, CSS próprio de
    // rolagem) SUMIU: sobra só o mínimo que o CSS nativo do kit não cobre —
    // o respiro do conteúdo. As linhas da lista de edifícios seguem com o
    // HTML de sempre, agora coloridas pelas variáveis do kit (ver COR).
    // ============================================================
    function injetarEstilosDashboard() {
        if (document.getElementById('twbuild-dash-style')) return;
        const st = document.createElement('style');
        st.id = 'twbuild-dash-style';
        st.textContent = `
            #twbuild-content { padding: 12px 16px; }
        `;
        document.head.appendChild(st);
    }

    // Modo jogo: só o botão lançador. Um clique abre (ou foca) a guia do
    // painel — window.open com nome fixo reaproveita a mesma guia.
    // O top 48 empilha o botão abaixo do "Recrutamento" do script irmão
    // (que usa o padrão de 10px do kit) quando os dois estão instalados.
    function montarBotaoLancador() {
        ui.injectStyles();
        // Botão dividido (decisão aprovada): o texto abre o painel; a
        // pílula ON/OFF na ponta é um interruptor que liga/desliga o
        // automático SEM abrir o painel (clique nela não propaga).
        ui.floatBtn(`<span id="twbuild-float-label">Construção · v${VERSAO}</span><span id="twbuild-float-switch" title="Ligar/desligar o automático" style="display:inline-block;margin-left:7px;padding:1px 8px;border-radius:999px;font-size:10px;font-weight:bold;letter-spacing:.5px;cursor:pointer;border:1px solid var(--twui-border);background:transparent;color:var(--twui-text-dim);">OFF</span>`, () => {
            const vid = window.game_data?.village?.id || estado.aldeiaId || null;
            window.open(urlPainel(location.href, vid), 'TWLabConstrucao');
        }, { top: 48 });
        const interruptor = document.getElementById('twbuild-float-switch');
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
    // Sinal discreto (decisão aprovada): o próprio botão lançador ganha
    // "· rodando" quando o automático está ligado E há uma aba líder viva,
    // e a pílula mostra ON/OFF pelo estado do automático.
    // Nada de painel novo nem texto extra na tela do jogo.
    function atualizarRotuloBotao() {
        const rotulo = document.getElementById('twbuild-float-label');
        if (!rotulo) return;
        const txt = (estado.auto && liderVivo()) ? `Construção · v${VERSAO} · rodando` : `Construção · v${VERSAO}`;
        if (rotulo.textContent !== txt) rotulo.textContent = txt;
        const interruptor = document.getElementById('twbuild-float-switch');
        if (interruptor) {
            const onTxt = estado.auto ? 'ON' : 'OFF';
            if (interruptor.textContent !== onTxt) interruptor.textContent = onTxt;
            interruptor.style.background = estado.auto ? 'var(--twui-green)' : 'transparent';
            interruptor.style.color = estado.auto ? '#101510' : 'var(--twui-text-dim)';
            interruptor.style.borderColor = estado.auto ? 'transparent' : 'var(--twui-border)';
        }
    }

    // Modo guia: o dashboard completo, no modo nativo do kit.
    function montarDashboard() {
        if (painel) return;
        ui.injectStyles();
        ui.renderApp(); // apaga o body da tela do jogo e cria o #twbuild-app em tela cheia
        painel = ui.app();
        injetarEstilosDashboard();
        document.title = `Painel de Construção Inteligente · v${VERSAO} · ${MUNDO}`;

        ui.header('TW Lab — Painel de Construção Inteligente', `v${VERSAO} · ${MUNDO}`);

        ui.configBar([
            { label: 'Aldeia', id: 'twbuild-cfg-aldeia', type: 'select', value: aldeiaAtualId(), options: aldeias.map(a => ({ value: a.id, label: `${a.nome} (${a.coord}) — ${fmtNum(a.pontos)} pts` })) },
            { label: 'Estratégia', id: 'twbuild-cfg-estrategia', type: 'select', value: estado.estrategia, options: Object.entries(ESTRATEGIAS).map(([k, e]) => ({ value: k, label: e.nome })) },
            { label: 'Verificar a cada', id: 'twbuild-cfg-intervalo', type: 'number', value: estado.intervaloSeg, min: 15, max: 600, step: 1, unit: 'segundos (base)' }
        ], (id, val) => {
            if (id === 'twbuild-cfg-aldeia') {
                estado.aldeiaId = parseInt(val) || null; salvar(); enviarComando('config'); atualizar();
            } else if (id === 'twbuild-cfg-estrategia') {
                const est = ESTRATEGIAS[val];
                if (!est) return;
                estado.estrategia = val;
                estado.ordem = [...est.ordem];
                IDS.forEach(x => { if (!estado.ordem.includes(x)) estado.ordem.push(x); });
                Object.assign(estado.alvos, est.alvos || {});
                salvar(); enviarComando('config'); render();
                log(`Estratégia aplicada: ${est.nome}`);
                avisoSaqueFarmador(); // v1.7.2: trocar pro Farmador em mundo sem saque avisa uma vez
            } else if (id === 'twbuild-cfg-intervalo') {
                estado.intervaloSeg = Math.max(15, Math.min(600, Math.round(val) || 30)); salvar(); enviarComando('config');
            }
        });

        ui.statsStrip([
            { title: 'Fila de construção', items: [{ icon: '', id: 'twbuild-stat-fila' }] },
            { title: 'Motor', items: [{ icon: '', id: 'twbuild-stat-motor' }] },
            { title: 'Automático', items: [{ icon: '', id: 'twbuild-stat-auto' }] },
            { title: 'Próxima verificação', items: [{ icon: '', id: 'twbuild-stat-prox' }] }
        ]);

        ui.toolbar(
            ui.btnHTML('twbuild-btn-atualizar', 'Atualizar', 'warning') +
            ui.btnHTML('twbuild-btn-auto', 'Ativar automático', 'primary'),
            `<span id="twbuild-prox" style="font-size:11px;"></span>`
        );

        ui.mainLayout(`
            <div id="twbuild-aldeia-nome" style="font-weight:bold;font-size:14px;">Aldeia</div>
            <div id="twbuild-recursos" style="font-size:11px;color:var(--twui-text-dim);margin:2px 0 10px;">carregando...</div>
            <div id="twbuild-recomendacao" style="background:var(--twui-bg-card);border:1px solid var(--twui-border);border-radius:8px;padding:9px;font-size:12px;margin-bottom:12px;">...</div>
            <div id="twbuild-lista" style="display:flex;flex-direction:column;gap:6px;"></div>`,
            'Registro de atividades'
        );

        // Eventos (v1.7): "Atualizar" relê a aldeia pra exibição E manda o
        // serviço forçar uma verificação; o botão do automático vira comando.
        document.getElementById('twbuild-btn-atualizar').addEventListener('click', () => {
            atualizar();
            if (liderVivo()) { enviarComando('forcar', { expiraEm: Date.now() + COMANDO_TTL_MS }); log('Comando enviado: forçar verificação na aba do jogo.'); }
            else log('Sem aba do jogo aberta: só atualizei a exibição — o motor está parado.', COR.amarelo);
        });
        document.getElementById('twbuild-btn-auto').addEventListener('click', () => estado.auto ? desligarAuto() : ligarAuto());

        pintarBotaoAuto();
        atualizarStatusMotor();
    }

    // ============================================================
    // INÍCIO (o carregador: dois modos — ver a seção MODO GUIA)
    // ============================================================
    carregar();
    if (MODO_INERTE) {
        // Guia do painel irmão (Recrutamento): nada roda nem aparece aqui —
        // um dashboard não flutua sobre o outro, e esta guia não é tela do jogo.
    } else if (MODO_SERVICO) {
        // Tela normal do jogo (v1.7): botão lançador + SERVIÇO DE FUNDO.
        // O motor roda aqui (se esta aba vencer a eleição de líder), sem
        // precisar da guia do painel aberta. Automático salvo como ligado
        // RETOMA SOZINHO ao assumir a liderança (decisão aprovada).
        montarBotaoLancador();
        iniciarServico();
    } else {
        // Guia do painel (v1.7): só JANELA E CONTROLE. O renderApp troca o
        // corpo da página pelo dashboard, que lê o runtime ao vivo, mostra o
        // log do serviço e manda comandos — mas NUNCA lidera nem roda ciclo.
        // Fechar esta guia não para mais nada.
        (async () => {
            aldeias = await minhasAldeias();
            const focoUrl = new URLSearchParams(location.search).get('village');
            if (focoUrl) estado.aldeiaId = parseInt(focoUrl) || estado.aldeiaId;
            if (!estado.aldeiaId) estado.aldeiaId = window.game_data?.village?.id || aldeias[0]?.id || null;
            if (estado.aldeiaId) salvar();
            await carregarFatores();
            montarDashboard();
            espelharLogRuntime(); // repõe o histórico do serviço antes das mensagens desta guia
            await carregarPerfilMundo(); // v1.7.2: perfil do mundo (loga uma vez, quando o cache nasce)
            avisoSaqueFarmador(); // v1.7.2: dashboard montado com Farmador em mundo sem saque avisa uma vez
            iniciarRefreshPainel();
            await atualizar();
            log('Painel pronto (guia própria) — aqui é só janela e controle: quem roda o motor é uma aba normal do jogo. Pode fechar esta guia que o motor continua.');
            if (window.__twlabOrigemConstrucao === 'cache') log('Aviso: não consegui buscar a versão nova na Cloudflare — rodando da cópia local guardada (pode não ser a mais nova).', COR.amarelo);
            else if (window.__twlabOrigemConstrucao === 'cloudflare') log('Versão carregada da Cloudflare (fonte principal).');
            atualizarStatusMotor();
            if (estado.auto && !liderVivo()) log('Automático está ligado, mas parado — nenhuma aba do jogo aberta.', COR.amarelo);
        })();
    }
})();
