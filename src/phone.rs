//! Phone number verification using the `phonenumber` crate — an MIT/Apache-2.0,
//! open-source Rust port of Google's libphonenumber. Runs offline: no API key,
//! no signup, no per-request cost.

use phonenumber::{country, Mode};
use serde::Serialize;

const MAX_INPUT_LENGTH: usize = 32;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PhoneCheck {
    pub valid: bool,
    pub e164: Option<String>,
    pub international: Option<String>,
    pub national: Option<String>,
    pub country: Option<String>,
    pub calling_code: Option<String>,
    #[serde(rename = "type")]
    pub number_type: Option<phonenumber::Type>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

impl PhoneCheck {
    fn invalid(reason: &str) -> Self {
        Self {
            valid: false,
            e164: None,
            international: None,
            national: None,
            country: None,
            calling_code: None,
            number_type: None,
            reason: Some(reason.to_string()),
        }
    }
}

/// Normalise an optional ISO 3166-1 alpha-2 country hint.
/// `Ok(None)` = not provided, `Err` = provided but malformed/unknown.
pub fn parse_country(value: Option<&str>) -> Result<Option<country::Id>, String> {
    match value.map(str::trim).filter(|v| !v.is_empty()) {
        None => Ok(None),
        Some(v) => v
            .to_ascii_uppercase()
            .parse::<country::Id>()
            .map(Some)
            .map_err(|_| "Country must be a 2-letter ISO code (e.g. US, SD)".to_string()),
    }
}

pub fn verify(phone: &str, country_hint: Option<&str>) -> PhoneCheck {
    let raw = phone.trim();
    if raw.is_empty() {
        return PhoneCheck::invalid("Phone number is required");
    }
    if raw.len() > MAX_INPUT_LENGTH {
        return PhoneCheck::invalid("Phone number is too long");
    }

    let country = match parse_country(country_hint) {
        Ok(c) => c,
        Err(msg) => return PhoneCheck::invalid(&msg),
    };
    if !raw.starts_with('+') && country.is_none() {
        return PhoneCheck::invalid(
            "Use international format (+<country code>…) or provide a country",
        );
    }

    let number = match phonenumber::parse(country, raw) {
        Ok(n) => n,
        Err(_) => return PhoneCheck::invalid("Not a phone number"),
    };

    let valid = phonenumber::is_valid(&number);
    PhoneCheck {
        valid,
        e164: Some(number.format().mode(Mode::E164).to_string()),
        international: Some(number.format().mode(Mode::International).to_string()),
        national: Some(number.format().mode(Mode::National).to_string()),
        country: number.country().id().map(|id| id.as_ref().to_string()),
        calling_code: Some(number.code().value().to_string()),
        number_type: Some(number.number_type(&phonenumber::metadata::DATABASE)),
        reason: (!valid)
            .then(|| "Number is not valid for its country's numbering plan".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valid_international_number_is_normalised() {
        let r = verify("+1 (212) 555-0123", None);
        assert!(r.valid);
        assert_eq!(r.e164.as_deref(), Some("+12125550123"));
        assert_eq!(r.country.as_deref(), Some("US"));
    }

    #[test]
    fn national_number_uses_country_hint() {
        let r = verify("091 234 5678", Some("sd"));
        assert!(r.valid);
        assert_eq!(r.e164.as_deref(), Some("+249912345678"));
        assert_eq!(r.number_type, Some(phonenumber::Type::Mobile));
    }

    #[test]
    fn invalid_inputs_are_rejected() {
        assert!(!verify("12345", None).valid);
        assert!(!verify("+1 000 000 0000", None).valid);
        assert!(!verify("0912345678", Some("Sudan")).valid);
        assert!(!verify("", None).valid);
    }
}
