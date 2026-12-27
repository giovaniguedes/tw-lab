// ============================================================
// TW Lab — MOTOR do Painel de Construção Inteligente · v1.5.0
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
    const VERSAO = '1.6.0'; // manter igual ao @version do cabeçalho do carregador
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
    // próprio mundo (get_building_info); se a leitura falhar, usa 1.2 (padrão do jogo)
    let FATORES_TEMPO = {};
    async function carregarFatores() {
        try {
            const res = await fetch('/interface.php?func=get_building_info', { credentials: 'same-origin' });
            if (!res.ok) return;
            const doc = new DOMParser().parseFromString(await res.text(), 'text/xml');
            doc.querySelectorAll('config > *').forEach(el => {
                const f = el.querySelector('build_time_factor');
                if (f) FATORES_TEMPO[el.tagName] = parseFloat(f.textContent) || 1.2;
            });
        } catch (e) { /* segue no padrão */ }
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
        for (const id of estado.ordem) {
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
        for (const id of estado.ordem) {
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
        ui.log(msg, tipo);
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

        // Lista de edifícios na ordem de prioridade
        const lista = document.getElementById('twbuild-lista');
        lista.innerHTML = '';
        estado.ordem.forEach((id, idx) => {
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
                    <button data-up="${idx}" title="Subir na prioridade" style="background:${COR.bg};border:1px solid ${COR.linha};color:${COR.dim};border-radius:4px;cursor:pointer;padding:2px 6px;">↑</button>
                    <button data-down="${idx}" title="Descer na prioridade" style="background:${COR.bg};border:1px solid ${COR.linha};color:${COR.dim};border-radius:4px;cursor:pointer;padding:2px 6px;">↓</button>
                    ${av.estado === 'pronto' && orderCount < SLOTS_FILA ? `<button data-build="${id}" style="background:${COR.acento};color:#000;border:none;border-radius:5px;padding:3px 9px;font-weight:bold;cursor:pointer;font-size:11px;">Construir</button>` : ''}
                </div>
                <div style="font-size:10px;color:${COR.dim}">${custo}</div>
                ${tempoTotal ? `<div style="font-size:10px;color:${COR.dim}">até o alvo ${estado.alvos[id] ?? 30}: ~${fmtDuracao(tempoTotal)} de obra</div>` : ''}
                <div style="font-size:10px;">${seloEstado(av)}</div>`;
            lista.appendChild(row);
        });

        painel.querySelectorAll('[data-build]').forEach(btn => btn.addEventListener('click', () => acaoConstruir(btn.dataset.build)));
        painel.querySelectorAll('[data-alvo]').forEach(inp => inp.addEventListener('change', () => {
            estado.alvos[inp.dataset.alvo] = Math.max(0, Math.min(30, parseInt(inp.value) || 0));
            salvar(); render();
        }));
        painel.querySelectorAll('[data-up]').forEach(btn => btn.addEventListener('click', () => mover(parseInt(btn.dataset.up), -1)));
        painel.querySelectorAll('[data-down]').forEach(btn => btn.addEventListener('click', () => mover(parseInt(btn.dataset.down), 1)));
    }

    function mover(idx, dir) {
        const j = idx + dir;
        if (j < 0 || j >= estado.ordem.length) return;
        [estado.ordem[idx], estado.ordem[j]] = [estado.ordem[j], estado.ordem[idx]];
        salvar(); render();
    }

    async function acaoConstruir(buildingId) {
        if (construindoAgora) return;
        construindoAgora = true;
        const vid = aldeiaAtualId();
        log(`Construindo ${EDIFICIOS[buildingId]}...`);
        const r = await construir(vid, buildingId, dados?.upgradeLink);
        if (r.ok) {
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
        const quando = new Date(Date.now() + delay).toLocaleTimeString('pt-BR');
        ui.updateStat('twbuild-stat-prox', quando);
        const prox = document.getElementById('twbuild-prox');
        if (prox) prox.textContent = `Próxima verificação: ${quando} (${modo})`;
        if (modo !== 'intervalo base') log(`Próxima verificação às ${quando} (${modo}).`);
        timerAuto = setTimeout(cicloAuto, delay);
    }
    async function cicloAuto() {
        if (!estado.auto) return;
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
        agendarAuto(sug, construiu);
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
    function ligarAuto() {
        estado.auto = true; salvar();
        pintarBotaoAuto();
        log('Modo automático ligado — seguindo a ordem de prioridade.', COR.verde);
        iniciarVigia();
        cicloAuto();
    }
    function desligarAuto(motivo) {
        estado.auto = false; salvar();
        pararVigia();
        if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
        pintarBotaoAuto();
        ui.updateStat('twbuild-stat-prox', '—');
        const prox = document.getElementById('twbuild-prox');
        if (prox) prox.textContent = '';
        if (motivo) log('Automático desligado: ' + motivo, COR.amarelo);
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
        ui.floatBtn('Construção', () => {
            const vid = window.game_data?.village?.id || estado.aldeiaId || null;
            window.open(urlPainel(location.href, vid), 'TWLabConstrucao');
        }, { top: 48 });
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
                estado.aldeiaId = parseInt(val) || null; salvar(); atualizar();
            } else if (id === 'twbuild-cfg-estrategia') {
                const est = ESTRATEGIAS[val];
                if (!est) return;
                estado.estrategia = val;
                estado.ordem = [...est.ordem];
                IDS.forEach(x => { if (!estado.ordem.includes(x)) estado.ordem.push(x); });
                Object.assign(estado.alvos, est.alvos || {});
                salvar(); render();
                log(`Estratégia aplicada: ${est.nome}`);
            } else if (id === 'twbuild-cfg-intervalo') {
                estado.intervaloSeg = Math.max(15, Math.min(600, Math.round(val) || 30)); salvar();
            }
        });

        ui.statsStrip([
            { title: 'Fila de construção', items: [{ icon: '', id: 'twbuild-stat-fila' }] },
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

        // Eventos
        document.getElementById('twbuild-btn-atualizar').addEventListener('click', atualizar);
        document.getElementById('twbuild-btn-auto').addEventListener('click', () => estado.auto ? desligarAuto() : ligarAuto());

        pintarBotaoAuto();
    }

    // ============================================================
    // INÍCIO (o carregador: dois modos — ver a seção MODO GUIA)
    // ============================================================
    carregar();
    if (!MODO_GUIA) {
        // Tela normal do jogo: só o botão "Construção" que abre a guia.
        // Nada de leitura, motor ou painel aqui — o trabalho é todo da guia.
        // (Se o automático ficou ligado, ele NÃO retoma nesta tela: retoma
        // quando a guia do painel abrir/recarregar, que é onde o motor roda.)
        // Na guia de outro painel do lab (Recrutamento), nem o botão entra:
        // um dashboard não flutua sobre o outro.
        if (!ehGuiaDeOutroPainel()) montarBotaoLancador();
    } else {
        // Guia do painel: a página por baixo é o game.php padrão (que traz o
        // game_data, como no dashboard do V12) — o renderApp troca o corpo
        // dela pelo dashboard e o motor roda aqui dentro. Mantenha a guia
        // aberta: fechou a guia, parou o motor.
        (async () => {
            aldeias = await minhasAldeias();
            const focoUrl = new URLSearchParams(location.search).get('village');
            if (focoUrl) estado.aldeiaId = parseInt(focoUrl) || estado.aldeiaId;
            if (!estado.aldeiaId) estado.aldeiaId = window.game_data?.village?.id || aldeias[0]?.id || null;
            if (estado.aldeiaId) salvar();
            await carregarFatores();
            montarDashboard();
            await atualizar();
            log('Painel pronto (guia própria). Escolha a estratégia ou construa manualmente pelos botões. Mantenha esta guia aberta: é aqui que o motor roda.');
            if (window.__twlabOrigemConstrucao === 'cache') log('Aviso: não consegui buscar a versão nova na Cloudflare — rodando da cópia local guardada (pode não ser a mais nova).', COR.amarelo);
            else if (window.__twlabOrigemConstrucao === 'cloudflare') log('Versão carregada da Cloudflare (fonte principal).');
            if (estado.auto) ligarAuto(); // retoma com um ciclo fresco
        })();
    }
})();
