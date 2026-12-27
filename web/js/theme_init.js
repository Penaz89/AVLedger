// Runs synchronously in <head> before first paint to avoid theme/style flash
// while allowing a strict Content-Security-Policy (script-src 'self' without 'unsafe-inline').
(function () {
    try {
        var isDay = localStorage.getItem('avledger_theme') === 'day';
        var st = localStorage.getItem('avledger_ui_style');
        if (isDay) {
            document.documentElement.dataset.theme = 'day';
        }
        if (st === 'modern' || st === 'glass') {
            document.documentElement.dataset.style = st;
        }
        var m = document.getElementById('meta-theme-color');
        if (m) {
            var col = st === 'glass'
                ? (isDay ? '#DCE8F7' : '#070B14')
                : (st === 'modern'
                    ? (isDay ? '#FFFFFF' : '#0D1117')
                    : (isDay ? '#0E1519' : '#080C0F'));
            m.setAttribute('content', col);
        }
    } catch (e) {
        // ignore storage restrictions
    }
})();
