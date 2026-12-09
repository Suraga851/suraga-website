import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { locales, siteConfig } from "../site-src/content.mjs";

const currentFile = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(currentFile), "..");
const publicDir = path.join(rootDir, "public");
const googleSiteVerification = process.env.GOOGLE_SITE_VERIFICATION?.trim() || "";

const { shared, ...localeMap } = locales;

const escapeHtml = (value) =>
    String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");

const pageUrl = (locale) => `${siteConfig.baseUrl}${locale.path}`;

const assetUrl = (value) => {
    if (value.startsWith("http://") || value.startsWith("https://")) {
        return value;
    }

    const normalized = value.startsWith("/") ? value.slice(1) : value;
    return `${siteConfig.baseUrl}/${normalized}`;
};

const withExtension = (assetPath, extension) => assetPath.replace(/\.[^./]+$/u, extension);

const structuredDataFor = (locale, canonical) => {
    const personId = `${siteConfig.baseUrl}#person`;
    const siteId = `${siteConfig.baseUrl}#website`;
    const pageId = `${canonical}#webpage`;
    const socialImageUrl = assetUrl(siteConfig.socialImagePath || siteConfig.headshotPath);

    return JSON.stringify(
        [
            {
                "@context": "https://schema.org",
                "@type": "WebSite",
                "@id": siteId,
                name: siteConfig.siteName,
                alternateName: Array.isArray(siteConfig.searchAliases)
                    ? siteConfig.searchAliases
                    : undefined,
                url: `${siteConfig.baseUrl}/`,
                inLanguage: locale.lang
            },
            {
                ...locale.schema,
                "@id": personId,
                url: pageUrl(locale),
                image: socialImageUrl
            },
            {
                "@context": "https://schema.org",
                "@type": "WebPage",
                "@id": pageId,
                url: canonical,
                name: locale.meta.title,
                description: locale.meta.description,
                inLanguage: locale.lang,
                isPartOf: { "@id": siteId },
                about: { "@id": personId },
                primaryImageOfPage: socialImageUrl
            }
        ],
        null,
        4
    );
};

const navLinks = (locale, itemClass) =>
    shared.navIds
        .map(
            (id) =>
                `                <li><a href="#${id}" class="${itemClass}">${escapeHtml(
                    locale.nav[id]
                )}</a></li>`
        )
        .join("\n");

const mobileNavLinks = (locale) =>
    shared.navIds
        .map(
            (id) =>
                `            <a href="#${id}" class="mobile-nav-link">${escapeHtml(locale.nav[id])}</a>`
        )
        .join("\n");

const heroBadges = (locale) =>
    locale.hero.badges
        .map((badge) => `                    <span class="skill-badge">${escapeHtml(badge)}</span>`)
        .join("\n");

const aboutParagraphs = (locale) =>
    locale.about.paragraphs
        .map((paragraph) => `                    <p class="text-body">${escapeHtml(paragraph)}</p>`)
        .join("\n");

const statsCards = (locale) =>
    locale.about.stats
        .map(
            (stat) => {
                const numericValue = parseFloat(stat.value.replace(/[^\d.]/g, '')) || 0;
                const suffix = stat.value.replace(/[\d.]/g, '');
                return `                        <div class="stat-card">
                            <span class="stat-number" data-counter="${numericValue}" data-counter-suffix="${escapeHtml(suffix)}" data-counter-duration="1800">${escapeHtml(stat.value)}</span>
                            <span class="stat-label">${escapeHtml(stat.label)}</span>
                        </div>`;
            }
        )
        .join("\n");

const quickFactItems = (locale) =>
    locale.about.quickFacts
        .map(
            (fact) => `                            <li class="quick-fact-item">
                                <i class="fas ${escapeHtml(fact.icon)} icon-accent icon-w6"></i>
                                <span><strong>${escapeHtml(fact.label)}:</strong> ${escapeHtml(fact.value)}</span>
                            </li>`
        )
        .join("\n");

const services = (locale) => {
    // Bento grid layout: assign sizes based on index for visual variety
    const sizes = [
        { colSpan: 2, rowSpan: 2 }, // Featured - large
        { colSpan: 1, rowSpan: 1 },
        { colSpan: 1, rowSpan: 1 },
        { colSpan: 1, rowSpan: 1 },
        { colSpan: 1, rowSpan: 1 },
        { colSpan: 1, rowSpan: 1 },
        { colSpan: 2, rowSpan: 1 }, // Wide at bottom
    ];
    
    return locale.services.items
        .map((service, index) => {
            const size = sizes[index] || { colSpan: 1, rowSpan: 1 };
            const style = `grid-column: span ${size.colSpan}; grid-row: span ${size.rowSpan};`;
            
            return `            <div class="service-card bento-card" style="${style}" data-tilt data-tilt-max="6" data-tilt-scale="1.015" data-tilt-glare="true">
                    <div class="service-icon">
                        <i class="fas ${escapeHtml(service.icon)}"></i>
                    </div>
                    <h3 class="service-title">${escapeHtml(service.title)}</h3>
                    <p class="service-desc">${escapeHtml(service.description)}</p>
                </div>`;
        })
        .join("\n");
};

