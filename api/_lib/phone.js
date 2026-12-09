// Phone number verification using libphonenumber-js — an MIT-licensed, open-source
// port of Google's libphonenumber. Runs fully offline inside the function:
// no API key, no signup, no per-request cost, and no phone number leaves the server.
import { parsePhoneNumberFromString } from "libphonenumber-js/max";

const COUNTRY_RE = /^[A-Z]{2}$/;
const MAX_INPUT_LENGTH = 32;

export function normalizeCountry(value) {
    if (typeof value !== "string" || !value.trim()) return undefined;
    const country = value.trim().toUpperCase();
    return COUNTRY_RE.test(country) ? country : null;
}

/**
 * Verify a phone number's format, length and numbering-plan validity.
 * @param {unknown} phone e.g. "+1 212 555 0123" or "0912345678"
 * @param {unknown} [country] ISO 3166-1 alpha-2 hint for national-format input
 * @returns {{ valid: boolean, possible: boolean, e164: string|null, international: string|null,
 *   national: string|null, country: string|null, callingCode: string|null, type: string|null,
 *   reason?: string }}
 */
export function verifyPhoneNumber(phone, country) {
    const invalid = (reason) => ({
        valid: false,
        possible: false,
        e164: null,
        international: null,
        national: null,
        country: null,
        callingCode: null,
        type: null,
        reason
    });

    const raw = typeof phone === "string" ? phone.trim() : "";
    if (!raw) return invalid("Phone number is required");
    if (raw.length > MAX_INPUT_LENGTH) return invalid("Phone number is too long");

    const defaultCountry = normalizeCountry(country);
    if (defaultCountry === null) return invalid("Country must be a 2-letter ISO code (e.g. US, SD)");
    if (!raw.startsWith("+") && !defaultCountry) {
        return invalid("Use international format (+<country code>…) or provide a country");
    }

    const parsed = parsePhoneNumberFromString(raw, defaultCountry);
    if (!parsed) return invalid("Not a phone number");

    const valid = parsed.isValid();
    const type = parsed.getType();

    return {
        valid,
        possible: parsed.isPossible(),
        e164: parsed.number,
        international: parsed.formatInternational(),
        national: parsed.formatNational(),
        country: parsed.country ?? null,
        callingCode: parsed.countryCallingCode,
        type: type ? type.toLowerCase() : null,
        ...(valid ? {} : { reason: "Number is not valid for its country's numbering plan" })
    };
}
