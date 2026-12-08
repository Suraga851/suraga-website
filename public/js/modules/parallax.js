/**
 * Parallax Background Portrait & Hero Image
 * Smooth depth effect on the background portrait and hero image during scroll.
 */

export function initParallaxHero() {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const animatedBg = document.querySelector(".animated-bg");
    const heroImage = document.querySelector(".hero-image");
    const heroContainer = document.querySelector(".hero-image-container");
    const heroSection = document.querySelector(".hero-section");

    if (!animatedBg && (!heroImage || !heroSection)) return;

    let currentScrollY = window.scrollY || document.documentElement.scrollTop || 0;
    let targetScrollY = currentScrollY;
    let rafId = null;

    function applyParallax(scrollY) {
        if (animatedBg) {
            const maxBgShift = Math.min(window.innerHeight * 0.14, 120);
            const bgShift = Math.max(-maxBgShift, Math.min(maxBgShift, scrollY * 0.12));
            const bgRot = Math.sin(scrollY * 0.0005) * 1.1;
            animatedBg.style.setProperty("--bg-parallax-y", `${bgShift.toFixed(2)}px`);
            animatedBg.style.setProperty("--bg-parallax-rot", `${bgRot.toFixed(3)}deg`);
        }

        if (heroImage && heroSection) {
            const sectionRect = heroSection.getBoundingClientRect();
            const viewportHeight = window.innerHeight;
            if (sectionRect.bottom >= 0 && sectionRect.top <= viewportHeight) {
                const heroShift = Math.max(-36, Math.min(36, scrollY * 0.08));
                heroImage.style.transform = `translate3d(0, ${heroShift.toFixed(2)}px, 0) scale(1.02)`;

                if (heroContainer) {
                    const rotateX = Math.max(-3, Math.min(3, heroShift * 0.08));
                    heroContainer.style.transform = `perspective(1000px) rotateX(${rotateX.toFixed(2)}deg)`;
                }
            }
        }
    }

    function tick() {
        const diff = targetScrollY - currentScrollY;
        if (Math.abs(diff) < 0.25) {
            currentScrollY = targetScrollY;
            applyParallax(currentScrollY);
            rafId = null;
            return;
        }

        currentScrollY += diff * 0.12;
        applyParallax(currentScrollY);
        rafId = window.requestAnimationFrame(tick);
    }

    function onScroll() {
        targetScrollY = window.scrollY || document.documentElement.scrollTop || 0;
        if (rafId === null) {
            rafId = window.requestAnimationFrame(tick);
        }
    }

    window.addEventListener("scroll", onScroll, { passive: true });
    applyParallax(currentScrollY);
}