const experienceItems = (locale) =>
    locale.experience.items
        .map((item) => {
            const bullets = item.bullets
                .map((bullet) => `                            <li>${escapeHtml(bullet)}</li>`)
                .join("\n");

            return `                <div class="timeline-item">
                    <div class="timeline-content" data-tilt data-tilt-max="4" data-tilt-scale="1.005">
                        <div class="timeline-header">
                            <h3 class="timeline-title">${escapeHtml(item.role)}</h3>
                        </div>
                        <h4 class="timeline-company">${escapeHtml(item.company)}</h4>
                        <p class="timeline-date">
                            <i class="fas fa-calendar-alt"></i>${escapeHtml(item.period)}
                        </p>
                        <ul class="experience-list">
${bullets}
                        </ul>
                    </div>
                </div>`;
        })
        .join("\n\n");

const testimonialCards = (locale) =>
    locale.testimonials.items
        .map(
            (item) => `                <figure class="testimonial-card" data-tilt data-tilt-max="3" data-tilt-scale="1.01">
                    <blockquote class="testimonial-quote">${escapeHtml(item.quote)}</blockquote>
                    <figcaption class="testimonial-author">
                        <span class="testimonial-avatar" aria-hidden="true">${escapeHtml(item.avatar)}</span>
                        <span class="testimonial-info">
                            <span class="testimonial-name">${escapeHtml(item.author)}</span>
                            <span class="testimonial-role">${escapeHtml(item.role)}</span>
                        </span>
                    </figcaption>
                </figure>`
        )
        .join("\n\n");

const portfolioItems = (locale) =>
    locale.portfolio.items
        .map(
            (item) => `                <div class="portfolio-item" data-doc="${escapeHtml(item.doc)}">
                    <div class="portfolio-card" data-tilt data-tilt-max="5" data-tilt-scale="1.01" data-tilt-glare="true">
                        <div class="portfolio-icon ${escapeHtml(item.type)}">
                            <i class="fas ${item.type === "cert" ? "fa-certificate" : "fa-file-pdf"}"></i>
                        </div>
                        <h3 class="portfolio-name">${escapeHtml(item.title)}</h3>
                        <p class="portfolio-org">${escapeHtml(item.subtitle)}</p>
                        <span class="portfolio-action">
                            <i class="fas fa-eye"></i>${escapeHtml(locale.portfolio.actionText)}
                        </span>
                    </div>
                </div>`
        )
        .join("\n");

// Decorative SVG wave divider, rendered at the seam between two sections.
// Fill is driven by CSS `color: var(--bg-light)` + `fill: currentColor`, so it
// adapts to light/dark theme automatically. aria-hidden (decorative); static
// (no motion) so reduced-motion users are unaffected.
const sectionDivider = () => `
            <div class="section-divider" aria-hidden="true">
                <svg viewBox="0 0 1440 60" preserveAspectRatio="none" focusable="false">
                    <path d="M0,30 C240,60 480,0 720,18 C960,36 1200,60 1440,24 L1440,60 L0,60 Z"></path>
                </svg>
            </div>`;

const inquiryOptions = (locale) =>
    shared.inquiryOptions
        .map(
            (option) =>
                `                                <option value="${option.value}">${escapeHtml(
                    locale.contact.form.inquiryLabels[option.key]
                )}</option>`
        )
        .join("\n");

const footerLinks = (locale) =>
    ["about", "services", "experience", "contact"]
        .map(
            (id) =>
                `                        <li><a href="#${id}">${escapeHtml(locale.nav[id])}</a></li>`
        )
        .join("\n");

