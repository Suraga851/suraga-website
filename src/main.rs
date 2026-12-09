mod db;
mod error;
mod handlers;
mod models;
mod phone;

use axum::{
    extract::{ConnectInfo, DefaultBodyLimit, State},
    http::{header, HeaderName, HeaderValue, Method, Request, StatusCode},
    middleware,
    response::{IntoResponse, Response},
    routing::{get, post},
    Router,
};
use dashmap::DashMap;
use handlers::AppState;
use sha2::{Digest, Sha256};
use std::{
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    sync::Arc,
    time::{Duration, Instant},
};
use subtle::ConstantTimeEq;
use tower_http::{
    compression::CompressionLayer, cors::CorsLayer, timeout::TimeoutLayer, trace::TraceLayer,
};

const MAX_BODY_BYTES: usize = 64 * 1024;
const MAX_RATE_LIMIT_KEYS: usize = 10_000;

/// Bounded in-memory sliding-window rate limiter keyed by parsed client IP.
#[derive(Clone)]
pub struct RateLimiter {
    requests: Arc<DashMap<IpAddr, Vec<Instant>>>,
    max_requests: usize,
    window: Duration,
    max_keys: usize,
}

impl RateLimiter {
    fn new(max_requests: usize, window: Duration) -> Self {
        Self::with_capacity(max_requests, window, MAX_RATE_LIMIT_KEYS)
    }

    fn with_capacity(max_requests: usize, window: Duration, max_keys: usize) -> Self {
        Self {
            requests: Arc::new(DashMap::new()),
            max_requests,
            window,
            max_keys,
        }
    }

    fn check(&self, key: IpAddr) -> bool {
        let now = Instant::now();
        let cutoff = now - self.window;

        if self.requests.len() >= self.max_keys && !self.requests.contains_key(&key) {
            self.prune();
            if self.requests.len() >= self.max_keys {
                self.requests.clear();
            }
        }

        let mut times = self.requests.entry(key).or_default();
        times.retain(|&t| t > cutoff);
        if times.len() >= self.max_requests {
            return false;
        }
        times.push(now);
        true
    }

    /// Drop keys with no requests inside the window so the map can't grow forever.
    fn prune(&self) {
        let cutoff = Instant::now() - self.window;
        self.requests.retain(|_, times| {
            times.retain(|&t| t > cutoff);
            !times.is_empty()
        });
    }
}

