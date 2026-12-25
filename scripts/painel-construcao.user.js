// ==UserScript==
// @name         TW Lab — Painel de Construção Inteligente
// @namespace    https://github.com/giovaniguedes/tw-lab
// @version      1.3.0
// @downloadURL  https://raw.githubusercontent.com/giovaniguedes/tw-lab/main/scripts/painel-construcao.user.js
// @updateURL    https://raw.githubusercontent.com/giovaniguedes/tw-lab/main/scripts/painel-construcao.user.js
// @description  Painel interativo de construção: custos, tempo até poder pagar, sugestão da próxima obra, guardiões de fazenda/armazém e modo automático seguro. Feito no tw-lab.
// @match        https://*.tribalwars.com.br/game.php*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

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
    const VERSAO = '1.3.0'; // manter igual ao @version do cabeçalho
    const STORAGE_KEY = 'twlab_builder_' + MUNDO;
    const SLOTS_FILA = 2; // fila padrão sem premium; o jogo recusa além disso e o painel trata o erro

    let estado = {
        estrategia: 'farmador',
        ordem: [...ESTRATEGIAS.farmador.ordem],
        alvos: alvosPadrao(),
        auto: false,
        intervaloSeg: 30,
        minimizado: false,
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

    async function fetchAldeia(villageId) {
        const res = await fetch(`/game.php?village=${villageId}&screen=main`, { credentials: 'same-origin' });
        if (!res.ok) return null;
        const html = await res.text();
        const buildings = extrairObjeto(html, 'BuildingMain.buildings = ');
        if (!buildings) return null;
        const oc = html.match(/BuildingMain\.order_count\s*=\s*(\d+)/);
        const up = html.match(/upgrade_building_link\s*=\s*'([^']+)'/);
        return { buildings, orderCount: oc ? parseInt(oc[1]) : 0, upgradeLink: up ? up[1] : null, fimFila: extrairFimFila(html) };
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
    function recursosAtuais() {
        const v = window.game_data?.village || {};
        const num = (el) => { const n = document.getElementById(el); return n ? parseInt(n.textContent.replace(/\D/g, '')) || 0 : null; };
        return {
            wood: num('wood') ?? Math.floor(v.wood || 0),
            stone: num('stone') ?? Math.floor(v.stone || 0),
            iron: num('iron') ?? Math.floor(v.iron || 0),
            pop: num('pop_current') ?? Math.floor(v.pop || 0),
            popMax: num('pop_max') ?? Math.floor(v.pop_max || 0),
            storageMax: num('storage') ?? Math.floor(v.storage_max || 0),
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
    const COR = { bg: '#171310', card: '#211a15', linha: '#3a2f26', texto: '#e8ded2', dim: '#a2937f', acento: '#e67e22', verde: '#4caf6d', vermelho: '#e05b4b', amarelo: '#d9a441' };
    let painel = null, dados = null, aldeias = [], timerAuto = null, construindoAgora = false;
    let esperaAlvo = null, vigiaTimer = null; // vigia de recursos (v1.3.0)

    function log(msg, cor) {
        const el = document.getElementById('twlab-log');
        if (!el) return;
        const t = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        const div = document.createElement('div');
        div.innerHTML = `<span style="color:${COR.dim}">${t}</span> <span style="color:${cor || COR.texto}">${msg}</span>`;
        el.prepend(div);
        while (el.children.length > 30) el.removeChild(el.lastChild);
    }

    function aldeiaAtualId() {
        return estado.aldeiaId || window.game_data?.village?.id || null;
    }

    async function atualizar() {
        const vid = aldeiaAtualId();
        if (!vid) return;
        const d = await fetchAldeia(vid);
        if (!d) { log('Não consegui ler a tela de construção desta aldeia.', COR.vermelho); return; }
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
        const ehAtual = vid === window.game_data?.village?.id;
        const rec = recursosAtuais();
        const { buildings, orderCount } = dados;
        const info = aldeias.find(a => a.id === vid) || { nome: window.game_data?.village?.name || 'Aldeia', coord: window.game_data?.village?.coord || '' };

        document.getElementById('twlab-aldeia-nome').textContent = `${info.nome} (${info.coord})`;
        document.getElementById('twlab-recursos').innerHTML = ehAtual
            ? `Madeira <b>${fmtNum(rec.wood)}</b> · Argila <b>${fmtNum(rec.stone)}</b> · Ferro <b>${fmtNum(rec.iron)}</b> · Armazém <b>${fmtNum(rec.storageMax)}</b> · Pop <b>${fmtNum(rec.pop)}/${fmtNum(rec.popMax)}</b>`
            : 'Recursos ao vivo só aparecem na aldeia aberta na tela — troquei a leitura pra aldeia selecionada.';
        document.getElementById('twlab-fila').textContent = `Fila: ${orderCount}/${SLOTS_FILA} ${orderCount >= SLOTS_FILA ? '(cheia)' : ''}`;

        // Recomendação
        const recBox = document.getElementById('twlab-recomendacao');
        const sugestao = orderCount < SLOTS_FILA ? recomendar(buildings, rec, ehAtual) : null;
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
        const lista = document.getElementById('twlab-lista');
        lista.innerHTML = '';
        estado.ordem.forEach((id, idx) => {
            const b = buildings[id];
            if (!b && !EDIFICIOS[id]) return;
            const av = avaliar(b, rec, ehAtual);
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
        const prox = document.getElementById('twlab-prox');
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
                const ehAtual = aldeiaAtualId() === window.game_data?.village?.id;
                sug = recomendar(dados.buildings, rec, ehAtual);
                if (dados.orderCount < SLOTS_FILA && sug && !sug.esperar) { await acaoConstruir(sug.id); construiu = true; }
            }
        } catch (e) { log('Erro no ciclo automático: ' + e.message, COR.vermelho); }
        agendarAuto(sug, construiu);
    }
    // Vigia de recursos (v1.3.0): leitura LOCAL dos contadores do topo da
    // página a cada 20s, sem chamar o servidor. Se o custo da obra em espera
    // completar antes do despertador (ex.: coleta que voltou), acorda o ciclo.
    function vigiaRecursosTick() {
        if (!estado.auto || !esperaAlvo) return;
        if (String(aldeiaAtualId()) !== String(estado.aldeiaId)) return; // contadores são da aldeia aberta na tela
        const rec = recursosAtuais();
        if (rec.wood >= esperaAlvo.wood && rec.stone >= esperaAlvo.stone && rec.iron >= esperaAlvo.iron) {
            log('Recursos completaram antes do previsto — verificando agora.', COR.verde);
            esperaAlvo = null;
            if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
            cicloAuto();
        }
    }
    function iniciarVigia() { if (!vigiaTimer) vigiaTimer = setInterval(vigiaRecursosTick, 20000); }
    function pararVigia() { if (vigiaTimer) { clearInterval(vigiaTimer); vigiaTimer = null; } esperaAlvo = null; }
    function ligarAuto() {
        estado.auto = true; salvar();
        const btn = document.getElementById('twlab-auto');
        if (btn) { btn.textContent = 'Auto: LIGADO'; btn.style.background = COR.verde; }
        log('Modo automático ligado — seguindo a ordem de prioridade.', COR.verde);
        iniciarVigia();
        cicloAuto();
    }
    function desligarAuto(motivo) {
        estado.auto = false; salvar();
        pararVigia();
        if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
        const btn = document.getElementById('twlab-auto');
        if (btn) { btn.textContent = 'Auto: desligado'; btn.style.background = COR.card; }
        const prox = document.getElementById('twlab-prox');
        if (prox) prox.textContent = '';
        if (motivo) log('Automático desligado: ' + motivo, COR.amarelo);
    }

    // ============================================================
    // MONTAGEM DO PAINEL
    // ============================================================
    function criarPainel() {
        if (painel) return;
        painel = document.createElement('div');
        painel.id = 'twlab-painel';
        painel.style.cssText = `position:fixed;top:90px;right:12px;width:330px;max-height:86vh;overflow-y:auto;background:${COR.bg};border:1px solid ${COR.acento};border-radius:12px;z-index:99999;color:${COR.texto};font-family:'Segoe UI',Arial,sans-serif;font-size:12px;box-shadow:0 8px 30px rgba(0,0,0,.5);`;
        painel.innerHTML = `
            <div id="twlab-header" style="background:${COR.card};padding:10px 12px;border-radius:11px 11px 0 0;display:flex;align-items:center;gap:8px;cursor:move;border-bottom:1px solid ${COR.linha};user-select:none;">
                <span style="font-weight:bold;color:${COR.acento};font-size:13px;flex:1;">TW Lab — Construção <span style="font-size:11px;">v${VERSAO}</span></span>
                <span style="font-size:10px;color:${COR.dim}">${MUNDO}</span>
                <button id="twlab-min" style="background:${COR.bg};border:1px solid ${COR.linha};color:${COR.texto};width:24px;height:24px;border-radius:6px;cursor:pointer;">${estado.minimizado ? '+' : '−'}</button>
            </div>
            <div id="twlab-body" style="padding:12px;display:${estado.minimizado ? 'none' : 'flex'};flex-direction:column;gap:10px;">
                <div>
                    <div id="twlab-aldeia-nome" style="font-weight:bold;font-size:13px;">Aldeia</div>
                    <div id="twlab-recursos" style="font-size:11px;color:${COR.dim};margin-top:2px;">carregando...</div>
                    <div style="display:flex;gap:6px;margin-top:6px;align-items:center;">
                        <span id="twlab-fila" style="font-size:11px;color:${COR.dim};flex:1;">Fila: —</span>
                        <button id="twlab-atualizar" style="background:${COR.card};border:1px solid ${COR.linha};color:${COR.texto};border-radius:6px;padding:4px 10px;cursor:pointer;">Atualizar</button>
                    </div>
                    <select id="twlab-aldeia-sel" style="width:100%;margin-top:6px;background:${COR.bg};border:1px solid ${COR.linha};color:${COR.texto};border-radius:6px;padding:5px;font-size:11px;"></select>
                </div>
                <div id="twlab-recomendacao" style="background:${COR.card};border:1px solid ${COR.linha};border-radius:8px;padding:9px;font-size:12px;">...</div>
                <div style="display:flex;gap:6px;align-items:center;">
                    <select id="twlab-estrategia" style="flex:1;background:${COR.bg};border:1px solid ${COR.linha};color:${COR.texto};border-radius:6px;padding:6px;font-size:11px;">
                        ${Object.entries(ESTRATEGIAS).map(([k, e]) => `<option value="${k}" ${k === estado.estrategia ? 'selected' : ''}>${e.nome}</option>`).join('')}
                    </select>
                    <button id="twlab-auto" style="border:1px solid ${COR.linha};border-radius:6px;padding:6px 10px;cursor:pointer;font-size:11px;font-weight:bold;background:${estado.auto ? COR.verde : COR.card};color:${estado.auto ? '#000' : COR.texto};">Auto: ${estado.auto ? 'LIGADO' : 'desligado'}</button>
                </div>
                <div style="display:flex;gap:6px;align-items:center;font-size:11px;color:${COR.dim};">
                    <span>Verificar a cada</span>
                    <input id="twlab-intervalo" type="number" value="${estado.intervaloSeg}" min="15" max="600" style="width:56px;background:${COR.bg};border:1px solid ${COR.linha};color:${COR.texto};border-radius:4px;text-align:center;padding:3px;">
                    <span>segundos (base)</span>
                </div>
                <div id="twlab-prox" style="font-size:11px;color:${COR.dim};min-height:13px;"></div>
                <div id="twlab-lista" style="display:flex;flex-direction:column;gap:6px;"></div>
                <div>
                    <div style="font-size:10px;color:${COR.dim};text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px;">Registro</div>
                    <div id="twlab-log" style="background:${COR.card};border:1px solid ${COR.linha};border-radius:6px;padding:7px;font-size:10px;max-height:110px;overflow-y:auto;display:flex;flex-direction:column;gap:2px;"></div>
                </div>
            </div>`;
        document.body.appendChild(painel);

        // Barra de rolagem fina e personalizada (painel e registro)
        if (!document.getElementById('twlab-scrollbar-style')) {
            const st = document.createElement('style');
            st.id = 'twlab-scrollbar-style';
            st.textContent = `
                #twlab-painel { overflow-x: hidden; }
                #twlab-painel * { box-sizing: border-box; }
                #twlab-painel, #twlab-log { scrollbar-width: thin; scrollbar-color: ${COR.acento} ${COR.bg}; }
                #twlab-painel::-webkit-scrollbar, #twlab-log::-webkit-scrollbar { width: 6px; height: 6px; }
                #twlab-painel::-webkit-scrollbar-track, #twlab-log::-webkit-scrollbar-track { background: ${COR.bg}; border-radius: 3px; }
                #twlab-painel::-webkit-scrollbar-thumb, #twlab-log::-webkit-scrollbar-thumb { background: ${COR.linha}; border-radius: 3px; }
                #twlab-painel::-webkit-scrollbar-thumb:hover, #twlab-log::-webkit-scrollbar-thumb:hover { background: ${COR.acento}; }
                #twlab-painel::-webkit-scrollbar-corner, #twlab-log::-webkit-scrollbar-corner { background: transparent; }
            `;
            document.head.appendChild(st);
        }

        document.getElementById('twlab-min').addEventListener('click', () => {
            estado.minimizado = !estado.minimizado; salvar();
            document.getElementById('twlab-body').style.display = estado.minimizado ? 'none' : 'flex';
            document.getElementById('twlab-min').textContent = estado.minimizado ? '+' : '−';
        });
        document.getElementById('twlab-atualizar').addEventListener('click', atualizar);
        document.getElementById('twlab-auto').addEventListener('click', () => estado.auto ? desligarAuto() : ligarAuto());
        document.getElementById('twlab-intervalo').addEventListener('change', (e) => {
            estado.intervaloSeg = Math.max(15, Math.min(600, parseInt(e.target.value) || 30)); salvar();
        });
        document.getElementById('twlab-estrategia').addEventListener('change', (e) => {
            const est = ESTRATEGIAS[e.target.value];
            if (!est) return;
            estado.estrategia = e.target.value;
            estado.ordem = [...est.ordem];
            IDS.forEach(id => { if (!estado.ordem.includes(id)) estado.ordem.push(id); });
            Object.assign(estado.alvos, est.alvos || {});
            salvar(); render();
            log(`Estratégia aplicada: ${est.nome}`);
        });
        document.getElementById('twlab-aldeia-sel').addEventListener('change', (e) => {
            estado.aldeiaId = parseInt(e.target.value) || null; salvar(); atualizar();
        });

        // arrastar o painel
        const header = document.getElementById('twlab-header');
        let drag = false, sx, sy, sl, st;
        header.addEventListener('mousedown', (e) => {
            if (e.target.id === 'twlab-min') return;
            drag = true; sx = e.clientX; sy = e.clientY;
            const r = painel.getBoundingClientRect(); sl = r.left; st = r.top;
            painel.style.left = sl + 'px'; painel.style.top = st + 'px'; painel.style.right = 'auto';
            e.preventDefault();
        });
        document.addEventListener('mousemove', (e) => {
            if (!drag) return;
            painel.style.left = Math.max(0, Math.min(sl + (e.clientX - sx), window.innerWidth - 340)) + 'px';
            painel.style.top = Math.max(0, Math.min(st + (e.clientY - sy), window.innerHeight - 60)) + 'px';
        });
        document.addEventListener('mouseup', () => { drag = false; });
    }

    // ============================================================
    // INÍCIO
    // ============================================================
    carregar();
    criarPainel();
    (async () => {
        aldeias = await minhasAldeias();
        const sel = document.getElementById('twlab-aldeia-sel');
        if (sel) {
            sel.innerHTML = aldeias.map(a => `<option value="${a.id}">${a.nome} (${a.coord}) — ${fmtNum(a.pontos)} pts</option>`).join('');
            const atual = aldeiaAtualId();
            if (atual) sel.value = atual;
            if (!estado.aldeiaId && window.game_data?.village?.id) { estado.aldeiaId = window.game_data.village.id; salvar(); }
        }
        await carregarFatores();
        await atualizar();
        log('Painel pronto. Escolha a estratégia ou construa manualmente pelos botões.');
        if (estado.auto) ligarAuto();
    })();
})();