const renderPage = (localeKey, locale) => {
    const enHref = `${siteConfig.baseUrl}/`;
    const arHref = `${siteConfig.baseUrl}/ar.html`;
    const canonical = localeKey === "en" ? enHref : arHref;
    const ogLocale = localeKey === "en" ? "en_US" : "ar_AE";
    const ogLocaleAlternate = localeKey === "en" ? "ar_AE" : "en_US";
    const socialImageUrl = assetUrl(siteConfig.socialImagePath || siteConfig.headshotPath);
    const mobileMenuClosedClass = locale.dir === "rtl" ? "-translate-x-full" : "translate-x-full";
    const rtlNavClass = locale.dir === "rtl" ? " nav-links-rtl" : "";
    const heroImageRtlClass = locale.dir === "rtl" ? " hero-image-rtl" : "";
    const timelineRtlClass = locale.dir === "rtl" ? " rtl-timeline" : "";
    const rtlComment = locale.dir === "rtl" ? " (Arabic)" : "";
    const nameAriaLabel = locale.dir === "rtl" ? "الاسم الكامل" : "Full name";
    const emailAriaLabel = locale.dir === "rtl" ? "البريد الإلكتروني" : "Email address";
    const inquiryAriaLabel = locale.dir === "rtl" ? "نوع الاستفسار" : "Inquiry type";
    const messageAriaLabel = locale.dir === "rtl" ? "الرسالة" : "Message";
    const headshotWebpPath = withExtension(siteConfig.headshotPath, ".webp");
    const headshotAvifPath = withExtension(siteConfig.headshotPath, ".avif");
    const titleSuffix = locale.hero.titleSuffix
        ? `\n                ${escapeHtml(locale.hero.titleSuffix)}`
        : "";

    return `<!DOCTYPE html>
<html lang="${locale.lang}" dir="${locale.dir}">

<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="description" content="${escapeHtml(locale.meta.description)}">
    <meta name="keywords" content="${escapeHtml(locale.meta.keywords)}">
    <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">
    <meta name="googlebot" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">
    <meta name="author" content="${escapeHtml(siteConfig.siteName)}">
    <meta name="theme-color" content="${escapeHtml(siteConfig.themeColor || "#0d9488")}">
    ${
        googleSiteVerification
            ? `<meta name="google-site-verification" content="${escapeHtml(googleSiteVerification)}">`
            : ""
    }
    <meta property="og:title" content="${escapeHtml(locale.meta.ogTitle)}">
    <meta property="og:description" content="${escapeHtml(locale.meta.ogDescription)}">
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="${escapeHtml(siteConfig.siteName)}">
    <meta property="og:url" content="${escapeHtml(canonical)}">
    <meta property="og:locale" content="${escapeHtml(ogLocale)}">
    <meta property="og:locale:alternate" content="${escapeHtml(ogLocaleAlternate)}">
    <meta property="og:image" content="${escapeHtml(socialImageUrl)}">
    <meta property="og:image:alt" content="${escapeHtml(locale.meta.ogTitle)}">
    <meta property="og:image:type" content="image/jpeg">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${escapeHtml(locale.meta.ogTitle)}">
    <meta name="twitter:description" content="${escapeHtml(locale.meta.ogDescription)}">
    <meta name="twitter:image" content="${escapeHtml(socialImageUrl)}">
    <meta name="twitter:image:alt" content="${escapeHtml(locale.meta.ogTitle)}">
    <title>${escapeHtml(locale.meta.title)}</title>

    <!-- Canonical & Hreflang -->
    <link rel="canonical" href="${escapeHtml(canonical)}">
    <link rel="alternate" hreflang="en" href="${escapeHtml(enHref)}">
    <link rel="alternate" hreflang="ar" href="${escapeHtml(arHref)}">
    <link rel="alternate" hreflang="x-default" href="${escapeHtml(enHref)}">
    <link rel="sitemap" type="application/xml" href="${escapeHtml(siteConfig.baseUrl)}/sitemap.xml">

    <!-- Preload critical assets -->
    <link rel="preload" as="style" href="__ASSET_CSS__">
    <link rel="preload" as="image" href="${escapeHtml(headshotWebpPath)}" type="image/webp" fetchpriority="high">
    <link rel="icon" type="image/png" sizes="32x32" href="assets/images/favicon-32.png">
    <link rel="icon" type="image/png" sizes="64x64" href="assets/images/favicon-64.png">
    <link rel="apple-touch-icon" href="assets/images/apple-touch-icon.png">

    <!-- Apply saved/system theme before the stylesheet paints (prevents flash) -->
    <script src="js/theme-bootstrap.js"></script>

    <!-- Main stylesheet -->
    <link rel="stylesheet" href="__ASSET_CSS__">

    <noscript>
        <style>.reveal-section, .reveal-on-scroll { opacity: 1 !important; transform: none !important; }</style>
    </noscript>

    <!-- Structured Data -->
    <script type="application/ld+json">
${structuredDataFor(locale, canonical)}
    </script>
</head>

<body class="${escapeHtml(locale.bodyClass)}" data-contact-endpoint="${escapeHtml(siteConfig.contactEndpointDefault)}">
    <a href="#main-content" class="skip-link">${escapeHtml(locale.skipLink)}</a>
    <!-- Animated Background -->
    <div class="animated-bg"></div>

    <!-- Navigation${rtlComment} -->
    <nav class="navbar" id="navbar" aria-label="${escapeHtml(locale.aria.navPrimary)}">
        <div class="container nav-inner">
            <div class="nav-brand">
                <div class="logo-dropdown-container">
                    <a href="#home" class="logo" aria-label="${escapeHtml(locale.aria.goHome)}">
                        <span class="logo-text">${escapeHtml(locale.logoText)}</span>
                    </a>
                    <div class="logo-dropdown-menu">
                        <a href="/suraga-3d/" class="logo-dropdown-item">${locale.dir === "rtl" ? "الموقع ثلاثي الأبعاد" : "3D Website"}</a>
                    </div>
                </div>
                <div class="theme-toggle-wrap">
                    <button id="theme-toggle" class="theme-toggle" role="switch" aria-checked="false" aria-label="Switch to light mode">
                        <span class="stars">
                            <span class="star"></span>
                            <span class="star"></span>
                            <span class="star"></span>
                            <span class="star"></span>
                            <span class="star"></span>
                        </span>
                        <span class="moon"></span>
                        <span class="sun"></span>
                        <span class="clouds">
                            <span class="cloud cloud-1"></span>
                            <span class="cloud cloud-2"></span>
                        </span>
                        <span class="horizon"></span>
                        <span class="ground"></span>
                    </button>
                </div>
            </div>
            <ul class="nav-links${rtlNavClass}">
${navLinks(locale, "nav-link")}
            </ul>
            <div class="nav-actions">
                <div class="lang-switcher-wrap">
                    <a href="${escapeHtml(locale.langSwitchHref)}" id="lang-switch" class="lang-switch-btn">
                        <i class="fas fa-globe"></i>${escapeHtml(locale.langSwitchLabel)}
                    </a>
                </div>
                <button class="mobile-menu-toggle" id="mobile-menu-btn" aria-label="${escapeHtml(
                    locale.aria.openMenu
                )}" aria-controls="mobile-menu"
                    aria-expanded="false">
                    <i class="fas fa-bars"></i>
                </button>
            </div>
        </div>
    </nav>

    <!-- Mobile Menu -->
    <div id="mobile-menu" class="mobile-menu ${mobileMenuClosedClass}" role="dialog" aria-modal="true" aria-hidden="true">
        <button class="mobile-close-btn" id="close-mobile-menu" aria-label="${escapeHtml(locale.aria.closeMenu)}">
            <i class="fas fa-times"></i>
        </button>
        <div class="mobile-menu-inner">
${mobileNavLinks(locale)}
        </div>
    </div>

    <main id="main-content">
    <!-- Hero Section -->
    <section id="home" class="hero-section">
        <!-- Animated Background Elements -->
        <div class="hero-bg-shapes">
            <div class="floating-shape shape-1"></div>
            <div class="floating-shape shape-2"></div>
            <div class="floating-shape shape-3"></div>
        </div>

        <div class="container hero-grid">
            <div class="animate-fade-in-up">
                <p class="hero-kicker">${escapeHtml(locale.hero.kicker)}</p>
                <h1 class="hero-title">
                    ${escapeHtml(locale.hero.titlePrefix)} <span class="text-accent">
                        <span data-typing="${escapeHtml(locale.hero.titleAccent)}" data-typing-speed="60" data-typing-delay="800" data-typing-cursor="true">${escapeHtml(locale.hero.titleAccent)}</span>
                        <svg class="underline-svg" viewBox="0 0 200 12" preserveAspectRatio="none">
                            <path d="M0,8 Q50,0 100,8 T200,8" stroke="#0d9488" stroke-width="3" fill="none"
                                class="underline-path" />
                        </svg>
                    </span>${titleSuffix}
                </h1>
                <p class="hero-subtitle">
                    <i class="fas fa-map-marker-alt icon-accent"></i>${escapeHtml(locale.hero.subtitleLocation)}
                    <span class="mx-3">|</span>
                    <i class="fas fa-language icon-accent"></i>${escapeHtml(locale.hero.subtitleLanguages)}
                </p>
                <p class="hero-desc">${escapeHtml(locale.hero.description)}</p>
                <div class="hero-buttons">
                    <a href="#contact" class="btn-primary">
                        <i class="fas fa-briefcase"></i>${escapeHtml(locale.hero.ctaPrimary)}
                    </a>
                    <a href="#portfolio" class="btn-secondary">
                        <i class="fas fa-folder-open"></i>${escapeHtml(locale.hero.ctaSecondary)}
                    </a>
                </div>
                <div class="skill-badges">
${heroBadges(locale)}
                </div>
            </div>
            <div class="hero-image-wrap animate-fade-in${heroImageRtlClass}">
                <div class="hero-image-container">
                    <div class="hero-image-glow"></div>
                    <div class="god-eye" aria-hidden="true">
                        <span class="god-eye-ring god-eye-ring-outer"></span>
                        <span class="god-eye-ring god-eye-ring-mid"></span>
                        <span class="god-eye-ring god-eye-ring-inner"></span>
                        <span class="god-eye-pupil"></span>
                        <span class="god-eye-glint"></span>
                    </div>
                    <picture class="hero-image-picture">
                        <source type="image/avif" srcset="assets/images/suraga-headshot-480.avif 480w, assets/images/suraga-headshot-960.avif 960w, ${escapeHtml(headshotAvifPath)} 1440w" sizes="(max-width: 600px) 90vw, 480px">
                        <source type="image/webp" srcset="assets/images/suraga-headshot-480.webp 480w, assets/images/suraga-headshot-960.webp 960w, ${escapeHtml(headshotWebpPath)} 1440w" sizes="(max-width: 600px) 90vw, 480px">
                        <img src="${escapeHtml(siteConfig.headshotPath)}" alt="${escapeHtml(locale.meta.ogTitle)}"
                            class="hero-image" loading="eager" fetchpriority="high" decoding="async">
                    </picture>
                </div>
            </div>
        </div>

        <!-- Scroll Indicator -->
        <div class="scroll-indicator">
            <a href="#about" class="text-accent">
                <i class="fas fa-chevron-down"></i>
            </a>
        </div>
    </section>

    <!-- About Section -->
    <section id="about" class="section-white reveal-section">
        <div class="container">
            <h2 class="section-title">${escapeHtml(locale.about.title)}</h2>
            <div class="about-grid">
                <div class="about-content">
                    <h3 class="subsection-title">${escapeHtml(locale.about.subtitle)}</h3>
${aboutParagraphs(locale)}

                    <!-- Stats -->
                    <div class="stats-grid">
${statsCards(locale)}
                    </div>
                </div>
                <div>
                    <div class="quick-facts-card">
                        <h4 class="quick-facts-title">
                            <i class="fas fa-info-circle icon-accent"></i>${escapeHtml(locale.about.quickFactsTitle)}
                        </h4>
                        <ul class="quick-facts-list">
${quickFactItems(locale)}
                        </ul>
                    </div>
                </div>
            </div>
        </div>
    </section>${sectionDivider()}

    <!-- Services Section -->
    <section id="services" class="section-gradient reveal-section">
        <div class="container">
            <h2 class="section-title">${escapeHtml(locale.services.title)}</h2>
            <div class="bento-grid">
${services(locale)}
            </div>
        </div>
    </section>${sectionDivider()}

    <!-- Experience Section -->
    <section id="experience" class="section-white reveal-section">
        <div class="container">
            <h2 class="section-title">${escapeHtml(locale.experience.title)}</h2>
            <div class="timeline${timelineRtlClass}">
${experienceItems(locale)}
            </div>
        </div>
    </section>${sectionDivider()}

    <!-- Testimonials Section -->
    <section id="testimonials" class="section-gradient reveal-section">
        <div class="container">
            <h2 class="section-title">${escapeHtml(locale.testimonials.title)}</h2>
            <div class="testimonials-grid">
${testimonialCards(locale)}
            </div>
        </div>
    </section>${sectionDivider()}

    <!-- Portfolio Section -->
    <section id="portfolio" class="section-gradient reveal-section">
        <div class="container">
            <h2 class="section-title">${escapeHtml(locale.portfolio.title)}</h2>
            <div class="portfolio-grid">
${portfolioItems(locale)}
            </div>
        </div>
    </section>${sectionDivider()}

    <!-- Contact Section -->
    <section id="contact" class="section-white reveal-section">
        <div class="container">
            <h2 class="section-title">${escapeHtml(locale.contact.title)}</h2>
            <div class="contact-grid">
                <div>
                    <h3 class="subsection-title">${escapeHtml(locale.contact.subtitle)}</h3>
                    <p class="text-body contact-intro">${escapeHtml(locale.contact.description)}</p>
                    <div class="contact-list">
                        <a href="tel:${escapeHtml(siteConfig.phoneRaw)}" class="contact-item" data-clipboard="${escapeHtml(siteConfig.phoneRaw)}" data-clipboard-label="Phone number copied!">
                            <div class="contact-icon">
                                <i class="fas fa-phone"></i>
                            </div>
                            <span>${escapeHtml(siteConfig.phoneDisplay)}</span>
                        </a>
                        <a href="mailto:${escapeHtml(siteConfig.email)}" class="contact-item" data-clipboard="${escapeHtml(siteConfig.email)}" data-clipboard-label="Email copied!">
                            <div class="contact-icon">
                                <i class="fas fa-envelope"></i>
                            </div>
                            <span>${escapeHtml(siteConfig.email)}</span>
                        </a>
                        <div class="contact-item">
                            <div class="contact-icon">
                                <i class="fas fa-map-marker-alt"></i>
                            </div>
                            <span>${escapeHtml(locale.contact.location)}</span>
                        </div>
                        <a href="${escapeHtml(siteConfig.linkedinUrl)}" target="_blank" rel="noopener noreferrer" class="contact-item">
                            <div class="contact-icon linkedin">
                                <i class="fab fa-linkedin-in"></i>
                            </div>
                            <span>${escapeHtml(siteConfig.siteName)}</span>
                        </a>
                    </div>

                    <!-- WhatsApp Button -->
                    <a href="${escapeHtml(locale.contact.whatsappLink)}"
                        class="whatsapp-btn" target="_blank" rel="noopener noreferrer">
                        <i class="fab fa-whatsapp"></i>
                        ${escapeHtml(locale.contact.whatsappText)}
                    </a>
                </div>
                <div>
                    <form id="contact-form" class="contact-form">
                        <!-- Honeypot: visually hidden, real users never fill this. Bots do. -->
                        <div class="hp-field" aria-hidden="true">
                            <label for="website">Website (leave empty)</label>
                            <input type="text" id="website" name="website" tabindex="-1" autocomplete="off">
                        </div>
                        <div class="form-group">
                            <input type="text" id="name" name="name" autocomplete="name" aria-label="${escapeHtml(
                                nameAriaLabel
                            )}" placeholder="${escapeHtml(
                                locale.contact.form.namePlaceholder
                            )}" required>
                        </div>
                        <div class="form-group">
                            <input type="email" id="email" name="email" autocomplete="email" aria-label="${escapeHtml(
                                emailAriaLabel
                            )}" placeholder="${escapeHtml(
                                locale.contact.form.emailPlaceholder
                            )}" required>
                        </div>
                        <div class="form-group">
                            <select id="inquiry-type" name="inquiry-type" aria-label="${escapeHtml(
                                inquiryAriaLabel
                            )}">
${inquiryOptions(locale)}
                            </select>
                        </div>
                        <div class="form-group">
                            <textarea id="message" name="message" rows="4" aria-label="${escapeHtml(
                                messageAriaLabel
                            )}" placeholder="${escapeHtml(
                                locale.contact.form.messagePlaceholder
                            )}" required></textarea>
                        </div>
                        <button type="submit" class="btn-primary btn-full">
                            <i class="fas fa-paper-plane"></i>${escapeHtml(locale.contact.form.submitLabel)}
                        </button>
                        <p id="form-status" class="form-status hidden" aria-live="polite"></p>
                    </form>
                </div>
            </div>
        </div>
    </section>

    </main>
    <!-- Footer -->
    <footer class="footer">
        <div class="container">
            <div class="footer-grid">
                <div>
                    <h4 class="footer-logo">${escapeHtml(locale.logoText)}</h4>
                    <p class="footer-desc">${escapeHtml(locale.footer.description)}</p>
                </div>
                <div>
                    <h5 class="footer-heading">${escapeHtml(locale.footer.quickLinks)}</h5>
                    <ul class="footer-links">
${footerLinks(locale)}
                    </ul>
                </div>
                <div>
                    <h5 class="footer-heading">${escapeHtml(locale.footer.connect)}</h5>
                    <div class="social-links">
                        <a href="${escapeHtml(siteConfig.linkedinUrl)}" target="_blank" rel="noopener noreferrer" class="social-link">
                            <i class="fab fa-linkedin-in"></i>
                        </a>
                        <a href="mailto:${escapeHtml(siteConfig.email)}" class="social-link">
                            <i class="fas fa-envelope"></i>
                        </a>
                        <a href="https://wa.me/971557177083" target="_blank" rel="noopener noreferrer" class="social-link">
                            <i class="fab fa-whatsapp"></i>
                        </a>
                    </div>
                </div>
            </div>
            <div class="footer-bottom">
                <p class="footer-copyright">&copy; <span id="current-year">2026</span> ${escapeHtml(
                    siteConfig.siteName
                )}. ${escapeHtml(locale.footer.rights)}
                </p>
                <p class="footer-tagline">${escapeHtml(locale.footer.tagline)}</p>
            </div>
        </div>
    </footer>

    <!-- PDF Viewer Modal -->
    <div id="pdf-modal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="pdf-title"
        aria-hidden="true">
        <div class="modal-backdrop"></div>
        <div class="modal-content">
            <div class="modal-header">
                <h3 id="pdf-title" class="modal-title"></h3>
                <div class="modal-header-actions">
                    <a id="pdf-download" class="modal-open-btn" href="#" download aria-label="${escapeHtml(
                        locale.aria.downloadDocument || "Download PDF"
                    )}">
                        <i class="fas fa-download"></i>
                        <span>${escapeHtml(locale.portfolio.downloadText || "Download")}</span>
                    </a>
                    <a id="pdf-open-external" class="modal-open-btn" href="#" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(
                        locale.aria.openInNewTab || "Open in new tab"
                    )}">
                        <i class="fas fa-external-link-alt"></i>
                        <span>${escapeHtml(locale.portfolio.openText || "Open")}</span>
                    </a>
                    <button id="close-modal" class="modal-close" aria-label="${escapeHtml(
                        locale.aria.closeDocument
                    )}">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
            </div>
            <iframe id="pdf-viewer" class="modal-body" frameborder="0" title="${escapeHtml(
                locale.aria.documentViewer || "Document viewer"
            )}"></iframe>
        </div>
    </div>

    <link rel="modulepreload" href="__ASSET_JS__">
    <script type="module" src="__ASSET_JS__"></script>
</body>

</html>
`;
};

