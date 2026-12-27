// ==UserScript==
// @name         TW Lab — Recrutamento Automático
// @namespace    https://github.com/giovaniguedes/tw-lab
// @version      1.4.0
// @downloadURL  https://raw.githubusercontent.com/giovaniguedes/tw-lab/main/scripts/recrutamento-automatico.user.js
// @updateURL    https://raw.githubusercontent.com/giovaniguedes/tw-lab/main/scripts/recrutamento-automatico.user.js
// @description  CARREGADOR FINO do Recrutamento Automático: a cada abertura de página, busca o UI Kit e o motor na Cloudflare (Worker tw-lab, fonte principal) e executa a versão mais nova; se a Cloudflare estiver fora do ar, roda a última cópia boa guardada. Toda a lógica mora no motor (scripts/motor-recrutamento.js) — aqui não tem regra de negócio.
// @match        https://*.tribalwars.com.br/game.php*
// @grant        GM_xmlhttpRequest
// @connect      tw-lab.giovani-guedes.workers.dev
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    // ============================================================
    // CARREGADOR FINO (modelo decidido em 27/12/2026)
    //
    // O Tampermonkey instala só este arquivo. Kit e motor vivem no
    // Worker `tw-lab` da Cloudflare (FONTE PRINCIPAL) e são buscados
    // FRESCOS a cada abertura de página (com cache-buster):
    //   1) /tw-ui-kit.js          (o kit visual, compartilhado)
    //   2) /motor-recrutamento.js (toda a lógica do painel)
    // Cada busca que dá certo GUARDA o texto no localStorage como
    // última cópia boa; se a busca falhar (Cloudflare fora do ar),
    // executa a cópia guardada; sem rede e sem cópia, não faz nada.
    // O GitHub é só o arquivo do código-fonte — o carregador NÃO
    // busca nada de lá (decisão do Giovani: sem segundo da fila).
    //
    // A execução é por INJEÇÃO no contexto da página (elemento
    // <script>), porque kit e motor usam os globais do jogo
    // (game_data, fetch da página...) — é o mesmo contexto em que
    // eles rodavam no modelo antigo (@grant none + @require).
    // O carregador não conhece regra de negócio: quem decide tudo
    // (botão na tela do jogo, guia do dashboard, rodízio) é o motor.
    // ============================================================

    var URL_KIT = 'https://tw-lab.giovani-guedes.workers.dev/tw-ui-kit.js';
    var URL_MOTOR = 'https://tw-lab.giovani-guedes.workers.dev/motor-recrutamento.js';
    var CACHE_KIT = 'twlab_cache_kit';
    var CACHE_MOTOR = 'twlab_cache_motor_recrutamento';
    var GLOBAL_ORIGEM = '__twlabOrigemRecrutamento';

    function buscar(url) {
        return new Promise(function (resolve) {
            try {
                GM_xmlhttpRequest({
                    method: 'GET',
                    url: url + '?t=' + Date.now(),
                    timeout: 15000,
                    onload: function (r) {
                        resolve(r && r.status >= 200 && r.status < 300 && r.responseText ? r.responseText : null);
                    },
                    onerror: function () { resolve(null); },
                    ontimeout: function () { resolve(null); }
                });
            } catch (e) { resolve(null); }
        });
    }

    // Cloudflare primeiro; falhou, última cópia boa.
    // Retorna {codigo, origem} ('cloudflare' ou 'cache') ou null.
    function obter(url, chaveCache) {
        return buscar(url).then(function (texto) {
            if (texto) {
                try { localStorage.setItem(chaveCache, texto); } catch (e) {}
                return { codigo: texto, origem: 'cloudflare' };
            }
            var copia = null;
            try { copia = localStorage.getItem(chaveCache); } catch (e) {}
            return copia ? { codigo: copia, origem: 'cache' } : null;
        });
    }

    function injetar(codigo) {
        var s = document.createElement('script');
        s.textContent = codigo;
        (document.head || document.documentElement).appendChild(s);
        if (s.parentNode) s.parentNode.removeChild(s);
    }

    obter(URL_KIT, CACHE_KIT).then(function (kit) {
        if (!kit) return null;
        // Guarda avaliada NO contexto da página: o kit entra uma vez só,
        // mesmo com os dois carregadores do lab instalados e buscando em
        // paralelo — quem injeta primeiro marca a página, o outro vira no-op.
        injetar('if (!window.__twlabKitCarregado) { window.__twlabKitCarregado = true;\n' + kit.codigo + '\n}');
        return obter(URL_MOTOR, CACHE_MOTOR);
    }).then(function (motor) {
        if (!motor) return;
        // A origem ('cloudflare' ou 'cache') vai pra página junto: é dela
        // que o motor lê pra avisar no log a fonte da versão em execução.
        injetar('window.' + GLOBAL_ORIGEM + ' = ' + JSON.stringify(motor.origem) + ';\n' + motor.codigo);
    }).catch(function () { /* sem rede e sem cópia: silêncio */ });
})();