fn build_app(state: AppState) -> Router {
    // ── CORS ──
    let cors = CorsLayer::new()
        .allow_origin(
            state
                .frontend_origin
                .parse::<HeaderValue>()
                .expect("FRONTEND_ORIGIN must be a valid header value"),
        )
        .allow_methods([Method::GET, Method::POST, Method::DELETE, Method::OPTIONS])
        .allow_headers([
            header::CONTENT_TYPE,
            header::AUTHORIZATION,
            HeaderName::from_static("x-api-key"),
        ])
        .max_age(Duration::from_secs(3600));

    // axum 0.7 path params use `:id` (the `{id}` syntax is axum 0.8+).
    let public_api = Router::new()
        .route("/", get(handlers::api_index))
        .route("/textnow-guide", get(handlers::get_textnow_guide));

    // Offline phone verification: public (GET + POST), rate limited (60/min).
    let validate_api = Router::new()
        .route(
            "/validate",
            get(handlers::validate_number).post(handlers::validate_number_post),
        )
        .layer(middleware::from_fn_with_state(
            state.clone(),
            enforce_allowed_origin,
        ))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            rate_limit_validate,
        ));

    // Phone numbers are personal data, so reads need the API key too.
    // Layers run bottom-up: origin check & rate limit (30/min) run before key verification.
    let protected_api = Router::new()
        .route(
            "/numbers",
            get(handlers::list_numbers).post(handlers::register_number),
        )
        .route(
            "/numbers/:id",
            get(handlers::get_number).delete(handlers::delete_number),
        )
        .route("/numbers/:id/verify", post(handlers::mark_verified))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            require_api_key,
        ))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            enforce_allowed_origin,
        ))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            rate_limit_protected,
        ));

    // Dedicated JSON 404 fallback so unknown /api/verification/* paths don't
    // fall through to `redirect_to_frontend` (308).
    let api = public_api
        .merge(validate_api)
        .merge(protected_api)
        .fallback(handlers::api_not_found);

    // Log method + path only — omit query strings so phone numbers in
    // `GET /validate?phone=...` are never written to logs.
    let trace = TraceLayer::new_for_http().make_span_with(|req: &Request<_>| {
        tracing::info_span!(
            "http_request",
            method = %req.method(),
            path = %req.uri().path()
        )
    });

    Router::new()
        .route("/health", get(handlers::health))
        .nest("/api/verification", api)
        .fallback(handlers::redirect_to_frontend)
        .with_state(state)
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .layer(TimeoutLayer::with_status_code(
            StatusCode::REQUEST_TIMEOUT,
            Duration::from_secs(15),
        ))
        .layer(CompressionLayer::new())
        .layer(trace)
        .layer(cors)
        .layer(middleware::from_fn(security_headers))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // ── Logging (info by default so query parameters aren't debug-dumped) ──
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "suraga_website=info,tower_http=info".into()),
        )
        .init();

    // ── Config ──
    let frontend_origin = std::env::var("FRONTEND_ORIGIN")
        .unwrap_or_else(|_| "https://suraga-website.vercel.app".into());

    let database_url =
        std::env::var("DATABASE_URL").expect("DATABASE_URL environment variable must be set");

    let api_key = std::env::var("API_KEY")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .expect("API_KEY environment variable must be set and non-empty");

    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(8080);

    // ── Database ──
    let db = db::Database::new(&database_url).await?;

    // ── Rate Limiters (separate scopes matching Node: 60/min validate, 30/min numbers) ──
    let validate_limiter = RateLimiter::new(60, Duration::from_secs(60));
    let protected_limiter = RateLimiter::new(30, Duration::from_secs(60));
    {
        let v = validate_limiter.clone();
        let p = protected_limiter.clone();
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(60));
            loop {
                tick.tick().await;
                v.prune();
                p.prune();
            }
        });
    }

    // ── Router ──
    let state = AppState {
        db,
        frontend_origin: frontend_origin.clone(),
        api_key,
        validate_limiter,
        protected_limiter,
    };
    let app = build_app(state);

    tracing::info!("Listening on 0.0.0.0:{port}");
    tracing::info!("Frontend: {frontend_origin}");

    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{port}")).await?;
    // ConnectInfo is required by the rate limiter's `ConnectInfo<SocketAddr>` extractor.
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;

    Ok(())
}

/// Constant-time API key comparison using SHA-256 digests + `subtle::ConstantTimeEq`.
/// Hashing hides length differences and `subtle` prevents compiler short-circuiting.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    let ha = Sha256::digest(a);
    let hb = Sha256::digest(b);
    bool::from(ha.ct_eq(&hb))
}

/// Require a valid API key in the x-api-key header.
async fn require_api_key(
    State(state): State<AppState>,
    req: Request<axum::body::Body>,
    next: middleware::Next,
) -> Response {
    let provided = req
        .headers()
        .get("x-api-key")
        .map(|v| v.as_bytes())
        .unwrap_or_default();

    let ok = constant_time_eq(provided, state.api_key.as_bytes());
    if ok && !provided.is_empty() {
        return next.run(req).await;
    }

    (
        StatusCode::UNAUTHORIZED,
        axum::Json(serde_json::json!({
            "error": "Invalid or missing API key"
        })),
    )
        .into_response()
}

/// Defense-in-depth CSRF check on state-changing requests (`POST`, `DELETE`):
/// if a browser sent `Origin`, require it to match `FRONTEND_ORIGIN` or the request `Host`.
async fn enforce_allowed_origin(
    State(state): State<AppState>,
    req: Request<axum::body::Body>,
    next: middleware::Next,
) -> Response {
    if matches!(*req.method(), Method::POST | Method::DELETE) {
        if let Some(origin) = req
            .headers()
            .get(header::ORIGIN)
            .and_then(|v| v.to_str().ok())
        {
            let allowed = origin == state.frontend_origin || is_same_origin(origin, &req);
            if !allowed {
                return (
                    StatusCode::FORBIDDEN,
                    axum::Json(serde_json::json!({ "error": "Origin not allowed" })),
                )
                    .into_response();
            }
        }
    }
    next.run(req).await
}

