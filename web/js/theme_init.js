// Runs synchronously in <head> before first paint to avoid theme/style flash
// while allowing a strict Content-Security-Policy (script-src 'self' without 'unsafe-inline').
(function () {
    try {
        var isDay = localStorage.getItem('avledger_theme') === 'day';
        var rawStyle = localStorage.getItem('avledger_ui_style');
        var st = (rawStyle === 'ecam' || rawStyle === 'glass') ? rawStyle : 'modern';
        if (isDay) {
            document.documentElement.dataset.theme = 'day';
        } else {
            delete document.documentElement.dataset.theme;
        }
        if (st === 'modern' || st === 'glass') {
            document.documentElement.dataset.style = st;
        } else {
            delete document.documentElement.dataset.style;
        }
        var m = document.getElementById('meta-theme-color');
        if (m) {
            var col = st === 'glass'
                ? (isDay ? '#DCE8F7' : '#040814')
                : (st === 'modern'
                    ? (isDay ? '#FFFFFF' : '#0D1117')
                    : (isDay ? '#0E1519' : '#080C0F'));
            m.setAttribute('content', col);
        }
    } catch (e) {
        // ignore storage restrictions
    }
})();
