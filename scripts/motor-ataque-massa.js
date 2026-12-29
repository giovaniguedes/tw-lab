// ============================================================
// TW Lab — MOTOR do Ataque em Massa · v1.0.0
//
// Este arquivo NÃO é um userscript: quem carrega ele é o carregador
// fino instalado no Tampermonkey (scripts/ataque-em-massa.user.js),
// que a cada abertura de página busca o UI Kit (lib/tw-ui-kit.js) e
// este motor na Cloudflare, injeta os dois no contexto da página (kit
// primeiro) e executa. Se a busca falhar, o carregador injeta a
// última cópia boa guardada — e aí este motor avisa no log do painel
// que está rodando da cópia (window.__twlabOrigemAtaqueMassa).
//
// Desenho: DESENHO-ATAQUE-EM-MASSA.md (aprovado em 2026-12-28).
// Arquitetura espelhada nos irmãos (Construção v1.7.2, Recrutamento
// v1.5.2): serviço de fundo em qualquer aba do jogo com eleição de
// líder, painel em guia própria só como janela/controle, botão
// lançador dividido com interruptor ON/OFF.
// ============================================================

(function () {
    'use strict';

    // O UI Kit vem do lib/ do próprio tw-lab: quem injeta ele nesta página,
    // antes do motor, é o CARREGADOR (o .user.js fino do Tampermonkey).
    if (typeof TWUI === 'undefined') {
        console.error('[TW Lab Ataque em Massa] TWUI Kit não encontrado — o carregador não injetou o lib/tw-ui-kit.js.');
        return;
    }
    const ui = TWUI.create('twfarm');

    // ============================================================
    // UNIDADES (sem paladino e sem nobre — mesma decisão dos irmãos:
    // paladino é um por aldeia e nobre não é tropa de farm)
    // ============================================================
    const UNIDADES = {
        spear:    { nome: 'Lanceiro',      patterns: ['Lanceiro', 'lanceiro'] },
        sword:    { nome: 'Espadachim',    patterns: ['Espadachim', 'espadachim'] },
        axe:      { nome: 'Bárbaro',       patterns: ['Bárbaro', 'bárbaro', 'Barbaro', 'barbaro'] },
        archer:   { nome: 'Arqueiro',      patterns: ['Arqueiro', 'arqueiro'] },
        spy:      { nome: 'Explorador',    patterns: ['Explorador', 'explorador'] },
        light:    { nome: 'Cav. Leve',     patterns: ['Cavalaria leve', 'Cav. Leve'] },
        marcher:  { nome: 'Cav. Arqueira', patterns: ['Arqueiro a cavalo', 'Cav. Arqueira', 'marcher'] },
        heavy:    { nome: 'Cav. Pesada',   patterns: ['Cavalaria pesada', 'Cav. Pesada'] },
        ram:      { nome: 'Aríete',        patterns: ['Aríete', 'ariete', 'Ariete'] },
        catapult: { nome: 'Catapulta',     patterns: ['Catapulta', 'catapulta'] }
    };
    function iconeUnidade(u) {
        return `https://dsgvo.tribalwars.com.br/graphic/unit/unit_${u}.png`;
    }

    // ============================================================
    // ESTADO (por mundo/servidor)
    // ============================================================
    const MUNDO = location.host.split('.')[0];
    const VERSAO = '1.0.6'; // v1.0.6: anti-repetição — revalida liderança e o descanso do alvo (estado fresco) antes de CADA envio + expiração do líder 15s→90s (aba em 2º plano não é mais dada como morta); v1.0.5: rechecagem de 5 min na espera; v1.0.4: rótulo chegada/retorno; v1.0.3: ao assumir, ciclo novo; v1.0.2: exatamente o configurado, piso de 5 hab
    const STORAGE_KEY = 'twlab_farm_' + MUNDO;
    const MAPCACHE_KEY = 'twlab_mapcache_farm_' + MUNDO;
    const MAP_TTL_MS = 10 * 60 * 1000; // village.txt: 10 min de cache (o desenho pede TTL razoável)

    function estadoInicial() {
        return {
            aldeiaId: null,          // aldeia ativa (a que farma — v1 é uma só)
            auto: false,
            raio: 15,                // campos ao redor da aldeia ativa (alvos automáticos)
            intervaloSeg: 5,         // segundos entre um envio e outro (piso = attack_gap do mundo)
            revisitaMin: 15,         // minutos mínimos entre visitas ao mesmo alvo
            ordemFila: 'distancia',  // 'distancia' | 'resultado' (cheios primeiro)
            modo: 'fixo',            // 'fixo' | 'relatorio'
            modeloFixo: { light: 5 },// composição do modo fixo (ponto de partida — ele edita no painel)
            unidadeCarga: '',        // '' = automática (cav. leve; sem ela, a de maior carga do mundo)
            margemPct: 20,           // margem do modo relatório sobre os recursos vistos
            alvosManuais: {},        // { 'x|y': { tipo: 'jogador'|'barbara', em } }
            exclusoes: [],           // ['x|y'] — some qualquer alvo, automático ou manual
            estadosAlvos: {},        // { 'x|y': { ultimaVisita, ultimoResultado, ultimoSaque, ultimaCarga, ultimaQtd, recursosVistos, vazioSeguidas, desativado, proximaVisita } }
            relatoriosLidos: [],     // ids de relatórios já processados (não relê tudo a cada ciclo)
            ataquesSessao: 0,
            ataquesTotal: 0,
            ciclos: 0
        };
    }
    let estado = estadoInicial();

    function salvar() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(estado)); } catch (e) {} }
    function carregar() {
        try {
            const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
            if (s && typeof s === 'object') estado = Object.assign(estadoInicial(), s);
            if (!estado.modeloFixo || typeof estado.modeloFixo !== 'object') estado.modeloFixo = {};
            if (!estado.alvosManuais || typeof estado.alvosManuais !== 'object') estado.alvosManuais = {};
            if (!Array.isArray(estado.exclusoes)) estado.exclusoes = [];
            if (!estado.estadosAlvos || typeof estado.estadosAlvos !== 'object') estado.estadosAlvos = {};
            if (!Array.isArray(estado.relatoriosLidos)) estado.relatoriosLidos = [];
        } catch (e) {}
    }

    // Estado de um alvo (cria o registro vazio se ainda não existe)
    function estadoAlvo(coord) {
        if (!estado.estadosAlvos[coord]) {
            estado.estadosAlvos[coord] = {
                ultimaVisita: 0, ultimoResultado: null, ultimoSaque: 0,
                ultimaCarga: 0, ultimaQtd: 0, recursosVistos: null,
                vazioSeguidas: 0, desativado: false, proximaVisita: 0
            };
        }
        return estado.estadosAlvos[coord];
    }
    // Intervalo de revisita deste alvo: o dobro quando ele esfriou
    // (2 vazios seguidos) — decisão do desenho, seção 3.
    function revisitaMs(est) {
        const base = Math.max(1, estado.revisitaMin || 15) * 60 * 1000;
        return (est && est.vazioSeguidas >= 2) ? base * 2 : base;
    }

    // ============================================================
    // MODO GUIA — o painel vive numa guia própria (marcador
    // `twfarm=dashboard` na URL, mesmo mecanismo dos irmãos).
    // Nas guias dos painéis irmãos (twbuild/twrecruit) este motor
    // fica INERTE: um dashboard não flutua sobre o outro.
    // ============================================================
    function ehGuiaPainel(href) {
        href = href || location.href;
        return /[?&]twfarm=dashboard(?:&|#|$)/.test(href);
    }
    function ehGuiaIrma(href) {
        href = href || location.href;
        return /[?&]twbuild=dashboard(?:&|#|$)/.test(href) || /[?&]twrecruit=dashboard(?:&|#|$)/.test(href);
    }
    function urlPainel(href, villageId) {
        const u = new URL(href || location.href);
        const params = new URLSearchParams();
        if (villageId) params.set('village', villageId);
        params.set('twfarm', 'dashboard');
        return u.origin + u.pathname + '?' + params.toString();
    }

    const MODO_GUIA = ehGuiaPainel();

    // ============================================================
    // RUNTIME COMPARTILHADO + LIDERANÇA (espelho dos irmãos v1.5/v1.7)
    //
    //  - SERVIÇO: nas telas NORMAIS do jogo, o motor roda aqui —
    //    disputando a liderança entre abas: só UMA aba lidera.
    //  - PAINEL: a guia twfarm=dashboard é só janela/controle. Mostra o
    //    runtime ao vivo, escreve comandos e NUNCA lidera nem envia.
    //  - INERTE: nas guias dos painéis irmãos, nada roda nem aparece.
    //
    // Comunicação entre abas = localStorage (mesma origem):
    //  - RUNTIME_KEY: estado vivo (líder, último ciclo, próxima
    //    verificação, automático, pausado por anti-bot, contadores,
    //    log em anel de ~50 linhas e a fila de comandos do painel).
    //  - LIDER_KEY: {aba, batimento, tela, desde} — batimento a cada
    //    5s, expira em 90s sem renovar (v1.0.6: 15s era pouco — o
    //    Chrome estrangula o timer da aba em segundo plano e a líder
    //    parecia morta, gerando liderança duplicada; fechar a aba
    //    continua trocando na hora, pois ela apaga a chave ao sair).
    // As chaves são próprias do Farm: os três líderes do lab são
    // independentes e podem morar em abas diferentes.
    // ============================================================
    const MODO_PAINEL = MODO_GUIA;
    const MODO_INERTE = !MODO_GUIA && ehGuiaIrma();
    const MODO_SERVICO = !MODO_GUIA && !MODO_INERTE;
    const RUNTIME_KEY = 'twlab_runtime_farm_' + MUNDO;
    const LIDER_KEY = 'twlab_lider_farm_' + MUNDO;
    const ABA_SESSION_KEY = 'twlab_aba_farm_id';
    const LIDER_BATIMENTO_MS = 5000;
    const LIDER_EXPIRA_MS = 90000;
    const COMANDO_TTL_MS = 15000; // comando de ação imediata velho demais é ignorado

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
        return { versao: VERSAO, auto: !!estado.auto, lider: null, ultimoCiclo: null, proximaVerificacao: null, pausadoBot: false, contadores: { ciclos: 0, ataques: 0 }, seq: 0, log: [], comandos: [], atualizadoEm: 0 };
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

    function enviarComando(tipo, extra) {
        const cmd = Object.assign({ id: 'cmd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7), tipo, em: Date.now() }, extra || {});
        runtimePatch(rt => { rt.comandos.push(cmd); if (rt.comandos.length > 20) rt.comandos = rt.comandos.slice(-20); });
        return cmd;
    }

    // ============================================================
    // UTILIDADES (as mesmas dos irmãos)
    // ============================================================
    const esperar = (ms) => new Promise(r => setTimeout(r, ms));
    const jitter = (base, pct) => base * (1 + (Math.random() * 2 - 1) * (pct || 0.15));
    function fmtNum(n) { return (Math.floor(n) || 0).toLocaleString('pt-BR'); }
    function fmtDist(d) { return (Math.round(d * 10) / 10).toLocaleString('pt-BR'); }
    function log(msg, tipo) {
        const entrada = registrarLogRuntime(msg, tipo || 'info');
        if (MODO_PAINEL) { ui.log(msg, tipo || 'info'); ultimoSeqLogExibido = Math.max(ultimoSeqLogExibido, entrada.seq); }
    }

    // Extrai um objeto JS embutido no HTML (mesma técnica dos irmãos)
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
        if (url && /screen=login|index\.php/.test(url) && !/screen=place|screen=report/.test(url)) return true;
        return /<input[^>]+type="password"/i.test(html || '') || /id="login"/i.test(html || '');
    }

    // ============================================================
    // PERFIL DO MUNDO — get_config lido uma vez por mundo (o mesmo
    // carregarPerfilMundo dos irmãos v1.7.2/v1.5.2, com dois campos a
    // mais que o Farm precisa: fake_limit e attack_gap). O cache
    // `twlab_perfil_<mundo>` é COMPARTILHADO com os irmãos: se ele já
    // existir mas sem os campos do Farm (foi o Recrutamento/Construção
    // quem gravou), o Farm busca de novo e COMPLETA o cache — sem
    // repetir a linha de log do perfil.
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
    function parsePerfil(doc) {
        const raiz = doc.querySelector('config');
        if (!raiz) return null;
        const filho = (pai, tag) => { const n = pai ? pai.querySelector(tag) : null; return n ? n.textContent.trim() : null; };
        const num = tag => { const v = parseFloat(filho(raiz, tag)); return isNaN(v) ? null : v; };
        const flag = tag => { const v = filho(raiz, tag); return v == null ? null : (v === '1' ? 1 : 0); };
        const game = raiz.querySelector('game');
        const commands = raiz.querySelector('commands');
        const flagEm = (pai, tag) => { const v = filho(pai, tag); return v == null ? null : (v === '1' ? 1 : 0); };
        const numEm = (pai, tag) => { const v = parseFloat(filho(pai, tag)); return isNaN(v) ? null : v; };
        const snob = raiz.querySelector('snob');
        const goldTxt = filho(snob, 'gold');
        return {
            speed: num('speed'), unit_speed: num('unit_speed'), base_production: num('base_production'),
            archer: flag('archer'), church: flag('church'), watchtower: flag('watchtower'),
            hauls: flag('hauls'), scavenging: flag('scavenging'),
            snob_gold: goldTxt == null ? null : (goldTxt === '1' ? 1 : 0),
            fake_limit: numEm(game, 'fake_limit'),       // 1 = ataques valem ≥1% dos pontos do alvo
            attack_gap: numEm(commands, 'attack_gap')    // ms mínimos entre comandos (piso do intervalo)
        };
    }
    async function carregarPerfilMundo() {
        if (PERFIL_MUNDO) return PERFIL_MUNDO;
        let salvo = null;
        try { salvo = JSON.parse(localStorage.getItem(PERFIL_KEY) || 'null'); } catch (e) {}
        if (salvo && salvo.fake_limit !== undefined && salvo.attack_gap !== undefined) {
            PERFIL_MUNDO = salvo; return salvo; // cache completo: silêncio
        }
        try {
            const res = await fetch('/interface.php?func=get_config', { credentials: 'same-origin' });
            if (!res.ok) return salvo;
            const doc = new DOMParser().parseFromString(await res.text(), 'text/xml');
            const fresco = parsePerfil(doc);
            if (!fresco) return salvo;
            if (salvo) {
                // Cache dos irmãos sem os campos do Farm: completa e regrava, sem log.
                PERFIL_MUNDO = Object.assign({}, salvo, fresco);
                try { localStorage.setItem(PERFIL_KEY, JSON.stringify(PERFIL_MUNDO)); } catch (e) {}
                return PERFIL_MUNDO;
            }
            PERFIL_MUNDO = fresco;
            try { localStorage.setItem(PERFIL_KEY, JSON.stringify(fresco)); } catch (e) {}
            log(linhaPerfil(fresco)); // só na primeira busca: o cache acabou de nascer
            return fresco;
        } catch (e) { return salvo; }
    }

    // ============================================================
    // CUSTOS OFICIAIS DO MUNDO (get_unit_info) — igual ao dos irmãos,
    // com o campo que o Farm vive: `carry` (capacidade de carga).
    // ============================================================
    let CUSTOS = null; // { unidade: {wood, stone, iron, pop, build_time, carry} }
    async function carregarCustos() {
        if (CUSTOS) return CUSTOS;
        try {
            const res = await fetch('/interface.php?func=get_unit_info', { credentials: 'same-origin' });
            if (!res.ok) return null;
            const doc = new DOMParser().parseFromString(await res.text(), 'text/xml');
            const out = {};
            doc.querySelectorAll('config > *').forEach(el => {
                const g = (tag) => { const n = el.querySelector(tag); return n ? (parseFloat(n.textContent) || 0) : 0; };
                out[el.tagName.toLowerCase()] = { wood: g('wood'), stone: g('stone'), iron: g('iron'), pop: g('pop'), build_time: g('build_time'), carry: g('carry') };
            });
            if (!Object.keys(out).length) return null;
            CUSTOS = out;
            return out;
        } catch (e) { return null; }
    }
    // Unidades que existem neste mundo (config oficial ∩ unidades da v1)
    function unidadesDoMundo() {
        if (!CUSTOS) return Object.keys(UNIDADES);
        return Object.keys(UNIDADES).filter(u => CUSTOS[u]);
    }
    function popDe(comp) {
        return Object.entries(comp || {}).reduce((s, [u, n]) => s + (n || 0) * (CUSTOS?.[u]?.pop || 0), 0);
    }
    function cargaDe(comp) {
        return Object.entries(comp || {}).reduce((s, [u, n]) => s + (n || 0) * (CUSTOS?.[u]?.carry || 0), 0);
    }
    function qtdDe(comp) {
        return Object.values(comp || {}).reduce((s, n) => s + (n || 0), 0);
    }
    function resumoComp(comp) {
        return Object.entries(comp || {}).filter(([, n]) => n > 0)
            .map(([u, n]) => `${fmtNum(n)} ${UNIDADES[u]?.nome || u}`).join(' · ') || 'nada';
    }

    // ============================================================
    // DADOS DO MUNDO (village.txt) — fonte dos alvos automáticos e do
    // ajuste manual. Cache de 10 min (memória + localStorage): o
    // arquivo do mundo é grande e não muda de um ciclo pro outro.
    // Colunas: id, nome (url-encoded), x, y, player_id, points, rank.
    // ============================================================
    let DADOS_MUNDO = null; // { em, aldeias: [{id, nome, x, y, coord, player, pontos}] }
    function parseVillageTxt(txt) {
        return (txt || '').trim().split('\n').filter(Boolean).map(l => {
            const [id, name, x, y, player, points] = l.split(',');
            const xi = parseInt(x) || 0, yi = parseInt(y) || 0;
            return {
                id: parseInt(id) || 0,
                nome: decodeURIComponent((name || '').replace(/\+/g, ' ')),
                x: xi, y: yi, coord: `${xi}|${yi}`,
                player: parseInt(player) || 0,
                pontos: parseInt(points) || 0
            };
        }).filter(v => v.id > 0);
    }
    async function carregarDadosMundo(forcar) {
        if (!forcar && DADOS_MUNDO && (Date.now() - DADOS_MUNDO.em) < MAP_TTL_MS) return DADOS_MUNDO;
        if (!forcar) {
            try {
                const c = JSON.parse(localStorage.getItem(MAPCACHE_KEY) || 'null');
                if (c && c.txt && (Date.now() - c.em) < MAP_TTL_MS) {
                    DADOS_MUNDO = { em: c.em, aldeias: parseVillageTxt(c.txt) };
                    if (DADOS_MUNDO.aldeias.length) return DADOS_MUNDO;
                }
            } catch (e) {}
        }
        try {
            const res = await fetch('/map/village.txt', { credentials: 'same-origin' });
            if (!res.ok) return DADOS_MUNDO;
            const txt = await res.text();
            const aldeias = parseVillageTxt(txt);
            if (!aldeias.length) return DADOS_MUNDO;
            DADOS_MUNDO = { em: Date.now(), aldeias };
            try { localStorage.setItem(MAPCACHE_KEY, JSON.stringify({ em: DADOS_MUNDO.em, txt })); } catch (e) {}
            return DADOS_MUNDO;
        } catch (e) { return DADOS_MUNDO; }
    }
    function aldeiaAtivaId() {
        return estado.aldeiaId || window.game_data?.village?.id || null;
    }
    function aldeiaAtiva(dados) {
        const vid = aldeiaAtivaId();
        if (!dados || vid == null) return null;
        return dados.aldeias.find(a => String(a.id) === String(vid)) || null;
    }

    // ============================================================
    // LISTA DE ALVOS (desenho, seção 2)
    //  - automáticos: bárbaras (player 0) dentro do raio da aldeia ativa;
    //  - manuais: coordenadas que ele colou — bárbara fora do raio entra
    //    como 'manual'; aldeia de jogador entra marcada 'jogador';
    //  - exclusão manda em tudo; alvo que sumiu dos dados do mundo
    //    (conquistado/apagado) sai da lista automática sozinho.
    // ============================================================
    const RANK_RESULTADO = { cheio: 0, parcial: 1, null: 2, vazio: 3, tropa: 4 };
    function montarAlvos(dados) {
        const origem = aldeiaAtiva(dados);
        if (!origem || !dados) return { origem: null, alvos: [] };
        const excl = new Set(estado.exclusoes || []);
        const porCoord = new Map();
        const dist = (v) => Math.sqrt((v.x - origem.x) ** 2 + (v.y - origem.y) ** 2);
        for (const v of dados.aldeias) {
            if (v.player !== 0) continue;                    // automática é só bárbara
            if (v.coord === origem.coord) continue;
            const d = dist(v);
            if (d > (estado.raio || 0)) continue;
            if (excl.has(v.coord)) continue;
            porCoord.set(v.coord, { coord: v.coord, id: v.id, x: v.x, y: v.y, pontos: v.pontos, player: 0, tipo: 'auto', dist: d, est: estadoAlvo(v.coord) });
        }
        for (const coord of Object.keys(estado.alvosManuais || {})) {
            if (excl.has(coord)) continue;
            const v = dados.aldeias.find(a => a.coord === coord);
            if (!v) continue;                                // sumiu do mundo: fora da lista
            if (v.coord === origem.coord) continue;
            porCoord.set(coord, {
                coord, id: v.id, x: v.x, y: v.y, pontos: v.pontos, player: v.player,
                tipo: v.player !== 0 ? 'jogador' : 'manual', dist: dist(v), est: estadoAlvo(coord)
            });
        }
        const alvos = [...porCoord.values()];
        if (estado.ordemFila === 'resultado') {
            alvos.sort((a, b) => ((RANK_RESULTADO[a.est.ultimoResultado] ?? 2) - (RANK_RESULTADO[b.est.ultimoResultado] ?? 2)) || (a.dist - b.dist));
        } else {
            alvos.sort((a, b) => a.dist - b.dist);
        }
        return { origem, alvos };
    }

    // ============================================================
    // PRAÇA DE REUNIÃO — leitura e envio pelo fluxo REAL do jogo
    // (desenho, seção 4): nada de campo inventado. A leitura pega as
    // tropas em casa, os comandos que estão fora (com o retorno mais
    // cedo) e o formulário de comando da própria página; o envio faz
    // POST desse formulário e, na tela de confirmação que o jogo
    // devolve, POST do formulário DELA — campos parseados da página.
    // ============================================================
    function numeroDoTexto(t) {
        const m = String(t || '').replace(/\./g, '').match(/(\d+)/);
        return m ? parseInt(m[1]) || 0 : 0;
    }
    // A verificação humana do jogo: marcadores do bloco de proteção
    // que a página de confirmação apresenta. Apareceu = PAUSA (o
    // desenho é explícito: pausa e avisa, nunca contorna).
    function ehProtecaoBot(html, doc) {
        if (/bot_protection/i.test(html || '')) return true;
        if (doc) {
            try {
                if (doc.querySelector('#bot_protection, .bot_protection, [id*="bot_protection"], [class*="bot_protection"]')) return true;
            } catch (e) {}
        }
        return false;
    }
    function caixaErro(doc) {
        if (!doc) return null;
        const el = doc.querySelector('.error, .error_box, #error');
        if (!el) return null;
        const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
        return t || null;
    }
    // Campos de um formulário, do jeito que o navegador os enviaria:
    // hidden/text/number entram com o valor da página; radio/checkbox
    // só os marcados; submit só o botão escolhido (pelo nome).
    function camposDoFormulario(form, botaoSubmit) {
        const campos = [];
        if (!form) return campos;
        form.querySelectorAll('input, select, textarea').forEach(el => {
            const nome = el.getAttribute('name');
            if (!nome) return;
            const tipo = (el.getAttribute('type') || (el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : 'text')).toLowerCase();
            if (tipo === 'submit' || tipo === 'button' || tipo === 'image') {
                if (botaoSubmit && nome === botaoSubmit) campos.push([nome, el.getAttribute('value') || '']);
                return;
            }
            if ((tipo === 'radio' || tipo === 'checkbox') && !el.hasAttribute('checked')) return;
            campos.push([nome, el.value != null ? String(el.value) : (el.getAttribute('value') || '')]);
        });
        return campos;
    }
    function acharFormularioComando(doc) {
        if (!doc) return null;
        return doc.querySelector('#command-form')
            || [...doc.querySelectorAll('form')].find(f => /screen=place/.test(f.getAttribute('action') || '') && f.querySelector('input[name="x"]'))
            || [...doc.querySelectorAll('form')].find(f => f.querySelector('input[name="x"]') && f.querySelector('input[name="y"]'))
            || null;
    }

    async function lerPraca(villageId) {
        let res;
        try {
            res = await fetch(`/game.php?village=${villageId}&screen=place`, { credentials: 'same-origin' });
        } catch (e) { return null; }
        if (!res.ok) return null;
        const html = await res.text();
        if (ehPaginaLogin(html, res.url)) return { sessaoErro: true };
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const mundo = unidadesDoMundo();

        // Tropas em casa: cada unidade tem um input no formulário de
        // comando; a contagem é o "(N)" da mesma linha (ou o elemento
        // units_entry_all_<unidade>, quando a página traz).
        const tropasCasa = {};
        mundo.forEach(u => {
            let qtd = 0;
            const all = doc.getElementById(`units_entry_all_${u}`);
            if (all) qtd = numeroDoTexto(all.textContent);
            else {
                const input = doc.querySelector(`input[name="${u}"]`);
                if (input) {
                    let no = input, linha = null;
                    for (let i = 0; i < 5 && no; i++) { no = no.parentNode; if (no && (no.tagName === 'TR' || no.tagName === 'DIV')) { linha = no; break; } }
                    const ambito = linha || input.parentNode || doc;
                    const m = (ambito.textContent || '').match(/\(([\d.]+)\)/);
                    if (m) qtd = parseInt(m[1].replace(/\./g, '')) || 0;
                }
            }
            tropasCasa[u] = qtd;
        });

        // Comandos fora: os [data-endtime] dentro da área de comandos
        // da praça (retornos e chegadas das próprias tropas).
        let proximoEvento = null, comandosFora = 0;
        const fins = [];
        doc.querySelectorAll('[data-endtime]').forEach(el => {
            let t = parseInt(el.getAttribute('data-endtime'), 10);
            if (!t) return;
            if (t < 1e11) t = t * 1000;
            let no = el, naArea = false;
            for (let i = 0; i < 6 && no; i++) {
                const idc = `${no.id || ''} ${no.className || ''}`;
                if (/command/i.test(idc)) { naArea = true; break; }
                no = no.parentNode;
            }
            if (naArea) fins.push(t);
        });
        if (fins.length) {
            comandosFora = fins.length;
            const futuros = fins.filter(t => t > Date.now());
            if (futuros.length) proximoEvento = Math.min(...futuros);
        }

        const form = acharFormularioComando(doc);
        return {
            tropasCasa, proximoEvento, comandosFora,
            formAcao: form ? form.getAttribute('action') : null,
            // 'attack' = o botão "Atacar" do formulário entra como campo,
            // do jeito que o navegador o enviaria ao clicar nele.
            formCampos: form ? camposDoFormulario(form, 'attack') : []
        };
    }

    // Envia UM ataque pelo fluxo real: POST do formulário da praça →
    // tela de confirmação do jogo → POST do formulário dela.
    async function enviarAtaque(villageId, alvo, comp, praca) {
        if (!praca || !praca.formAcao) return { ok: false, motivo: 'formulário de comando não encontrado na praça' };
        // Monta o corpo a partir dos campos REAIS do formulário:
        // x/y viram o alvo, unidades viram a composição, o resto passa
        // como a página trouxe (h, proteções e cia. são do jogo).
        const corpo = new URLSearchParams();
        let temXY = false;
        for (const [nome, valor] of praca.formCampos) {
            if (nome === 'x') { corpo.set('x', String(alvo.x)); temXY = true; }
            else if (nome === 'y') { corpo.set('y', String(alvo.y)); temXY = true; }
            else if (UNIDADES[nome]) corpo.set(nome, String(Math.max(0, comp[nome] || 0)));
            else corpo.set(nome, valor);
        }
        if (!temXY) { corpo.set('x', String(alvo.x)); corpo.set('y', String(alvo.y)); }
        for (const u of unidadesDoMundo()) if (!corpo.has(u)) corpo.set(u, String(Math.max(0, comp[u] || 0)));

        let res1;
        try {
            res1 = await fetch(new URL(praca.formAcao, location.href).href, {
                method: 'POST', credentials: 'same-origin',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: corpo.toString()
            });
        } catch (e) { return { ok: false, motivo: e.message }; }
        const html1 = await res1.text();
        if (ehPaginaLogin(html1, res1.url)) return { ok: false, sessaoErro: true, motivo: 'sessão caiu' };
        const doc1 = new DOMParser().parseFromString(html1, 'text/html');
        if (ehProtecaoBot(html1, doc1)) return { botProtecao: true };
        const erro1 = caixaErro(doc1);
        if (erro1) return { ok: false, motivo: erro1 };

        const formConf = acharFormularioComando(doc1) || [...doc1.querySelectorAll('form')].find(f => (f.getAttribute('action') || '').includes('place')) || null;
        if (!formConf) return { ok: false, motivo: 'tela de confirmação não reconhecida' };
        const acaoConf = formConf.getAttribute('action');
        if (!acaoConf) return { ok: false, motivo: 'confirmação sem endereço de envio' };
        const temConfirm = [...formConf.querySelectorAll('input')].some(i => (i.getAttribute('type') || '').toLowerCase() === 'submit' && i.getAttribute('name') === 'confirm');
        const corpoConf = new URLSearchParams();
        for (const [nome, valor] of camposDoFormulario(formConf, temConfirm ? 'confirm' : null)) corpoConf.set(nome, valor);

        let res2;
        try {
            res2 = await fetch(new URL(acaoConf, location.href).href, {
                method: 'POST', credentials: 'same-origin',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: corpoConf.toString()
            });
        } catch (e) { return { ok: false, motivo: e.message }; }
        const html2 = await res2.text();
        if (ehPaginaLogin(html2, res2.url)) return { ok: false, sessaoErro: true, motivo: 'sessão caiu' };
        const doc2 = new DOMParser().parseFromString(html2, 'text/html');
        if (ehProtecaoBot(html2, doc2)) return { botProtecao: true };
        const erro2 = caixaErro(doc2);
        if (erro2) return { ok: false, motivo: erro2 };
        return { ok: true };
    }

    // ============================================================
    // COMPOSIÇÃO DO ATAQUE (desenho, seção 3)
    //  - fixo: a grade que ele digitou;
    //  - relatório: menor qtd da unidade de carga cuja capacidade
    //    cubra recursos vistos × (1 + margem); sem leitura → fixo;
    //  - fake: população enviada precisa ser ≥ fake_limit% dos pontos
    //    do alvo E ≥ 5 habitantes (mínimo absoluto do jogo, visto na
    //    recusa real de 28/12). Decisão dele (28/12): NÃO completa —
    //    manda exatamente o configurado/calculado; alvo que não cabe
    //    é PULADO e avisado no log. Composição toda zero = idem.
    // ============================================================
    function unidadeDeCarga() {
        const mundo = unidadesDoMundo();
        const escolhida = estado.unidadeCarga;
        if (escolhida && mundo.includes(escolhida) && (CUSTOS?.[escolhida]?.carry || 0) > 0) return escolhida;
        if (mundo.includes('light') && (CUSTOS?.light?.carry || 0) > 0) return 'light';
        let melhor = null, maior = 0;
        for (const u of mundo) { const c = CUSTOS?.[u]?.carry || 0; if (c > maior) { maior = c; melhor = u; } }
        return melhor;
    }
    function calcularComposicao(alvo) {
        let comp = null, baseRelatorio = false;
        if (estado.modo === 'relatorio' && alvo.est.recursosVistos && (alvo.est.recursosVistos.total || 0) > 0) {
            const uc = unidadeDeCarga();
            if (uc) {
                const alvoRec = alvo.est.recursosVistos.total * (1 + (estado.margemPct || 0) / 100);
                comp = { [uc]: Math.max(1, Math.ceil(alvoRec / CUSTOS[uc].carry)) };
                baseRelatorio = true;
            }
        }
        if (!comp) comp = { ...(estado.modeloFixo || {}) };
        // saneia: só unidades do mundo, inteiros ≥ 0
        const limpa = {};
        for (const u of unidadesDoMundo()) { const n = Math.max(0, Math.floor(comp[u] || 0)); if (n > 0) limpa[u] = n; }
        comp = limpa;
        if (!Object.keys(comp).length) return { erro: 'vazia' };
        // Limite de fake do mundo (get_config) + mínimo absoluto do jogo
        // (5 habitantes): NÃO completa (decisão dele, 28/12) — composição
        // abaixo do mínimo = alvo pulado e avisado por quem chamou.
        const fake = PERFIL_MUNDO?.fake_limit;
        const minFake = fake ? Math.ceil((alvo.pontos || 0) * fake / 100) : 0;
        const minPop = Math.max(minFake, 5);
        const pop = popDe(comp);
        if (pop < minPop) return { erro: 'fake', minPop, pop };
        return { comp, cargaTotal: cargaDe(comp), qtdTotal: qtdDe(comp) };
    }
    function cobre(tropasCasa, comp) {
        return Object.entries(comp).every(([u, n]) => (tropasCasa[u] || 0) >= n);
    }

    // ============================================================
    // RELATÓRIOS — leitura dos relatórios de ataque novos (desenho,
    // seção 3): atualiza o estado do alvo (resultado, saque, recursos
    // espionados) e aplica as regras de esfriar/sair da rotação.
    // Relatório que não parseia é ignorado sem quebrar o ciclo — e o
    // id fica marcado como lido pra não ser relido pra sempre.
    // ============================================================
    function numerosApos(texto, rotulo, max) {
        const i = texto.indexOf(rotulo);
        if (i === -1) return [];
        const seg = texto.slice(i + rotulo.length, i + rotulo.length + 220);
        return (seg.match(/\d[\d.]*/g) || []).slice(0, max || 8).map(s => parseInt(s.replace(/\./g, '')) || 0);
    }
    async function lerRelatoriosNovos(villageId, origem) {
        let res;
        try {
            res = await fetch(`/game.php?village=${villageId}&screen=report&mode=attack`, { credentials: 'same-origin' });
        } catch (e) { return; }
        if (!res.ok) return;
        const html = await res.text();
        if (ehPaginaLogin(html, res.url)) return;
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const lidos = new Set((estado.relatoriosLidos || []).map(String));
        const ids = [];
        doc.querySelectorAll('a[href*="view="]').forEach(a => {
            const m = (a.getAttribute('href') || '').match(/[?&]view=(\d+)/);
            if (m && !lidos.has(m[1]) && !ids.includes(m[1])) ids.push(m[1]);
        });
        let mudou = false;
        for (const id of ids.slice(0, 10)) { // no máximo 10 por ciclo: o resto fica pro próximo
            estado.relatoriosLidos.push(id);
            if (estado.relatoriosLidos.length > 300) estado.relatoriosLidos = estado.relatoriosLidos.slice(-300);
            mudou = true;
            try {
                const r2 = await fetch(`/game.php?village=${villageId}&screen=report&mode=attack&view=${id}`, { credentials: 'same-origin' });
                if (!r2.ok) continue;
                const h2 = await r2.text();
                if (ehPaginaLogin(h2, r2.url)) continue;
                const d2 = new DOMParser().parseFromString(h2, 'text/html');
                if (processarRelatorio(d2, origem)) mudou = true;
            } catch (e) { /* relatório ilegível: ignora, já marcado como lido */ }
        }
        if (mudou) salvar();
    }
    // Extrai o essencial de UM relatório e aplica no estado do alvo.
    // Devolve true se algum alvo foi atualizado.
    function processarRelatorio(doc, origem) {
        const texto = (doc.body?.textContent || doc.textContent || '').replace(/\u00a0/g, ' ');
        // Alvo: a coordenada do DEFENSOR (a primeira depois do rótulo
        // "Defensor"); sem rótulo, a primeira que não é a da origem.
        let coordAlvo = null;
        const iDef = texto.indexOf('Defensor');
        if (iDef >= 0) {
            const m = texto.slice(iDef, iDef + 500).match(/(\d{1,3}\|\d{1,3})/);
            if (m) coordAlvo = m[1];
        }
        if (!coordAlvo) {
            const todas = texto.match(/\d{1,3}\|\d{1,3}/g) || [];
            coordAlvo = todas.find(c => c !== origem?.coord) || null;
        }
        if (!coordAlvo || coordAlvo === origem?.coord) return false;
        if (!estado.estadosAlvos[coordAlvo] && !estado.alvosManuais[coordAlvo]) return false; // relatório de alvo que não é do farm
        const est = estadoAlvo(coordAlvo);

        // Saque: os números depois de "Saque:" (madeira, argila, ferro[, total])
        const saqueNums = numerosApos(texto, 'Saque', 4);
        let saqueTotal = 0;
        if (saqueNums.length >= 4) saqueTotal = saqueNums[3];
        else if (saqueNums.length) saqueTotal = saqueNums.reduce((s, n) => s + n, 0);

        // Recursos espionados (quando o relatório traz a espionagem)
        const esp = texto.match(/Recursos espionados:?\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
        if (esp) {
            const w = parseInt(esp[1].replace(/\./g, '')) || 0, s = parseInt(esp[2].replace(/\./g, '')) || 0, f = parseInt(esp[3].replace(/\./g, '')) || 0;
            est.recursosVistos = { wood: w, stone: s, iron: f, total: w + s + f };
        }

        // Tropa/muralha: perdas do atacante ou defensor com tropas.
        const perdasNums = numerosApos(texto, 'Perdas', 12);
        const perdas = perdasNums.reduce((s, n) => s + n, 0);
        const iDefU = texto.indexOf('Defensor');
        let defensorTropas = 0;
        if (iDefU >= 0) {
            const segDef = texto.slice(iDefU, iDefU + 1200);
            const iu = segDef.indexOf('Unidades');
            if (iu >= 0) defensorTropas = (segDef.slice(iu, iu + 300).match(/\d[\d.]*/g) || []).reduce((s, n) => s + (parseInt(String(n).replace(/\./g, '')) || 0), 0);
        }
        const bateuTropa = (perdas > 0 && est.ultimaQtd > 0 && perdas >= est.ultimaQtd) || (saqueTotal === 0 && defensorTropas > 0);

        let resultado;
        if (bateuTropa) resultado = 'tropa';
        else if (saqueTotal <= 0) resultado = 'vazio';
        else if (est.ultimaCarga > 0 && saqueTotal >= est.ultimaCarga) resultado = 'cheio';
        else resultado = 'parcial';

        est.ultimoResultado = resultado;
        est.ultimoSaque = saqueTotal;
        if (resultado === 'vazio') {
            est.vazioSeguidas = (est.vazioSeguidas || 0) + 1;
            if (est.vazioSeguidas >= 2 && est.ultimaVisita) {
                // esfriou: a próxima visita só depois do intervalo dobrado
                est.proximaVisita = Math.max(est.proximaVisita || 0, est.ultimaVisita + revisitaMs(est));
            }
        } else {
            est.vazioSeguidas = 0;
        }
        if (resultado === 'tropa' && !est.desativado) {
            est.desativado = true;
            log(`Alvo ${coordAlvo} bateu em tropa/muralha — fora da rotação até você reativar no painel.`, 'warning');
        }
        return true;
    }

    // ============================================================
    // CICLO DE FARM — um passe pela fila de alvos da aldeia ativa.
    // Um ataque por alvo por passe, no ritmo configurado; tropa que
    // não cobre o próximo ataque agenda a espera pelo retorno mais
    // cedo e o passe para (o motor retoma sozinho — desenho, seção 5).
    // ============================================================
    let painel = null, dadosPainel = null; // dadosPainel: { dados, origem, alvos, praca } da última leitura de exibição
    let cicloRodando = false, timerAuto = null;
    let abortarCiclo = false; // ligado pelo Parar: o passe em curso para no próximo passo

    function intervaloEnvioMs() {
        const gapMs = (PERFIL_MUNDO && PERFIL_MUNDO.attack_gap) ? PERFIL_MUNDO.attack_gap : 0;
        return Math.max((estado.intervaloSeg || 5) * 1000, gapMs);
    }

    async function executarCicloFarm() {
        abortarCiclo = false; // cada passe começa liberado; o Parar liga no meio, se vier
        const perfil = await carregarPerfilMundo();
        if (perfil && perfil.hauls === 0) {
            // Mundo sem saque: o desenho manda avisar e NÃO rodar aqui.
            desligarAuto('este mundo está com o saque inativo — o Ataque em Massa não roda aqui');
            log('Este mundo está com o saque inativo — o Ataque em Massa não roda aqui.', 'error');
            return { bloqueado: true };
        }
        if (!CUSTOS) await carregarCustos();
        if (!CUSTOS) { log('Não consegui ler os custos oficiais do mundo (get_unit_info).', 'error'); return null; }
        const vid = aldeiaAtivaId();
        if (vid == null) { log('Nenhuma aldeia ativa identificada.', 'error'); return null; }
        const dados = await carregarDadosMundo();
        if (!dados || !dados.aldeias.length) { log('Não consegui ler os dados do mundo (village.txt).', 'error'); return null; }
        const { origem, alvos } = montarAlvos(dados);
        if (!origem) { log('Aldeia ativa não encontrada nos dados do mundo.', 'error'); return null; }

        await lerRelatoriosNovos(vid, origem); // relatórios primeiro: eles alimentam o modo relatório e as regras de rotação

        const praca = await lerPraca(vid);
        if (!praca) { log('Não consegui ler a Praça de reunião da aldeia ativa.', 'error'); return null; }
        if (praca.sessaoErro) { desligarAuto('sessão caiu — faça login de novo'); log('A sessão caiu. Automático desligado.', 'error'); return { sessaoErro: true }; }

        const agora = Date.now();
        const elegiveis = alvos.filter(a => !a.est.desativado && agora >= (a.est.proximaVisita || 0));
        const tropasCasa = { ...praca.tropasCasa };
        let ataques = 0, primeiro = true;
        const avisosVazia = [];
        const avisosFake = [];

        for (const alvo of elegiveis) {
            if (abortarCiclo || !estado.auto) break;
            // v1.0.6 — revalidação ANTES de cada envio (correção da
            // repetição em rajada): se outra aba assumiu o motor ou já
            // atacou este alvo, este passe NÃO manda de novo.
            // 1) Liderança: o registro compartilhado tem de ser desta
            //    aba; se outra assumiu, o passe para na hora.
            // 2) Estado fresco: relê o estado compartilhado e troca o
            //    est do alvo pelo objeto vivo — se ele ganhou descanso
            //    (proximaVisita no futuro) ou foi desativado desde o
            //    início do passe, pula. Quem mandou primeiro carimba;
            //    as outras instâncias veem o carimbo e pulam.
            if (MODO_SERVICO) {
                const lid = lerLider();
                if (!lid || lid.aba !== TAB_ID) {
                    log('Outra aba assumiu o motor no meio do passe — interrompendo pra não repetir ataques.', 'warning');
                    return { ataques, interrompido: true };
                }
            }
            carregar();
            if (!estado.auto) break; // desligaram no painel no meio do passe (o estado fresco acabou de mostrar)
            const estFresco = estadoAlvo(alvo.coord);
            alvo.est = estFresco;
            if (estFresco.desativado || Date.now() < (estFresco.proximaVisita || 0)) continue;
            const calc = calcularComposicao(alvo);
            if (calc.erro === 'vazia') { avisosVazia.push(alvo.coord); continue; }
            if (calc.erro === 'fake') { avisosFake.push(`${alvo.coord} (precisa ${calc.minPop} hab, composição tem ${calc.pop})`); continue; }
            if (!cobre(tropasCasa, calc.comp)) {
                if (ataques === 0) log(`Tropas em casa não cobrem o ataque pra ${alvo.coord} (${resumoComp(calc.comp)}). Esperando as tropas (próxima chegada/retorno).`, 'warning');
                return { ataques, semTropas: true, proximoEvento: praca.proximoEvento, proximaElegivelEm: proximaElegivel(alvos) };
            }
            if (!primeiro) await esperar(jitter(intervaloEnvioMs(), 0.2));
            primeiro = false;
            const r = await enviarAtaque(vid, alvo, calc.comp, praca);
            if (r.botProtecao) { pausarPorBot(); return { ataques, botProtecao: true }; }
            if (r.sessaoErro) { desligarAuto('sessão caiu — faça login de novo'); log('A sessão caiu. Automático desligado.', 'error'); return { ataques, sessaoErro: true }; }
            if (!r.ok) { log(`Ataque pra ${alvo.coord} não saiu: ${r.motivo}.`, 'error'); continue; }
            ataques++;
            estado.ataquesSessao++;
            estado.ataquesTotal++;
            const est = alvo.est;
            const agoraEnvio = Date.now();
            est.ultimaVisita = agoraEnvio;
            est.proximaVisita = agoraEnvio + revisitaMs(est);
            est.ultimaCarga = calc.cargaTotal;
            est.ultimaQtd = calc.qtdTotal;
            salvar();
            for (const [u, n] of Object.entries(calc.comp)) tropasCasa[u] = Math.max(0, (tropasCasa[u] || 0) - n);
            log(`Ataque enviado pra ${alvo.coord} (${alvo.tipo === 'jogador' ? 'jogador' : 'bárbara'}, ${fmtDist(alvo.dist)} campos): ${resumoComp(calc.comp)}.`, 'success');
        }
        if (avisosVazia.length) log(`Composição vazia — alvos pulados: ${avisosVazia.join(', ')}. Defina o modelo no painel.`, 'warning');
        if (avisosFake.length) log(`Alvos pulados pelo limite de fake — mando exatamente o configurado, sem completar: ${avisosFake.join(' · ')}.`, 'warning');
        return { ataques, proximaElegivelEm: proximaElegivel(alvos), semAlvos: alvos.length === 0 };
    }
    // Quando o próximo alvo sai do descanso (menor proximaVisita entre os ativos)
    function proximaElegivel(alvos) {
        const ts = (alvos || []).filter(a => !a.est.desativado).map(a => a.est.proximaVisita || 0).filter(t => t > Date.now());
        return ts.length ? Math.min(...ts) : null;
    }

    // ============================================================
    // MODO AUTOMÁTICO (agendamento pelo relógio — espelho dos irmãos)
    // ============================================================
    const RECHECAGEM_TROPAS_MS = 5 * 60 * 1000; // v1.0.5: rechecar a cada 5 min durante espera por tropas
    let ultimoModoAgendado = null;
    function agendarAuto(info) {
        if (!estado.auto) return;
        let delay, modo;
        if (info && info.semTropas && info.proximoEvento) {
            const ateEvento = info.proximoEvento - Date.now() + 4000;
            // v1.0.5 (pedido dele): a espera pelo próximo evento pode ser
            // longa e tropa NOVA termina de produzir no meio — sem
            // rechecar, o motor não vê a tropa produzida e não relança.
            // Espera longa vira rechecagem a cada 5 min; o evento continua
            // sendo o limite: o que vier primeiro acorda o ciclo.
            if (ateEvento > RECHECAGEM_TROPAS_MS) { delay = RECHECAGEM_TROPAS_MS; modo = 'rechecagem — produção de tropas'; }
            else { delay = ateEvento; modo = 'próxima chegada/retorno'; }
        }
        else if (info && info.semTropas) { delay = 5 * 60 * 1000; modo = 'sem tropas e nada fora — nova tentativa'; }
        else if (info && info.proximaElegivelEm) { delay = info.proximaElegivelEm - Date.now() + 3000; modo = 'próximo alvo liberado'; }
        else if (info && info.semAlvos) { delay = 10 * 60 * 1000; modo = 'sem alvos no raio'; }
        else { delay = Math.max(60, estado.intervaloSeg) * 1000; modo = 'intervalo base'; }
        // Teto de 15 min como nos irmãos — EXCETO na próxima chegada/retorno:
        // aí a verificação é NO próximo evento — que pode ser uma
        // chegada ao alvo, não o retorno pra casa (v1.0.4),
        // mesmo que ele esteja a horas de distância.
        const teto = (modo === 'próxima chegada/retorno') ? Math.max(delay, 0) : 15 * 60 * 1000;
        delay = Math.max(10000, Math.min(delay * (1 + Math.random() * 0.08), teto));
        const em = Date.now() + delay;
        const quando = new Date(em).toLocaleTimeString('pt-BR');
        runtimePatch(rt => { rt.proximaVerificacao = { em, quando, modo }; rt.auto = true; });
        ui.updateStat('twfarm-stat-prox', quando);
        const el = document.getElementById('twfarm-prox');
        if (el) el.textContent = `Próxima verificação: ${quando} (${modo})`;
        // Rechecagem repetida não inunda o log: só anuncia quando o
        // motivo muda (ou na primeira vez).
        if (modo !== 'intervalo base' && modo !== ultimoModoAgendado) log(`Próxima verificação às ${quando} (${modo}).`);
        ultimoModoAgendado = modo;
        timerAuto = setTimeout(cicloAuto, delay);
    }
    async function executarCiclo() {
        if (cicloRodando) return null;
        cicloRodando = true;
        runtimePatch(rt => { rt.ultimoCiclo = Date.now(); });
        let info = null;
        try { info = await executarCicloFarm(); }
        catch (e) { log('Erro no ciclo de farm: ' + e.message, 'error'); }
        estado.ciclos++;
        salvar();
        cicloRodando = false;
        runtimePatch(rt => { rt.contadores.ciclos = estado.ciclos || 0; rt.contadores.ataques = estado.ataquesSessao || 0; });
        return info;
    }
    async function cicloAuto() {
        if (!estado.auto) return;
        if (MODO_SERVICO && !souLider) return; // só a aba líder roda ciclo
        if (cicloRodando) { agendarAuto(null); return; }
        const info = await executarCiclo();
        if (!info) return;
        agendarAuto(info);
    }
    // "Atacar agora" (comando do painel): um passe já; com o automático
    // ligado, reagenda a partir dele; desligado, é só o passe.
    async function executarForcar() {
        if (cicloRodando) return;
        if (lerRuntime().pausadoBot) { log('Motor pausado pela proteção anti-bot — resolva a verificação na tela do jogo e religue pra retomar.', 'warning'); return; }
        const perfil = await carregarPerfilMundo();
        if (perfil && perfil.hauls === 0) { log('Este mundo está com o saque inativo — o Ataque em Massa não roda aqui.', 'error'); return; }
        const antes = estado.auto;
        estado.auto = true; // o passe usa a mesma guarda dos ciclos (para no Parar)
        const info = await executarCiclo();
        // Restaura o liga/desliga de antes — MENOS se o próprio passe o
        // mudou (pausa anti-bot, sessão caída, mundo sem saque): aí vale
        // o que o passe decidiu.
        if (estado.auto && !antes) estado.auto = false;
        if (!info) return;
        if (antes && estado.auto) agendarAuto(info);
        else if (!lerRuntime().pausadoBot) runtimePatch(rt => { rt.proximaVerificacao = null; });
    }

    // Pausa da proteção anti-bot (desenho, seção 4): para TUDO, marca
    // o runtime e avisa. Quem retoma é ele, religando pelo painel ou
    // pelo interruptor depois de resolver a verificação na tela.
    function pausarPorBot() {
        estado.auto = false; salvar();
        abortarCiclo = true;
        if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
        runtimePatch(rt => { rt.auto = false; rt.pausadoBot = true; rt.proximaVerificacao = null; });
        pintarBotaoAuto();
        atualizarRotuloBotao();
        log('Proteção anti-bot apareceu na confirmação do ataque — motor PAUSADO. Resolva a verificação na tela do jogo e religue pelo painel ou pelo interruptor pra retomar de onde parou.', 'warning');
    }

    // Ligar/desligar cientes do modo (espelho dos irmãos):
    //  - no PAINEL, viram comando pro serviço (+ estado salvo);
    //  - no SERVIÇO líder, aplicam na hora; não-líder, só salvam.
    async function ligarAuto() {
        const perfil = await carregarPerfilMundo();
        if (perfil && perfil.hauls === 0) {
            log('Este mundo está com o saque inativo — o Ataque em Massa não roda aqui.', 'error');
            if (MODO_PAINEL) atualizarStatusMotor();
            return;
        }
        estado.auto = true; salvar();
        runtimePatch(rt => { rt.auto = true; rt.pausadoBot = false; });
        pintarBotaoAuto();
        atualizarRotuloBotao();
        if (MODO_PAINEL) {
            enviarComando('ligar');
            if (liderVivo()) log('Automático ligado pelo painel — o motor roda na aba do jogo.', 'success');
            else log('Automático ligado, mas parado — nenhuma aba do jogo aberta. Abra uma tela do jogo pra o motor assumir.', 'warning');
            atualizarStatusMotor();
            return;
        }
        log('Automático ligado — farmando os alvos da fila da aldeia ativa.', 'success');
        if (souLider) cicloAuto();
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
        abortarCiclo = true;
        if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
        pintarBotaoAuto();
        atualizarRotuloBotao();
        ui.updateStat('twfarm-stat-prox', '—');
        const el = document.getElementById('twfarm-prox');
        if (el) el.textContent = '';
        if (estava && motivo) log('Automático desligado: ' + motivo, 'warning');
    }
    function pintarBotaoAuto() {
        const btn = document.getElementById('twfarm-btn-auto');
        if (!btn) return;
        btn.textContent = estado.auto ? 'Parar automático' : 'Ativar automático';
        btn.className = 'twfarm-btn ' + (estado.auto ? 'twfarm-btn-danger' : 'twfarm-btn-primary');
    }

    // Sinal discreto no botão lançador: "· rodando" com o automático
    // ligado e líder viva; pílula ON/OFF pelo estado do automático.
    function atualizarRotuloBotao() {
        const rotulo = document.getElementById('twfarm-float-label');
        if (!rotulo) return;
        const rt = lerRuntime();
        const txt = rt.pausadoBot ? `Ataque em Massa · v${VERSAO} · pausado (anti-bot)`
            : (estado.auto && liderVivo()) ? `Ataque em Massa · v${VERSAO} · rodando`
            : `Ataque em Massa · v${VERSAO}`;
        if (rotulo.textContent !== txt) rotulo.textContent = txt;
        const interruptor = document.getElementById('twfarm-float-switch');
        if (interruptor) {
            const onTxt = estado.auto ? 'ON' : 'OFF';
            if (interruptor.textContent !== onTxt) interruptor.textContent = onTxt;
            interruptor.style.background = estado.auto ? 'var(--twui-green)' : 'transparent';
            interruptor.style.color = estado.auto ? '#101510' : 'var(--twui-text-dim)';
            interruptor.style.borderColor = estado.auto ? 'transparent' : 'var(--twui-border)';
        }
    }

    // ============================================================
    // SERVIÇO DE FUNDO — comandos, sincronização e liderança
    // (espelho do Recrutamento v1.5, com as chaves do Farm)
    // ============================================================
    async function tratarComando(cmd) {
        const expirado = cmd.expiraEm && Date.now() > cmd.expiraEm;
        if (cmd.tipo === 'ligar') {
            if (!estado.auto) ligarAuto();
            else if (!timerAuto && !cicloRodando) cicloAuto();
        } else if (cmd.tipo === 'desligar') {
            if (estado.auto) desligarAuto(cmd.motivo || 'desligado pelo painel');
            else runtimePatch(rt => { rt.auto = false; rt.proximaVerificacao = null; });
        } else if (cmd.tipo === 'forcar') {
            if (expirado) { log('Comando de ataque chegou velho demais — ignorado.', 'warning'); return; }
            if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
            executarForcar();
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
    // O estado salvo é a fonte da verdade do liga/desliga (e do reset).
    function sincronizarAutoComStorage() {
        if (!souLider) return;
        let bruto = null;
        try { bruto = localStorage.getItem(STORAGE_KEY); } catch (e) {}
        if (bruto === null) {
            const jaPadrao = !estado.auto && !Object.keys(estado.alvosManuais || {}).length && (estado.ataquesTotal || 0) === 0;
            if (!jaPadrao) {
                estado = estadoInicial();
                if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
                runtimePatch(rt => { rt.auto = false; rt.proximaVerificacao = null; });
                log('Configurações resetadas pelo painel — voltei pros padrões.', 'warning');
            }
            return;
        }
        const antes = estado.auto;
        carregar();
        if (estado.auto === antes) return;
        if (estado.auto) { runtimePatch(rt => { rt.auto = true; }); log('Automático ligado — retomando.', 'success'); cicloAuto(); }
        else desligarAuto('desligado em outra guia');
    }
    function retomarPosAssumir() {
        if (!estado.auto) { runtimePatch(rt => { rt.auto = false; }); return; }
        runtimePatch(rt => { rt.auto = true; });
        if (timerAuto) { clearTimeout(timerAuto); timerAuto = null; }
        // v1.0.3: NÃO honra o horário guardado — roda um ciclo novo na
        // hora. O horário foi calculado com a foto das tropas daquele
        // momento; tropa volta e treino termina no meio da espera, e
        // quem assumiu ficava parado até o horário velho mesmo com
        // tropa em casa (visto ao vivo em 28/12: 7 Bárbaros em casa e
        // o motor esperando o retorno das 19:59). O ciclo novo relê a
        // Praça e, se ainda faltar tropa, reagenda pro retorno sozinho.
        const em = Date.now() + 2000;
        runtimePatch(rt => { rt.proximaVerificacao = { em, quando: new Date(em).toLocaleTimeString('pt-BR'), modo: 'retomada' }; });
        log('Retomando: rodando um ciclo novo pra reavaliar as tropas.');
        timerAuto = setTimeout(cicloAuto, 2000);
    }
    function tentarAssumir() {
        const atual = lerLider();
        if (atual && atual.aba !== TAB_ID && liderVivo(atual)) { souLider = false; return false; }
        const jaEraMeu = !!(atual && atual.aba === TAB_ID);
        escreverLider(jaEraMeu ? atual.desde : Date.now());
        if (!souLider) {
            souLider = true;
            log('Motor assumido por esta aba');
            if (window.__twlabOrigemAtaqueMassa === 'cache') log('Aviso: não consegui buscar a versão nova na Cloudflare — rodando da cópia local guardada (pode não ser a mais nova).', 'warning');
            else if (window.__twlabOrigemAtaqueMassa === 'cloudflare') log('Versão carregada da Cloudflare (fonte principal).');
            retomarPosAssumir();
        }
        return true;
    }
    function batimentoLider() {
        if (souLider) {
            const atual = lerLider();
            if (!atual || atual.aba !== TAB_ID) {
                souLider = false;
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
        carregarPerfilMundo(); // perfil do mundo (loga uma vez, quando o cache nasce)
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
    // PAINEL — status ao vivo do runtime + espelho do log
    // (espelho dos irmãos: o painel NÃO lidera nem envia ataque)
    // ============================================================
    function atualizarStatusMotor() {
        if (!MODO_PAINEL) return;
        const lider = lerLider();
        const vivo = liderVivo(lider);
        const rt = lerRuntime();
        ui.updateStat('twfarm-stat-motor', rt.pausadoBot ? 'Pausado — proteção anti-bot (resolva na tela do jogo e religue)'
            : vivo ? `Rodando — ${lider.tela}` : 'Parado — nenhuma aba do jogo aberta');
        const prox = rt.proximaVerificacao;
        ui.updateStat('twfarm-stat-prox', (vivo && prox) ? prox.quando : '—');
        const proxEl = document.getElementById('twfarm-prox');
        if (proxEl) proxEl.textContent = rt.pausadoBot ? 'Motor pausado pela proteção anti-bot.'
            : (vivo && prox) ? `Próxima verificação: ${prox.quando} (${prox.modo}) — na aba do jogo`
            : (vivo ? '' : 'Motor parado: nenhuma aba do jogo aberta.');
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
            atualizarRotuloBotao();
        }, 2000);
        if (typeof window.addEventListener === 'function') window.addEventListener('storage', (e) => {
            if (e && (e.key === RUNTIME_KEY || e.key === LIDER_KEY)) { atualizarStatusMotor(); espelharLogRuntime(); }
        });
    }

    // Leitura SÓ DE EXIBIÇÃO do painel (dados do mundo + praça da
    // aldeia em foco): monta a lista de alvos e o cabeçalho. Quem
    // envia ataque é o serviço, na aba do jogo.
    async function carregarDadosPainel() {
        if (!CUSTOS) await carregarCustos();
        const dados = await carregarDadosMundo();
        if (!dados) { render(); return; }
        const { origem, alvos } = montarAlvos(dados);
        let praca = null;
        const vid = aldeiaAtivaId();
        if (vid != null) {
            praca = await lerPraca(vid);
            if (praca && praca.sessaoErro) praca = null;
        }
        dadosPainel = { dados, origem, alvos, praca };
        render();
    }

    // ============================================================
    // GUIA DO PAINEL — lançador nas telas do jogo + dashboard na guia
    // ============================================================
    function injetarEstilosDashboard() {
        if (document.getElementById('twfarm-dash-style')) return;
        const st = document.createElement('style');
        st.id = 'twfarm-dash-style';
        st.textContent = `
            #twfarm-content { padding: 12px 16px; }
            .twfarm-editor-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 6px; margin: 6px 0 10px; }
            .twfarm-editor-item { display: flex; align-items: center; gap: 6px; background: var(--twui-bg-card); border: 1px solid var(--twui-border); border-radius: 6px; padding: 5px 8px; font-size: 11px; }
            .twfarm-editor-item img { width: 18px; height: 18px; }
            .twfarm-editor-item input { width: 74px; margin-left: auto; background: var(--twui-bg); border: 1px solid var(--twui-border); color: var(--twui-text); border-radius: 4px; padding: 3px 5px; text-align: center; font-size: 11px; }
            .twfarm-btn-mini { background: var(--twui-bg); border: 1px solid var(--twui-border); color: var(--twui-text-dim); border-radius: 4px; cursor: pointer; padding: 2px 8px; font-size: 11px; }
        `;
        document.head.appendChild(st);
    }

    // Modo jogo: só o botão lançador dividido (texto abre o painel;
    // pílula ON/OFF liga/desliga sem abrir — decisão dos irmãos).
    function montarBotaoLancador() {
        ui.injectStyles();
        ui.floatBtn(`<span id="twfarm-float-label">Ataque em Massa · v${VERSAO}</span><span id="twfarm-float-switch" title="Ligar/desligar o automático" style="display:inline-block;margin-left:7px;padding:1px 8px;border-radius:999px;font-size:10px;font-weight:bold;letter-spacing:.5px;cursor:pointer;border:1px solid var(--twui-border);background:transparent;color:var(--twui-text-dim);">OFF</span>`, () => {
            const vid = window.game_data?.village?.id || estado.aldeiaId || null;
            window.open(urlPainel(location.href, vid), 'TWLabAtaqueMassa');
        }, { top: 86 }); // 3ª fileira dos lançadores: Recrutamento 10 · Construção 48 · Ataque em Massa 86 — sem isso ele nascia em cima do Recrutamento (v1.0.1)
        const interruptor = document.getElementById('twfarm-float-switch');
        if (interruptor) interruptor.addEventListener('click', alternarAutoPeloInterruptor);
        atualizarRotuloBotao();
    }
    function alternarAutoPeloInterruptor(ev) {
        if (ev) { ev.stopPropagation(); ev.preventDefault(); }
        carregar();
        enviarComando(estado.auto ? 'desligar' : 'ligar');
        if (souLider) processarComandos();
        atualizarRotuloBotao();
    }

    function montarDashboard() {
        if (painel) return;
        ui.injectStyles();
        ui.renderApp();
        painel = ui.app();
        injetarEstilosDashboard();
        document.title = `Ataque em Massa v${VERSAO} · ${MUNDO}`;

        ui.header('TW Lab — Ataque em Massa', `v${VERSAO} · ${MUNDO}`);

        ui.configBar([
            { label: 'Aldeia ativa (farma dela)', id: 'twfarm-cfg-aldeia', type: 'select', value: aldeiaAtivaId(), options: (dadosPainel?.minhas || []).map(a => ({ value: a.id, label: `${a.nome} (${a.coord})` })) },
            { label: 'Raio dos alvos', id: 'twfarm-cfg-raio', type: 'number', value: estado.raio, min: 1, max: 200, step: 1, unit: 'campos' },
            { label: 'Intervalo entre envios', id: 'twfarm-cfg-intervalo', type: 'number', value: estado.intervaloSeg, min: 1, max: 300, step: 1, unit: 's' },
            { label: 'Revisita mínima', id: 'twfarm-cfg-revisita', type: 'number', value: estado.revisitaMin, min: 1, max: 720, step: 1, unit: 'min por alvo' },
            { label: 'Ordem da fila', id: 'twfarm-cfg-ordem', type: 'select', value: estado.ordemFila, options: [{ value: 'distancia', label: 'Por distância' }, { value: 'resultado', label: 'Cheios primeiro' }] }
        ], (id, val) => {
            if (id === 'twfarm-cfg-aldeia') {
                estado.aldeiaId = parseInt(val) || null; salvar(); enviarComando('config');
                log('Aldeia ativa trocada — o farm passa a sair dela. Lendo os dados...');
                carregarDadosPainel();
            } else if (id === 'twfarm-cfg-raio') {
                estado.raio = Math.max(1, Math.min(500, Math.round(val) || 15)); salvar(); enviarComando('config');
                log(`Raio dos alvos automáticos: ${estado.raio} campos.`);
                carregarDadosPainel();
            } else if (id === 'twfarm-cfg-intervalo') {
                estado.intervaloSeg = Math.max(1, Math.min(300, Math.round(val) || 5)); salvar(); enviarComando('config');
                log(`Intervalo entre envios: ${estado.intervaloSeg}s (o piso do mundo continua valendo).`);
            } else if (id === 'twfarm-cfg-revisita') {
                estado.revisitaMin = Math.max(1, Math.min(1440, Math.round(val) || 15)); salvar(); enviarComando('config');
                log(`Revisita mínima por alvo: ${estado.revisitaMin} min (o dobro pra alvo esfriado).`);
            } else if (id === 'twfarm-cfg-ordem') {
                estado.ordemFila = val === 'resultado' ? 'resultado' : 'distancia'; salvar(); enviarComando('config');
                log(`Ordem da fila: ${estado.ordemFila === 'resultado' ? 'cheios primeiro' : 'por distância'}.`);
                carregarDadosPainel();
            }
        });

        ui.statsStrip([
            { title: 'Aldeia ativa', items: [{ icon: '', id: 'twfarm-stat-aldeia' }] },
            { title: 'Tropas em casa / fora', items: [{ icon: '', id: 'twfarm-stat-casa' }, { icon: '/', id: 'twfarm-stat-fora' }] },
            { title: 'Ataques (sessão / total)', items: [{ icon: '', id: 'twfarm-stat-sessao' }, { icon: '/', id: 'twfarm-stat-total' }] },
            { title: 'Motor', items: [{ icon: '', id: 'twfarm-stat-motor' }] },
            { title: 'Próxima verificação', items: [{ icon: '', id: 'twfarm-stat-prox' }] }
        ]);

        ui.toolbar(
            ui.btnHTML('twfarm-btn-carregar', 'Carregar dados', 'warning') +
            ui.btnHTML('twfarm-btn-auto', 'Ativar automático', 'primary') +
            ui.btnHTML('twfarm-btn-uma-vez', 'Atacar agora', 'ghost') +
            ui.btnHTML('twfarm-btn-reset', 'Reset', 'danger'),
            `<span id="twfarm-prox" style="font-size:11px;"></span>`
        );

        ui.mainLayout(`
            <div id="twfarm-aviso" style="font-size:12px;margin-bottom:10px;"></div>
            <div id="twfarm-resumo" style="font-size:12px;margin-bottom:10px;">Carregando...</div>
            <div style="font-weight:700;font-size:12px;margin:6px 0 4px;">Modelo de ataque</div>
            <div id="twfarm-modelo" style="margin-bottom:12px;"></div>
            <div style="font-weight:700;font-size:12px;margin:6px 0 4px;">Alvos</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:flex-start;margin-bottom:6px;">
                <textarea id="twfarm-manual" rows="2" placeholder="Coordenadas manuais, uma por linha ou separadas (ex.: 530|776) — aldeia de jogador entra marcada" style="flex:1;min-width:260px;background:var(--twui-bg);border:1px solid var(--twui-border);color:var(--twui-text);border-radius:6px;padding:6px 8px;font-size:11px;"></textarea>
                <button id="twfarm-btn-manual" class="twfarm-btn twfarm-btn-ghost twfarm-btn-sm">Adicionar alvos</button>
            </div>
            <div style="overflow-x:auto;">
                ${ui.tableHTML(['Alvo', 'Dono', 'Distância', 'Pontos', 'Último resultado', 'Último saque', 'Estado'], 'twfarm-tbody-alvos')}
            </div>`,
            'Registro de atividades'
        );

        document.getElementById('twfarm-btn-carregar').addEventListener('click', async (e) => {
            ui.btnLoading('twfarm-btn-carregar', 'Lendo...');
            await carregarDadosPainel();
            ui.btnRestore('twfarm-btn-carregar', 'Carregar dados');
        });
        document.getElementById('twfarm-btn-auto').addEventListener('click', () => {
            if (estado.auto) desligarAuto('parado por você');
            else ligarAuto();
        });
        document.getElementById('twfarm-btn-uma-vez').addEventListener('click', () => {
            if (!liderVivo()) { log('Nenhuma aba do jogo aberta — o comando de ataque não foi enviado. Abra uma tela do jogo pra o motor rodar.', 'warning'); return; }
            enviarComando('forcar', { expiraEm: Date.now() + COMANDO_TTL_MS });
            log('Comando enviado: atacar agora (executa a aba do jogo).');
        });
        document.getElementById('twfarm-btn-manual').addEventListener('click', adicionarAlvosManuais);
        document.getElementById('twfarm-btn-reset').addEventListener('click', () => {
            if (!confirm('Resetar TODAS as configurações do Ataque em Massa neste mundo? A página será recarregada.')) return;
            desligarAuto();
            localStorage.removeItem(STORAGE_KEY);
            location.reload();
        });

        renderModelo();
        pintarBotaoAuto();
        atualizarStatusMotor();
    }

    // Coordenadas coladas → alvos manuais (jogador marcado; bárbara
    // fora do raio vira manual). Coordenada inexistente no mundo é
    // avisada e ignorada. Excluída que volta pela caixa sai da exclusão.
    async function adicionarAlvosManuais() {
        const ta = document.getElementById('twfarm-manual');
        if (!ta) return;
        const texto = ta.value || '';
        const coords = [...new Set((texto.match(/\d{1,3}\s*\|\s*\d{1,3}/g) || []).map(s => s.replace(/\s+/g, '')))];
        if (!coords.length) { log('Nenhuma coordenada válida na caixa (formato 530|776).', 'warning'); return; }
        const dados = await carregarDadosMundo(true);
        let ok = 0;
        for (const coord of coords) {
            const v = dados?.aldeias.find(a => a.coord === coord);
            if (!v) { log(`Coordenada ${coord} não existe neste mundo — ignorada.`, 'warning'); continue; }
            estado.alvosManuais[coord] = { tipo: v.player !== 0 ? 'jogador' : 'barbara', em: Date.now() };
            estado.exclusoes = (estado.exclusoes || []).filter(c => c !== coord);
            ok++;
            log(v.player !== 0 ? `Alvo de jogador adicionado: ${coord}.` : `Alvo manual adicionado: ${coord} (bárbara).`, 'success');
        }
        if (ok) { salvar(); enviarComando('config'); ta.value = ''; carregarDadosPainel(); }
    }

    // ============================================================
    // RENDER (cabeçalho de status + modelo + tabela de alvos)
    // ============================================================
    function render() {
        if (!painel) return;
        const aviso = document.getElementById('twfarm-aviso');
        const perfil = PERFIL_MUNDO;
        if (aviso) aviso.innerHTML = (perfil && perfil.hauls === 0)
            ? '<b style="color:var(--twui-red)">Este mundo está com o saque inativo — o Ataque em Massa não roda aqui.</b>'
            : (lerRuntime().pausadoBot ? '<b style="color:var(--twui-yellow)">Motor pausado pela proteção anti-bot — resolva a verificação na tela do jogo e religue.</b>' : '');
        const resumo = document.getElementById('twfarm-resumo');
        const d = dadosPainel;
        if (!d || !d.origem) {
            if (resumo) resumo.innerHTML = 'Sem dados ainda — clique em <b>Carregar dados</b>.';
            ui.updateStat('twfarm-stat-aldeia', '—');
            ui.updateStat('twfarm-stat-casa', '—');
            ui.updateStat('twfarm-stat-fora', '—');
        } else {
            ui.updateStat('twfarm-stat-aldeia', `${d.origem.nome} (${d.origem.coord})`);
            const casa = d.praca ? Object.values(d.praca.tropasCasa).reduce((s, n) => s + n, 0) : null;
            ui.updateStat('twfarm-stat-casa', casa != null ? fmtNum(casa) : '—');
            ui.updateStat('twfarm-stat-fora', d.praca ? fmtNum(d.praca.comandosFora) : '—');
            if (resumo) {
                const porUnidade = d.praca ? unidadesDoMundo().filter(u => (d.praca.tropasCasa[u] || 0) > 0)
                    .map(u => `${UNIDADES[u].nome} <b>${fmtNum(d.praca.tropasCasa[u])}</b>`).join(' · ') : '';
                resumo.innerHTML = `<b>${d.origem.nome}</b> <span style="opacity:.7">(${d.origem.coord})</span> — ` +
                    `${fmtNum(d.alvos.length)} alvo(s) na lista (${fmtNum(d.alvos.filter(a => !a.est.desativado).length)} ativos) · ` +
                    `modo <b>${estado.modo === 'relatorio' ? 'pelo relatório' : 'fixo'}</b>` +
                    (d.praca ? `<br><span style="opacity:.75">Em casa: ${porUnidade || 'nenhuma tropa'} · comandos fora: ${fmtNum(d.praca.comandosFora)}${d.praca.proximoEvento ? ` · próxima chegada/retorno às ${new Date(d.praca.proximoEvento).toLocaleTimeString('pt-BR')}` : ''}</span>` : '');
            }
        }
        ui.updateStat('twfarm-stat-sessao', estado.ataquesSessao);
        ui.updateStat('twfarm-stat-total', estado.ataquesTotal);
        renderAlvos();
    }

    const RESULTADO_TXT = { cheio: 'cheio', parcial: 'parcial', vazio: 'vazio', tropa: 'bateu em tropa' };
    function renderAlvos() {
        const tbody = document.getElementById('twfarm-tbody-alvos');
        if (!tbody) return;
        const d = dadosPainel;
        if (!d || !d.alvos.length) {
            tbody.innerHTML = ui.emptyRowHTML('', 'Nenhum alvo na lista', 'Ajuste o raio ou adicione coordenadas manuais', 7);
            return;
        }
        let html = '';
        for (const a of d.alvos) {
            const est = a.est;
            const estadoTxt = est.desativado ? 'fora da rotação (bateu em tropa)'
                : (est.proximaVisita && est.proximaVisita > Date.now()) ? `descansando até ${new Date(est.proximaVisita).toLocaleTimeString('pt-BR')}${est.vazioSeguidas >= 2 ? ' (esfriou)' : ''}`
                : 'ativo';
            html += `<tr>
                <td><b>${a.coord}</b>${a.tipo === 'manual' ? ' <span style="font-size:10px;color:var(--twui-text-dim);">manual</span>' : ''}</td>
                <td>${a.tipo === 'jogador' ? '<b>Jogador</b>' : 'Bárbara'}</td>
                <td>${fmtDist(a.dist)}</td>
                <td>${fmtNum(a.pontos)}</td>
                <td>${est.ultimoResultado ? (RESULTADO_TXT[est.ultimoResultado] || est.ultimoResultado) : '—'}</td>
                <td>${est.ultimoSaque ? fmtNum(est.ultimoSaque) : '—'}</td>
                <td>${estadoTxt} <button class="twfarm-btn-mini" data-excluir="${a.coord}">Excluir</button>${est.desativado ? ` <button class="twfarm-btn-mini" data-reativar="${a.coord}">Reativar</button>` : ''}</td>
            </tr>`;
        }
        tbody.innerHTML = html;
        tbody.querySelectorAll('[data-excluir]').forEach(btn => btn.addEventListener('click', () => {
            const coord = btn.getAttribute('data-excluir');
            if (!estado.exclusoes.includes(coord)) estado.exclusoes.push(coord);
            delete estado.alvosManuais[coord];
            salvar(); enviarComando('config');
            log(`Alvo ${coord} excluído da lista.`);
            carregarDadosPainel();
        }));
        tbody.querySelectorAll('[data-reativar]').forEach(btn => btn.addEventListener('click', () => {
            const coord = btn.getAttribute('data-reativar');
            const est = estadoAlvo(coord);
            est.desativado = false; est.vazioSeguidas = 0; est.proximaVisita = 0;
            salvar(); enviarComando('config');
            log(`Alvo ${coord} reativado — de volta à rotação.`, 'success');
            carregarDadosPainel();
        }));
    }

    // Editor do modelo de ataque: modo, grade do fixo, unidade de
    // carga e margem do relatório. Mudou, salvou (+ comando 'config').
    function renderModelo() {
        const box = document.getElementById('twfarm-modelo');
        if (!box) return;
        const mundo = unidadesDoMundo();
        const comCarga = mundo.filter(u => (CUSTOS?.[u]?.carry || 0) > 0);
        let html = `<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:6px;">
            <label style="font-size:11px;">Modo
                <select id="twfarm-modo" style="background:var(--twui-bg);border:1px solid var(--twui-border);color:var(--twui-text);border-radius:4px;padding:3px 5px;font-size:11px;">
                    <option value="fixo" ${estado.modo === 'fixo' ? 'selected' : ''}>Modelo fixo</option>
                    <option value="relatorio" ${estado.modo === 'relatorio' ? 'selected' : ''}>Pelo relatório (carga)</option>
                </select>
            </label>
            <label style="font-size:11px;">Unidade de carga
                <select id="twfarm-unidade-carga" style="background:var(--twui-bg);border:1px solid var(--twui-border);color:var(--twui-text);border-radius:4px;padding:3px 5px;font-size:11px;">
                    <option value="" ${!estado.unidadeCarga ? 'selected' : ''}>Automática (cav. leve / maior carga)</option>
                    ${comCarga.map(u => `<option value="${u}" ${estado.unidadeCarga === u ? 'selected' : ''}>${UNIDADES[u].nome} (carga ${CUSTOS[u].carry})</option>`).join('')}
                </select>
            </label>
            <label style="font-size:11px;">Margem do relatório
                <input id="twfarm-margem" type="number" min="0" max="300" step="5" value="${estado.margemPct}" style="width:64px;background:var(--twui-bg);border:1px solid var(--twui-border);color:var(--twui-text);border-radius:4px;padding:3px 5px;text-align:center;font-size:11px;"> %
            </label>
        </div>
        <div style="font-size:11px;opacity:.75;margin-bottom:6px;">Modelo fixo: a composição sai igual pra todo alvo, exatamente como configurada — alvo cujo limite de fake pede mais que a composição é pulado e avisado no log (o motor não completa). Pelo relatório: a unidade de carga vai na medida dos recursos que o último relatório viu no alvo, com a margem — alvo sem leitura cai no modelo fixo; a mesma regra do fake vale pro calculado.</div>
        <div class="twfarm-editor-grid">`;
        for (const u of mundo) {
            html += `<label class="twfarm-editor-item">
                <img src="${iconeUnidade(u)}" alt=""> ${UNIDADES[u].nome}
                <input type="number" min="0" step="1" value="${Math.max(0, estado.modeloFixo[u] || 0)}" data-comp="${u}">
            </label>`;
        }
        html += `</div>`;
        box.innerHTML = html;
        document.getElementById('twfarm-modo').addEventListener('change', (e) => {
            estado.modo = e.target.value === 'relatorio' ? 'relatorio' : 'fixo';
            salvar(); enviarComando('config');
            log(`Modo de ataque: ${estado.modo === 'relatorio' ? 'pelo relatório' : 'modelo fixo'}.`);
            render();
        });
        document.getElementById('twfarm-unidade-carga').addEventListener('change', (e) => {
            estado.unidadeCarga = e.target.value || '';
            salvar(); enviarComando('config');
            log(estado.unidadeCarga ? `Unidade de carga do modo relatório: ${UNIDADES[estado.unidadeCarga]?.nome || estado.unidadeCarga}.` : 'Unidade de carga: automática.');
        });
        document.getElementById('twfarm-margem').addEventListener('change', (e) => {
            estado.margemPct = Math.max(0, Math.min(300, Math.round(parseFloat(e.target.value) || 0)));
            salvar(); enviarComando('config');
            log(`Margem do modo relatório: ${estado.margemPct}%.`);
        });
        box.querySelectorAll('[data-comp]').forEach(inp => inp.addEventListener('change', () => {
            const u = inp.getAttribute('data-comp');
            estado.modeloFixo[u] = Math.max(0, Math.round(parseFloat(inp.value) || 0));
            salvar(); enviarComando('config');
            log(`Modelo fixo: ${UNIDADES[u]?.nome || u} = ${fmtNum(estado.modeloFixo[u])}.`);
        }));
    }

    // ============================================================
    // INÍCIO (o carregador: três modos — ver as seções MODO GUIA e RUNTIME)
    // ============================================================
    carregar();
    if (MODO_INERTE) {
        // Guia de um painel irmão (Construção/Recrutamento): nada roda
        // nem aparece aqui — um dashboard não flutua sobre o outro.
    } else if (MODO_SERVICO) {
        // Tela normal do jogo: botão lançador + SERVIÇO DE FUNDO.
        // Automático salvo como ligado RETOMA SOZINHO ao assumir a
        // liderança (decisão aprovada nos irmãos).
        montarBotaoLancador();
        iniciarServico();
    } else {
        // Guia do painel: só JANELA E CONTROLE. Nunca lidera nem envia.
        (async () => {
            const focoUrl = new URLSearchParams(location.search).get('village');
            if (focoUrl) estado.aldeiaId = parseInt(focoUrl) || estado.aldeiaId;
            if (!estado.aldeiaId) estado.aldeiaId = window.game_data?.village?.id || null;
            await carregarCustos();
            await carregarDadosMundo();
            // aldeias dele pro seletor da configBar
            const meuId = window.game_data?.player?.id;
            if (dadosPainel == null) {
                const dados = DADOS_MUNDO;
                const minhas = dados ? dados.aldeias.filter(a => meuId != null && String(a.player) === String(meuId)) : [];
                dadosPainel = { dados, origem: null, alvos: [], praca: null, minhas };
            }
            montarDashboard();
            espelharLogRuntime();
            const perfil = await carregarPerfilMundo();
            if (perfil && perfil.hauls === 0) log('Este mundo está com o saque inativo — o Ataque em Massa não roda aqui.', 'error');
            iniciarRefreshPainel();
            await carregarDadosPainel();
            log('Painel pronto (guia própria) — aqui é só janela e controle: quem envia os ataques é uma aba normal do jogo. Pode fechar esta guia que o motor continua.');
            if (window.__twlabOrigemAtaqueMassa === 'cache') log('Aviso: não consegui buscar a versão nova na Cloudflare — rodando da cópia local guardada (pode não ser a mais nova).', 'warning');
            else if (window.__twlabOrigemAtaqueMassa === 'cloudflare') log('Versão carregada da Cloudflare (fonte principal).');
            atualizarStatusMotor();
            if (estado.auto && !liderVivo()) log('Automático está ligado, mas parado — nenhuma aba do jogo aberta.', 'warning');
        })();
    }
})();
