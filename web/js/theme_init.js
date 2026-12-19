// Runs synchronously in <head> before first paint to avoid dark/day theme flash
// while allowing a strict Content-Security-Policy (script-src 'self' without 'unsafe-inline').
(function () {
    try {
        if (localStorage.getItem('avledger_theme') === 'day') {
            document.documentElement.dataset.theme = 'day';
            var m = document.getElementById('meta-theme-color');
            if (m) m.setAttribute('content', '#0E1519');
        }
    } catch (e) {
        // ignore storage restrictions
    }
})();
