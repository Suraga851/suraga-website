export const initRevealSections = () => {
    const revealSections = Array.from(document.querySelectorAll(".reveal-section"));
    if (revealSections.length === 0) return;

    const remaining = new Set(revealSections);

    const markRevealed = (section, observer) => {
        if (!remaining.has(section)) return;
        section.classList.add("revealed");
        remaining.delete(section);
        if (observer) observer.unobserve(section);
    };

    const revealVisibleOrPassed = (observer) => {
        const triggerY = window.innerHeight + 80;
        remaining.forEach((section) => {
            const rect = section.getBoundingClientRect();
            if (rect.top <= triggerY) {
                markRevealed(section, observer);
            }
        });
    };

    if ("IntersectionObserver" in window) {
        let rafId = null;
        const revealObserver = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting || entry.boundingClientRect.top <= window.innerHeight + 80) {
                        markRevealed(entry.target, revealObserver);
                    }
                });
                if (remaining.size === 0) {
                    cleanupListeners();
                }
            },
            { threshold: 0, rootMargin: "0px 0px 80px 0px" }
        );

        const scheduleFallbackCheck = () => {
            if (rafId !== null) return;
            rafId = window.requestAnimationFrame(() => {
                rafId = null;
                revealVisibleOrPassed(revealObserver);
                if (remaining.size === 0) {
                    cleanupListeners();
                }
            });
        };

        const cleanupListeners = () => {
            window.removeEventListener("scroll", scheduleFallbackCheck);
            window.removeEventListener("resize", scheduleFallbackCheck);
            window.removeEventListener("hashchange", scheduleFallbackCheck);
        };

        revealSections.forEach((section) => revealObserver.observe(section));
        revealVisibleOrPassed(revealObserver);

        if (remaining.size > 0) {
            window.addEventListener("scroll", scheduleFallbackCheck, { passive: true });
            window.addEventListener("resize", scheduleFallbackCheck);
            window.addEventListener("hashchange", scheduleFallbackCheck);
        }
        return;
    }

    revealSections.forEach((section) => section.classList.add("revealed"));
};
