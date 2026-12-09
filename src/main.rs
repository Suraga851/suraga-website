mod db;
mod error;
mod handlers;
mod models;
mod phone;

use axum::{
    extract::{ConnectInfo, State},
    http::{HeaderName, HeaderValue, Method, Request, StatusCode},
    middleware,
    response::{IntoResponse, Response},
    routing::{get, post},
    Router,
};
use dashmap::DashMap;
use handlers::AppState;
use std::{
    net::SocketAddr,
    sync::Arc,
    time::{Duration, Instant},
};
use tower_http::{
    compression::CompressionLayer,
    cors::CorsLayer,
    trace::TraceLayer,
};

/// Simple in-memory sliding-window rate limiter keyed by client IP.
#[derive(Clone)]
pub struct RateLimiter {
    requests: Arc<DashMap<String, Vec<Instant>>>,
    max_requests: usize,
    window: Duration,
}

impl RateLimiter {
    fn new(max_requests: usize, window: Duration) -> Self {
        Self {
            requests: Arc::new(DashMap::new()),
            max_requests,
            window,
        }
    }

    fn check(&self, key: &str) -> bool {
        let now = Instant::now();
        let cutoff = now - self.window;

        let mut times = self.requests.entry(key.to_string()).or_default();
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
            axum::http::header::CONTENT_TYPE,
            axum::http::header::AUTHORIZATION,
            HeaderName::from_static("x-api-key"),
        ])
        .max_age(Duration::from_secs(3600));

    // axum 0.7 path params use `:id` (the `{id}` syntax is axum 0.8+).
    let public_api = Router::new().route("/textnow-guide", get(handlers::get_textnow_guide));

    // Offline phone verification: public (GET + POST), rate limited.
    let validate_api = Router::new()
        .route(
            "/validate",
            get(handlers::validate_number).post(handlers::validate_number_post),
        )
        .layer(middleware::from_fn_with_state(state.clone(), rate_limit));

    // Phone numbers are personal data, so reads need the API key too.
    // Layers run bottom-up: rate limit first, so the key can't be brute-forced.
    let protected_api = Router::new()
        .route("/numbers", get(handlers::list_numbers).post(handlers::register_number))
        .route("/numbers/:id", get(handlers::get_number).delete(handlers::delete_number))
        .route("/numbers/:id/verify", post(handlers::mark_verified))
        .layer(middleware::from_fn_with_state(state.clone(), require_api_key))
        .layer(middleware::from_fn_with_state(state.clone(), rate_limit));

    let api = public_api.merge(validate_api).merge(protected_api);

    Router::new()
        .route("/health", get(handlers::health))
        .nest("/api/verification", api)
        .fallback(handlers::redirect_to_frontend)
        .with_state(state)
        .layer(CompressionLayer::new())
        .layer(TraceLayer::new_for_http())
        .layer(cors)
        .layer(middleware::from_fn(security_headers))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // ── Logging ──
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "suraga_website=info,tower_http=debug".into()),
        )
        .init();

    // ── Config ──
    let frontend_origin =
        std::env::var("FRONTEND_ORIGIN").unwrap_or_else(|_| "https://suraga-website.vercel.app".into());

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

    // ── Rate Limiter (60 req/min per IP) ──
    let rate_limiter = RateLimiter::new(60, Duration::from_secs(60));
    {
        let limiter = rate_limiter.clone();
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(60));
            loop {
                tick.tick().await;
                limiter.prune();
            }
        });
    }

    // ── Router ──
    let state = AppState {
        db,
        frontend_origin: frontend_origin.clone(),
        api_key,
        rate_limiter,
    };
    let app = build_app(state);

    tracing::info!("Listening on 0.0.0.0:{port}");
    tracing::info!("Frontend: {frontend_origin}");

    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{port}")).await?;
    // ConnectInfo is required by the rate limiter's `ConnectInfo<SocketAddr>` extractor.
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await?;

    Ok(())
}

