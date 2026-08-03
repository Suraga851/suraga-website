export const resolveContactEndpoint = async () =>
    document.body?.getAttribute("data-contact-endpoint") || "/api/contact";