fn is_same_origin(origin: &str, req: &Request<axum::body::Body>) -> bool {
    let req_host = req
        .headers()
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .map(|h| h.trim().to_ascii_lowercase())
        .unwrap_or_default();
    if req_host.is_empty() {
        return false;
    }
    origin
        .parse::<axum::http::Uri>()
        .ok()
        .and_then(|u| u.authority().map(|a| a.as_str().to_ascii_lowercase()))
        .map(|origin_host| origin_host == req_host)
        .unwrap_or(false)
}

fn is_private_or_loopback(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_private_v4(v4),
        IpAddr::V6(v6) => is_private_v6(v6),
    }
}

fn is_private_v4(v4: Ipv4Addr) -> bool {
    let [a, b, _, _] = v4.octets();
    v4.is_loopback()
        || v4.is_private()
        || v4.is_link_local()
        || v4.is_unspecified()
        || (a == 100 && (64..=127).contains(&b)) // RFC 6598 CGNAT (used by internal proxies)
}

fn is_private_v6(v6: Ipv6Addr) -> bool {
    if let Some(mapped) = v6.to_ipv4_mapped() {
        return is_private_v4(mapped);
    }
    let seg0 = v6.segments()[0];
    v6.is_loopback()
        || v6.is_unspecified()
        || (seg0 & 0xfe00) == 0xfc00 // ULA fc00::/7
        || (seg0 & 0xffc0) == 0xfe80 // link-local fe80::/10
}

fn parse_ip_header(req: &Request<axum::body::Body>, name: &str) -> Option<IpAddr> {
    req.headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .and_then(|s| s.parse::<IpAddr>().ok())
}

/// Extract client IP safely:
/// - Only trust proxy headers when the direct TCP peer is a private/loopback proxy
///   (e.g. Render's ingress). Direct public peers use `peer.ip()`.
/// - Prefer Render/Cloudflare's `True-Client-IP` / `CF-Connecting-IP`; otherwise
///   pick the right-most public `IpAddr` in `X-Forwarded-For` so internal hops
///   don't collapse every user into one bucket.
fn client_ip(req: &Request<axum::body::Body>, peer: SocketAddr) -> IpAddr {
    let peer_ip = peer.ip();
    if !is_private_or_loopback(peer_ip) {
        return peer_ip;
    }

    if let Some(ip) =
        parse_ip_header(req, "true-client-ip").or_else(|| parse_ip_header(req, "cf-connecting-ip"))
    {
        return ip;
    }

    if let Some(xff) = req
        .headers()
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
    {
        let parsed: Vec<IpAddr> = xff
            .split(',')
            .filter_map(|s| s.trim().parse::<IpAddr>().ok())
            .collect();
        if let Some(&public_ip) = parsed.iter().rev().find(|&&ip| !is_private_or_loopback(ip)) {
            return public_ip;
        }
        if let Some(&last_ip) = parsed.last() {
            return last_ip;
        }
    }

    peer_ip
}

async fn apply_rate_limit(
    limiter: &RateLimiter,
    addr: SocketAddr,
    req: Request<axum::body::Body>,
    next: middleware::Next,
) -> Response {
    let key = client_ip(&req, addr);
    if !limiter.check(key) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            axum::Json(serde_json::json!({
                "error": "Rate limit exceeded. Try again later."
            })),
        )
            .into_response();
    }
    next.run(req).await
}

async fn rate_limit_validate(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request<axum::body::Body>,
    next: middleware::Next,
) -> Response {
    apply_rate_limit(&state.validate_limiter, addr, req, next).await
}

async fn rate_limit_protected(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request<axum::body::Body>,
    next: middleware::Next,
) -> Response {
    apply_rate_limit(&state.protected_limiter, addr, req, next).await
}

