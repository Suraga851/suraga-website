(function () {
    var key = "suraga-theme";
    var stored = null;
    try {
        stored = localStorage.getItem(key);
    } catch (e) {}

    var theme = stored;
    if (theme !== "dark" && theme !== "light") {
        theme = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
            ? "dark"
            : "light";
    }

    document.documentElement.setAttribute("data-theme", theme);
})();