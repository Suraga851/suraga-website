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
    await expect(page.locator("#pdf-download")).toHaveAttribute("download", /.+\.pdf$/);
    await expect(page.locator("#pdf-open-external")).toHaveAttribute("href", /doc-viewer\.html\?doc=/);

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

test("mobile credential tap opens self-hosted PDF viewer in a new tab with download and zoom", async ({
    page,
    context
}) => {
    // Enforce the exact production CSP from vercel.json on the viewer page to guarantee zero CSP errors.
    const prodCsp =
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https:; connect-src 'self'; frame-src 'self'; object-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';";

    await context.route("**/doc-viewer.html*", async (route) => {
        const response = await route.fetch();
        await route.fulfill({
            response,
            headers: {
                ...response.headers(),
                "content-security-policy": prodCsp
            }
        });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    const [popup] = await Promise.all([
        context.waitForEvent("page"),
        page.locator(".portfolio-item").first().click()
    ]);

    const pageErrors = [];
    popup.on("pageerror", (err) => pageErrors.push(err.message));

    await popup.setViewportSize({ width: 390, height: 844 });
    await expect(popup).toHaveURL(/\/doc-viewer\.html\?doc=cv-suraga-dubai&lang=en$/);

    // Wait for PDF.js to render all 3 pages of the CV into canvases
    await expect(popup.locator("#page-count")).toHaveText("3", { timeout: 20000 });
    await expect(popup.locator("#pages-container canvas")).toHaveCount(3);
    await expect(popup.locator("#loading-box")).toBeHidden();

    // Verify rendered canvas has real dimensions and does not overlap the toolbar
    const toolbarBox = await popup.locator(".viewer-toolbar").boundingBox();
    const canvasBox = await popup.locator("#pages-container canvas").first().boundingBox();
    expect(toolbarBox).not.toBeNull();
    expect(canvasBox).not.toBeNull();
    expect(canvasBox.width).toBeGreaterThan(250);
    expect(canvasBox.y).toBeGreaterThanOrEqual(toolbarBox.y + toolbarBox.height);
    const initialWidth = canvasBox.width;

    // Verify in-viewer Download button points to the real PDF with download attribute
    const downloadBtn = popup.locator("#download-btn");
    await expect(downloadBtn).toBeVisible();
    await expect(downloadBtn).toHaveAttribute("href", "/assets/docs/cv-suraga-dubai.pdf");
    await expect(downloadBtn).toHaveAttribute("download", "cv-suraga-dubai.pdf");

    // Verify Zoom In grows the rendered page and Fit restores it
    await popup.locator("#zoom-in").click();
    await expect(popup.locator("#zoom-reset")).toHaveText("125%");
    const zoomedWidth = await popup.locator("#pages-container canvas").first().evaluate((el) => el.getBoundingClientRect().width);
    expect(zoomedWidth).toBeGreaterThan(initialWidth);

    await popup.locator("#zoom-reset").click();
    await expect(popup.locator("#zoom-reset")).toHaveText("Fit");
    expect(pageErrors).toEqual([]);
    await popup.close();
});

test("PDF viewer supports Arabic RTL and rejects non-allowlisted documents", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/doc-viewer.html?doc=experience-letter-taaleem&lang=ar");

    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("#doc-title")).toContainText("خطاب خبرة تعليم");
    await expect(page.locator("#page-count")).toHaveText("1", { timeout: 20000 });
    await expect(page.locator("#download-btn")).toHaveAttribute("href", "/assets/docs/experience-letter-taaleem.pdf");

    // Path traversal / unknown doc rejected cleanly by allowlist
    await page.goto("/doc-viewer.html?doc=../../etc/passwd");
    await expect(page.locator("#error-box")).toBeVisible();
    await expect(page.locator("#error-text")).toContainText("Document not found");
    await expect(page.locator("#pages-container canvas")).toHaveCount(0);
});