/// Add security headers to every response.
async fn security_headers(req: Request<axum::body::Body>, next: middleware::Next) -> Response {
    let mut response = next.run(req).await;

    let headers = response.headers_mut();
    headers.insert("x-content-type-options", "nosniff".parse().unwrap());
    headers.insert(
        "referrer-policy",
        "strict-origin-when-cross-origin".parse().unwrap(),
    );
    headers.insert(
        "strict-transport-security",
        "max-age=31536000; includeSubDomains; preload"
            .parse()
            .unwrap(),
    );
    headers.insert(
        "permissions-policy",
        "camera=(), microphone=(), geolocation=()".parse().unwrap(),
    );
    headers.insert("x-frame-options", "DENY".parse().unwrap());

    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn constant_time_eq_matches_only_identical_input() {
        assert!(constant_time_eq(b"secret", b"secret"));
        assert!(!constant_time_eq(b"secret", b"secreT"));
        assert!(!constant_time_eq(b"secret", b"secret2"));
        assert!(!constant_time_eq(b"", b"secret"));
    }

    #[test]
    fn rate_limiter_blocks_prunes_and_enforces_max_keys() {
        let rl = RateLimiter::with_capacity(2, Duration::from_millis(50), 2);
        let a: IpAddr = "198.51.100.1".parse().unwrap();
        let b: IpAddr = "198.51.100.2".parse().unwrap();
        let c: IpAddr = "198.51.100.3".parse().unwrap();

        assert!(rl.check(a));
        assert!(rl.check(a));
        assert!(!rl.check(a));
        assert!(rl.check(b));
        // Inserting a 3rd key triggers eviction so map never exceeds max_keys
        assert!(rl.check(c));
        assert!(rl.requests.len() <= 2);

        std::thread::sleep(Duration::from_millis(60));
        rl.prune();
        assert!(rl.requests.is_empty());
    }

    #[test]
    fn client_ip_respects_trusted_proxy_and_ignores_spoofed_headers_from_public_peer() {
        let proxy_peer: SocketAddr = "10.0.0.5:4321".parse().unwrap();
        let public_peer: SocketAddr = "198.51.100.99:4321".parse().unwrap();

        // Behind Render proxy: True-Client-IP wins
        let req = Request::builder()
            .header("true-client-ip", "203.0.113.7")
            .header("x-forwarded-for", "1.1.1.1, 10.0.0.2")
            .body(axum::body::Body::empty())
            .unwrap();
        assert_eq!(
            client_ip(&req, proxy_peer),
            "203.0.113.7".parse::<IpAddr>().unwrap()
        );

        // Behind multi-hop proxy with internal right-most IP in XFF: picks right-most public IP
        let req = Request::builder()
            .header("x-forwarded-for", "192.0.2.1, 203.0.113.8, 10.20.0.4")
            .body(axum::body::Body::empty())
            .unwrap();
        assert_eq!(
            client_ip(&req, proxy_peer),
            "203.0.113.8".parse::<IpAddr>().unwrap()
        );

        // Direct public peer cannot spoof X-Forwarded-For or True-Client-IP
        let req = Request::builder()
            .header("true-client-ip", "203.0.113.7")
            .header("x-forwarded-for", "203.0.113.8")
            .body(axum::body::Body::empty())
            .unwrap();
        assert_eq!(
            client_ip(&req, public_peer),
            "198.51.100.99".parse::<IpAddr>().unwrap()
        );

        // Garbage header falls back cleanly to peer IP
        let req = Request::builder()
            .header("x-forwarded-for", "not-an-ip-at-all")
            .body(axum::body::Body::empty())
            .unwrap();
        assert_eq!(
            client_ip(&req, proxy_peer),
            "10.0.0.5".parse::<IpAddr>().unwrap()
        );
    }

    async fn raw_http(addr: SocketAddr, request: &str) -> String {
        let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut buf = Vec::new();
        stream.read_to_end(&mut buf).await.unwrap();
        String::from_utf8_lossy(&buf).into_owned()
    }

    #[tokio::test]
    async fn router_serves_index_404_validate_enforces_auth_origin_id_and_body_cap() {
        let state = AppState {
            db: db::Database::connect_lazy_for_test(),
            frontend_origin: "https://suraga-website.vercel.app".into(),
            api_key: "secret-test-key".into(),
            validate_limiter: RateLimiter::new(100, Duration::from_secs(60)),
            protected_limiter: RateLimiter::new(100, Duration::from_secs(60)),
        };

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let app = build_app(state);

        let server = tokio::spawn(async move {
            axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
            .unwrap();
        });

        // Health returns 503 when DB is unreachable (live ping)
        let res = raw_http(
            addr,
            "GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
        )
        .await;
        assert!(res.starts_with("HTTP/1.1 503"), "{res}");

        // Index route works (does not redirect)
        let res = raw_http(
            addr,
            "GET /api/verification HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
        )
        .await;
        assert!(res.starts_with("HTTP/1.1 200 OK"), "{res}");
        assert!(res.contains("suraga-verification-api"), "{res}");

        // Unknown /api/verification/* returns 404 JSON (NOT 308 redirect)
        let res = raw_http(
            addr,
            "GET /api/verification/does-not-exist HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
        )
        .await;
        assert!(res.starts_with("HTTP/1.1 404"), "{res}");
        assert!(res.contains("Endpoint not found"), "{res}");

        // GET /validate
        let res = raw_http(
            addr,
            "GET /api/verification/validate?phone=%2B12125550123 HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
        )
        .await;
        assert!(res.starts_with("HTTP/1.1 200 OK"), "{res}");
        assert!(
            res.contains("\"valid\":true") && res.contains("+12125550123"),
            "{res}"
        );

        // POST /validate
        let body = r#"{"phone":"+249 91 234 5678"}"#;
        let req = format!(
            "POST /api/verification/validate HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        let res = raw_http(addr, &req).await;
        assert!(res.starts_with("HTTP/1.1 200 OK"), "{res}");
        assert!(
            res.contains("\"valid\":true") && res.contains("+249912345678"),
            "{res}"
        );

        // Cross-site Origin on POST is rejected with 403
        let req = format!(
            "POST /api/verification/validate HTTP/1.1\r\nHost: localhost\r\nOrigin: https://evil.example\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        let res = raw_http(addr, &req).await;
        assert!(res.starts_with("HTTP/1.1 403"), "{res}");

        // Oversized body (> 64 KB) is rejected with 413
        let big = "a".repeat(70_000);
        let req = format!(
            "POST /api/verification/validate HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            big.len(),
            big
        );
        let res = raw_http(addr, &req).await;
        assert!(res.starts_with("HTTP/1.1 413"), "{res}");

        // Protected routes return 401 without x-api-key
        for (method, path) in [
            ("GET", "/api/verification/numbers"),
            ("GET", "/api/verification/numbers/42"),
            ("DELETE", "/api/verification/numbers/42"),
            ("POST", "/api/verification/numbers/42/verify"),
        ] {
            let req =
                format!("{method} {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
            let res = raw_http(addr, &req).await;
            assert!(res.starts_with("HTTP/1.1 401"), "{method} {path} -> {res}");
        }

        // Non-positive ID with valid API key returns 400 before touching Postgres
        let req = "GET /api/verification/numbers/0 HTTP/1.1\r\nHost: localhost\r\nx-api-key: secret-test-key\r\nConnection: close\r\n\r\n";
        let res = raw_http(addr, req).await;
        assert!(res.starts_with("HTTP/1.1 400"), "{res}");

        // CORS preflight allows x-api-key
        let preflight = concat!(
            "OPTIONS /api/verification/numbers HTTP/1.1\r\n",
            "Host: localhost\r\n",
            "Origin: https://suraga-website.vercel.app\r\n",
            "Access-Control-Request-Method: GET\r\n",
            "Access-Control-Request-Headers: x-api-key\r\n",
            "Connection: close\r\n\r\n"
        );
        let res = raw_http(addr, preflight).await;
        assert!(res.starts_with("HTTP/1.1 200 OK"), "{res}");
        assert!(res.to_ascii_lowercase().contains("x-api-key"), "{res}");

        server.abort();
    }
}