const renderRobots = () => `User-agent: *
Allow: /

# Sitemap
Sitemap: ${siteConfig.baseUrl}/sitemap.xml

# Allow all assets
Allow: /assets/
Allow: /css/
Allow: /js/
Allow: /ar.html
`;

const renderSitemap = () => {
    const now = new Date().toISOString().slice(0, 10);
    const en = `${siteConfig.baseUrl}/`;
    const ar = `${siteConfig.baseUrl}/ar.html`;
    const extraUrls = (siteConfig.extraSitemapPaths || [])
        .map((extraPath) => {
            const pathWithSlash = extraPath.startsWith("/") ? extraPath : `/${extraPath}`;
            return `    <url>
        <loc>${siteConfig.baseUrl}${pathWithSlash}</loc>
        <lastmod>${now}</lastmod>
        <changefreq>monthly</changefreq>
        <priority>0.8</priority>
    </url>`;
        })
        .join("\n");

    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
    <url>
        <loc>${en}</loc>
        <lastmod>${now}</lastmod>
        <changefreq>monthly</changefreq>
        <priority>1.0</priority>
        <xhtml:link rel="alternate" hreflang="en" href="${en}"/>
        <xhtml:link rel="alternate" hreflang="ar" href="${ar}"/>
    </url>
    <url>
        <loc>${ar}</loc>
        <lastmod>${now}</lastmod>
        <changefreq>monthly</changefreq>
        <priority>1.0</priority>
        <xhtml:link rel="alternate" hreflang="en" href="${en}"/>
        <xhtml:link rel="alternate" hreflang="ar" href="${ar}"/>
    </url>
${extraUrls ? `${extraUrls}\n` : ""}</urlset>
`;
};

const renderRuntimeConfig = () =>
    `${JSON.stringify(
        {
            contactEndpoint: siteConfig.contactEndpointDefault
        },
        null,
        4
    )}\n`;

const buildDocCatalog = () => {
    const catalog = {};
    for (const item of localeMap.en.portfolio.items) {
        catalog[item.doc] = { en: item.title, ar: item.title };
    }
    for (const item of localeMap.ar.portfolio.items) {
        catalog[item.doc] = { ...(catalog[item.doc] || { en: item.title }), ar: item.title };
    }
    return catalog;
};

const renderDocViewerPage = () => {
    const catalogJson = JSON.stringify(buildDocCatalog()).replaceAll("<", "\\u003c");
    return `<!DOCTYPE html>
<html lang="en" dir="ltr">

<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
    <meta name="robots" content="noindex, nofollow">
    <meta name="theme-color" content="#1e2126">
    <title>Document Viewer — ${escapeHtml(siteConfig.brandName)}</title>
    <link rel="icon" type="image/png" href="assets/images/favicon-32.png" sizes="32x32">
    <link rel="stylesheet" href="__ASSET_VIEWER_CSS__">
</head>

<body data-worker="__PDF_WORKER_JS__">
    <header class="viewer-toolbar" role="toolbar" aria-label="PDF viewer controls">
        <div class="toolbar-group toolbar-left">
            <button id="back-btn" class="tool-btn" type="button" aria-label="Back">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M19 12H5"></path>
                    <path d="M12 19l-7-7 7-7"></path>
                </svg>
            </button>
            <h1 id="doc-title" class="doc-title">Document Viewer</h1>
        </div>

        <div class="toolbar-group toolbar-center">
            <div class="page-pill">
                <button id="prev-page" class="tool-btn" type="button" aria-label="Previous page" disabled>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M15 18l-6-6 6-6"></path>
                    </svg>
                </button>
                <span class="page-counter" aria-live="polite"><span id="page-num">1</span> / <span id="page-count">—</span></span>
                <button id="next-page" class="tool-btn" type="button" aria-label="Next page" disabled>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M9 18l6-6-6-6"></path>
                    </svg>
                </button>
            </div>

            <div class="toolbar-divider" aria-hidden="true"></div>

            <div class="zoom-pill">
                <button id="zoom-out" class="tool-btn" type="button" aria-label="Zoom out" disabled>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <line x1="5" y1="12" x2="19" y2="12"></line>
                    </svg>
                </button>
                <button id="zoom-reset" class="tool-btn zoom-label" type="button" aria-label="Fit to width">Fit</button>
                <button id="zoom-in" class="tool-btn" type="button" aria-label="Zoom in" disabled>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <line x1="12" y1="5" x2="12" y2="19"></line>
                        <line x1="5" y1="12" x2="19" y2="12"></line>
                    </svg>
                </button>
            </div>
        </div>

        <div class="toolbar-group toolbar-right">
            <button id="print-btn" class="tool-btn" type="button" aria-label="Print">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <polyline points="6 9 6 2 18 2 18 9"></polyline>
                    <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
                    <rect x="6" y="14" width="12" height="8"></rect>
                </svg>
            </button>
            <a id="download-btn" class="tool-btn tool-btn-primary" href="#" download aria-label="Download">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                    <polyline points="7 10 12 15 17 10"></polyline>
                    <line x1="12" y1="15" x2="12" y2="3"></line>
                </svg>
                <span id="download-label" class="btn-label-desktop">Download</span>
            </a>
        </div>
    </header>

    <div id="progress-track" class="progress-track" aria-hidden="true">
        <div id="progress-bar" class="progress-bar"></div>
    </div>

    <main id="viewer-stage" class="viewer-stage">
        <div id="loading-box" class="viewer-status" role="status" aria-live="polite">
            <div class="spinner" aria-hidden="true"></div>
            <p id="loading-text">Loading document...</p>
        </div>

        <div id="error-box" class="viewer-status" role="alert" hidden>
            <p id="error-text">Could not render this document in the viewer.</p>
            <div class="error-actions">
                <button id="retry-btn" class="tool-btn error-btn" type="button">Retry</button>
                <a id="error-download-btn" class="tool-btn tool-btn-primary" href="#" download>Download PDF</a>
            </div>
        </div>

        <div id="pages-container" class="pages-container"></div>
    </main>

    <script type="application/json" id="doc-catalog">${catalogJson}</script>
    <link rel="modulepreload" href="__ASSET_VIEWER_JS__">
    <script type="module" src="__ASSET_VIEWER_JS__"></script>
</body>

</html>
`;
};

const writeGeneratedFiles = async () => {
    const enPage = renderPage("en", localeMap.en);
    const arPage = renderPage("ar", localeMap.ar);

    await fs.writeFile(path.join(publicDir, "index.html"), enPage, "utf8");
    await fs.writeFile(path.join(publicDir, "ar.html"), arPage, "utf8");
    await fs.writeFile(path.join(publicDir, "doc-viewer.html"), renderDocViewerPage(), "utf8");
    await fs.writeFile(path.join(publicDir, "robots.txt"), renderRobots(), "utf8");
    await fs.writeFile(path.join(publicDir, "sitemap.xml"), renderSitemap(), "utf8");
    await fs.writeFile(path.join(publicDir, "config.json"), renderRuntimeConfig(), "utf8");
};

writeGeneratedFiles()
    .then(() => {
        console.log("Generated pages and SEO files in /public");
    })
    .catch((error) => {
        console.error("Failed to generate pages:", error);
        process.exitCode = 1;
    });
