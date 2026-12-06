// Live updates without a page reload.
//
// Any element with data-live-url="..." is polled every data-live-interval
// milliseconds. The route returns an HTML fragment; it replaces the element's
// inner HTML only when the fragment actually changed, so the page updates the
// moment data changes (a registration, a time-in, a batch edit) and stays still
// otherwise. No dependencies, and polling pauses while the tab is hidden.

(function () {
    var DEFAULT_INTERVAL = 4000;

    function captureState(el) {
        var radios = {};
        el.querySelectorAll('input[type="radio"]').forEach(function (input) {
            if (input.checked) radios[input.name] = input.value;
        });
        var fields = {};
        el.querySelectorAll('input:not([type="radio"]), select, textarea').forEach(function (field) {
            if (field.name) fields[field.name] = field.value;
        });
        return { radios: radios, fields: fields, scroll: el.scrollTop };
    }

    function restoreState(el, state) {
        Object.keys(state.radios).forEach(function (name) {
            var wanted = state.radios[name];
            el.querySelectorAll('input[type="radio"][name="' + name + '"]').forEach(function (input) {
                input.checked = input.value === wanted;
            });
        });
        Object.keys(state.fields).forEach(function (name) {
            var field = el.querySelector('[name="' + name + '"]');
            if (field && document.activeElement !== field) field.value = state.fields[name];
        });
        el.scrollTop = state.scroll;
    }

    function watch(el) {
        if (el.dataset.liveReady) return;
        el.dataset.liveReady = '1';

        var url = el.dataset.liveUrl;
        var interval = parseInt(el.dataset.liveInterval, 10) || DEFAULT_INTERVAL;
        var lastSeen = null;
        var inFlight = false;

        function poll() {
            if (inFlight || document.hidden) return;
            inFlight = true;

            fetch(url, {
                cache: 'no-store',
                // The header stops ngrok's free-tier browser warning page from
                // being returned instead of a fragment when running behind a tunnel.
                headers: { 'X-Requested-With': 'fetch', 'ngrok-skip-browser-warning': 'true' },
            })
                .then(function (response) {
                    // A redirect means the admin session expired; reload so the
                    // browser lands on the login page instead of swapping in it.
                    if (response.redirected) {
                        window.location.reload();
                        throw new Error('redirected');
                    }
                    if (!response.ok) throw new Error('HTTP ' + response.status);
                    return response.text();
                })
                .then(function (html) {
                    if (html === lastSeen) return;
                    lastSeen = html;
                    var state = captureState(el);
                    el.innerHTML = html;
                    restoreState(el, state);
                    document.dispatchEvent(new CustomEvent('live:updated', { detail: { target: el } }));
                })
                .catch(function () {
                    // Keep the last good view; the next tick tries again.
                })
                .then(function () {
                    inFlight = false;
                });
        }

        document.addEventListener('visibilitychange', function () {
            if (!document.hidden) poll();
        });

        poll();
        setInterval(poll, interval);
    }

    function start() {
        document.querySelectorAll('[data-live-url]').forEach(watch);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();
