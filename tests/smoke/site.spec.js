import { expect, test } from "@playwright/test";

test("home page renders key sections", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/Learning Assistant/i);
    await expect(page.locator("#home")).toBeVisible();
    await expect(page.locator("#about")).toBeVisible();
    await expect(page.locator("#services")).toBeVisible();
    await expect(page.locator("#experience")).toBeVisible();
    await expect(page.locator("#portfolio")).toBeVisible();
    await expect(page.locator("#contact")).toBeVisible();
});

test("language switch opens Arabic page with RTL direction", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Arabic" }).click();
    await expect(page).toHaveURL(/\/ar\.html$/);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
});

test("mobile menu opens and closes", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const menuButton = page.locator("#mobile-menu-btn");
    const closeButton = page.locator("#close-mobile-menu");
    const dialog = page.locator("#mobile-menu");

    await menuButton.click();
    await expect(dialog).toHaveAttribute("aria-hidden", "false");
    await closeButton.click();
    await expect(dialog).toHaveAttribute("aria-hidden", "true");
});

test("portfolio modal opens and closes", async ({ page }) => {
    await page.goto("/");
    const firstPortfolio = page.locator(".portfolio-item").first();
    await firstPortfolio.click();

    const modal = page.locator("#pdf-modal");
    const viewer = page.locator("#pdf-viewer");
    await expect(modal).toHaveAttribute("aria-hidden", "false");
    await expect(viewer).toHaveAttribute("src", /assets\/docs\/.+\.pdf/);

    await page.locator("#close-modal").click();
    await expect(modal).toHaveAttribute("aria-hidden", "true");
});

test("contact form submits with success message", async ({ page }) => {
    await page.route("**/api/contact", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ success: true, message: "Email sent successfully" })
        });
    });

    await page.goto("/");
    await page.fill("#name", "Test Candidate");
    await page.fill("#email", "test@example.com");
    await page.selectOption("#inquiry-type", "job");
    await page.fill("#message", "Hello from smoke test.");
    await page.getByRole("button", { name: /Send Message/i }).click();
    await expect(page.locator("#form-status")).toContainText("Thank you!");
});

test("promo microsite renders from local static assets", async ({ page }) => {
    await page.goto("/suraga-promo/");
    await expect(page).toHaveTitle(/Educator & AI Literacy/i);
    await expect(page.locator("#root > *")).toBeVisible();
});

test("pitch deck microsite renders from local static assets", async ({ page }) => {
    await page.goto("/suraga-pitch-deck/");
    await expect(page).toHaveTitle(/Pitch Deck/i);
    await expect(page.locator("#root > *")).toBeVisible();
});

test("language switcher does not overlap nav links in English or Arabic", async ({ page }) => {
    for (const [path, width] of [["/", 1280], ["/", 1024], ["/ar.html", 1280], ["/ar.html", 1024]]) {
        await page.setViewportSize({ width, height: 720 });
        await page.goto(path);

        const langBox = await page.locator("#lang-switch").boundingBox();
        const navBoxes = await page.locator(".nav-link").evaluateAll((els) =>
            els.map((el) => {
                const r = el.getBoundingClientRect();
                return { text: el.textContent?.trim(), left: r.left, right: r.right, top: r.top, bottom: r.bottom };
            })
        );

        expect(langBox).not.toBeNull();
        for (const nav of navBoxes) {
            const overlapsX = langBox.x < nav.right && langBox.x + langBox.width > nav.left;
            const overlapsY = langBox.y < nav.bottom && langBox.y + langBox.height > nav.top;
            expect(overlapsX && overlapsY, `Overlap on ${path} @ ${width}px with nav "${nav.text}"`).toBe(false);
        }
    }
});

test("scroll-reveal sections become visible when scrolled into view", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/");

    for (const id of ["about", "services", "experience", "testimonials", "portfolio", "contact"]) {
        const section = page.locator(`#${id}`);
        await section.scrollIntoViewIfNeeded();
        await expect(section).toHaveClass(/revealed/);
        await expect(section).toHaveCSS("opacity", "1");
    }
});

test("parallax background portrait is visible and moves on scroll", async ({ page }) => {
    for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 720 });
        await page.goto("/");

        const beforeStyles = await page.evaluate(() => {
            const bg = document.querySelector(".animated-bg");
            const cs = window.getComputedStyle(bg, "::before");
            return {
                display: cs.display,
                opacity: parseFloat(cs.opacity),
                backgroundImage: cs.backgroundImage
            };
        });

        expect(beforeStyles.display).not.toBe("none");
        expect(beforeStyles.opacity).toBeGreaterThanOrEqual(0.15);
        expect(beforeStyles.backgroundImage).toMatch(/bg-texture/);
    }

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/");
    await page.evaluate(() => window.scrollTo(0, 500));
    await page.waitForFunction(() => {
        const val = document.querySelector(".animated-bg")?.style.getPropertyValue("--bg-parallax-y") || "0px";
        return parseFloat(val) > 10;
    });
});