/// Constant-time byte comparison (no early exit on the first mismatch).
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    let mut diff = a.len() ^ b.len();
    for i in 0..a.len().max(b.len()) {
        let x = a.get(i).copied().unwrap_or(0);
        let y = b.get(i).copied().unwrap_or(0);
        diff |= usize::from(x ^ y);
    }
    diff == 0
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

    if !provided.is_empty() && constant_time_eq(provided, state.api_key.as_bytes()) {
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

/// Client IP: behind Render's proxy the socket peer is the proxy, so use the
/// right-most X-Forwarded-For entry (appended by the proxy, not the client).
fn client_ip(req: &Request<axum::body::Body>, peer: SocketAddr) -> String {
    req.headers()
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.rsplit(',').next())
        .map(str::trim)
        .filter(|ip| !ip.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| peer.ip().to_string())
}

/// Rate limiter by client IP.
async fn rate_limit(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request<axum::body::Body>,
    next: middleware::Next,
) -> Response {
    let key = client_ip(&req, addr);
    if !state.rate_limiter.check(&key) {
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

/// Add security headers to every response.
async fn security_headers(req: Request<axum::body::Body>, next: middleware::Next) -> Response {
    let mut response = next.run(req).await;

    let headers = response.headers_mut();
    headers.insert("x-content-type-options", "nosniff".parse().unwrap());
    headers.insert("referrer-policy", "strict-origin-when-cross-origin".parse().unwrap());
    headers.insert(
        "strict-transport-security",
        "max-age=31536000; includeSubDomains; preload".parse().unwrap(),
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
    fn rate_limiter_blocks_and_prunes() {
        let rl = RateLimiter::new(2, Duration::from_millis(50));
        assert!(rl.check("a"));
        assert!(rl.check("a"));
        assert!(!rl.check("a"));
        assert!(rl.check("b"));
        std::thread::sleep(Duration::from_millis(60));
        rl.prune();
        assert!(rl.requests.is_empty());
    }

    async fn raw_http(addr: SocketAddr, request: &str) -> String {
        let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut buf = Vec::new();
        stream.read_to_end(&mut buf).await.unwrap();
        String::from_utf8_lossy(&buf).into_owned()
    }

    #[tokio::test]
    async fn router_serves_validate_enforces_auth_and_allows_cors_api_key() {
        let state = AppState {
            db: db::Database::connect_lazy_for_test(),
            frontend_origin: "https://suraga-website.vercel.app".into(),
            api_key: "secret-test-key".into(),
            rate_limiter: RateLimiter::new(100, Duration::from_secs(60)),
        };

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let app = build_app(state);

        let server = tokio::spawn(async move {
            axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
                .await
                .unwrap();
        });

        // Health
        let res = raw_http(addr, "GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n").await;
        assert!(res.starts_with("HTTP/1.1 200 OK"), "{res}");
        assert!(res.ends_with("ok"), "{res}");

        // GET /validate
        let res = raw_http(
            addr,
            "GET /api/verification/validate?phone=%2B12125550123 HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
        )
        .await;
        assert!(res.starts_with("HTTP/1.1 200 OK"), "{res}");
        assert!(res.contains("\"valid\":true") && res.contains("+12125550123"), "{res}");

        // POST /validate
        let body = r#"{"phone":"+249 91 234 5678"}"#;
        let req = format!(
            "POST /api/verification/validate HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        let res = raw_http(addr, &req).await;
        assert!(res.starts_with("HTTP/1.1 200 OK"), "{res}");
        assert!(res.contains("\"valid\":true") && res.contains("+249912345678"), "{res}");

        // Protected routes (including :id routes) return 401 without x-api-key (not 404/500)
        for (method, path) in [
            ("GET", "/api/verification/numbers"),
            ("GET", "/api/verification/numbers/42"),
            ("DELETE", "/api/verification/numbers/42"),
            ("POST", "/api/verification/numbers/42/verify"),
        ] {
            let req = format!("{method} {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
            let res = raw_http(addr, &req).await;
            assert!(res.starts_with("HTTP/1.1 401"), "{method} {path} -> {res}");
        }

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
