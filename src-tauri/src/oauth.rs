use base64::Engine;
use reqwest::blocking::Client;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::time::Duration;

const AUTHORITY: &str = "https://login.microsoftonline.com";
const MS_SCOPES: &str = "https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access";
const GOOGLE_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const GOOGLE_SCOPES: &str = "https://mail.google.com/";
const GOOGLE_CLIENT_ID: &str = "416496494989-uic2c5e9br5rd0suof136m4cmr4n2uqg.apps.googleusercontent.com";
const GOOGLE_CLIENT_SECRET: &str = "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";

fn b64url(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn post_form(url: &str, params: &[(&str, &str)]) -> Result<(bool, Value), String> {
    let client = Client::builder().timeout(Duration::from_secs(30)).build().map_err(|e| e.to_string())?;
    let resp = client.post(url).form(&params).send().map_err(|e| e.to_string())?;
    let ok = resp.status().is_success();
    let text = resp.text().unwrap_or_default();
    let json: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({ "error_description": text }));
    Ok((ok, json))
}

fn describe_ms_error(code: &str, detail: &str) -> String {
    if detail.contains("AADSTS700038") { return "Client ID 无效：请确认填写的是「应用程序(客户端) ID」，且应用支持个人 Microsoft 账号。".into(); }
    if detail.contains("AADSTS7000218") || detail.to_lowercase().contains("client_secret") { return "该应用未开启公共客户端流程：请在 Azure 门户「应用注册 → 身份验证 → 高级设置」把「允许公共客户端流」设为「是」。".into(); }
    if detail.contains("AADSTS700016") { return "找不到该应用：Client ID 与账号类型不匹配，请检查应用支持的账户类型。".into(); }
    if detail.contains("AADSTS50020") { return "该账号不属于当前租户：请把账号类型改成「通用(common)」。".into(); }
    if detail.contains("AADSTS70008") || code == "expired_token" { return "设备码已过期，请重新获取。".into(); }
    if code == "access_denied" { return "你在微软页面上拒绝了授权。".into(); }
    if detail.contains("AADSTS65001") || detail.contains("AADSTS90094") { return "该应用尚未获得你的同意：请在微软授权页点击「接受」。".into(); }
    if code == "invalid_grant" { return "授权已失效：刷新令牌过期或被撤销，需要重新授权。".into(); }
    if code == "invalid_client" { return "Client ID 不正确，请检查后重试。".into(); }
    if code == "invalid_scope" { return "应用缺少邮件权限：请在 Azure 门户添加 IMAP.AccessAsUser.All 与 SMTP.Send 委托权限。".into(); }
    detail.lines().next().unwrap_or("").trim().to_string().pipe(|s| if s.is_empty() { format!("微软授权失败（{}）", if code.is_empty() { "未知错误" } else { code }) } else { s })
}

trait Pipe: Sized { fn pipe<T>(self, f: impl FnOnce(Self)->T)->T { f(self) } }
impl<T> Pipe for T {}

fn token_set(json: &Value, vendor: &str) -> Result<Value, String> {
    let access = json.get("access_token").and_then(|v| v.as_str()).unwrap_or("");
    if access.is_empty() { return Err(format!("{} 没有返回访问令牌。", if vendor == "google" { "Google" } else { "微软" })); }
    let expires_in = json.get("expires_in").and_then(|v| v.as_u64()).unwrap_or(3600);
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
    Ok(json!({
        "accessToken": access,
        "refreshToken": json.get("refresh_token").and_then(|v| v.as_str()).unwrap_or(""),
        "expiresAt": now + expires_in * 1000,
        "vendor": vendor,
    }))
}

fn is_client_id(id: &str) -> bool {
    let parts: Vec<&str> = id.split('-').collect();
    if parts.len() != 5 { return false; }
    let lens = [8usize,4,4,4,12];
    parts.iter().zip(lens.iter()).all(|(p,l)| p.len()==*l && p.chars().all(|c| c.is_ascii_hexdigit()))
}

/// 微软设备码第一步
pub fn oauth_start(input: &Value) -> Value {
    let client_id = input.get("clientId").and_then(|v| v.as_str()).unwrap_or("").trim();
    if !is_client_id(client_id) {
        return json!({ "ok": false, "message": "Client ID 格式不对：应形如 00000000-0000-0000-0000-000000000000。" });
    }
    let tenant = input.get("tenant").and_then(|v| v.as_str()).unwrap_or("consumers");
    let url = format!("{}/{}/oauth2/v2.0/devicecode", AUTHORITY, tenant);
    let (ok, json) = match post_form(&url, &[("client_id", client_id), ("scope", MS_SCOPES)]) {
        Ok(v) => v, Err(e) => return json!({ "ok": false, "message": e }),
    };
    if !ok {
        let code = json.get("error").and_then(|v| v.as_str()).unwrap_or("");
        let detail = json.get("error_description").and_then(|v| v.as_str()).unwrap_or("");
        return json!({ "ok": false, "message": describe_ms_error(code, detail) });
    }
    let interval = json.get("interval").and_then(|v| v.as_u64()).unwrap_or(5).max(5);
    json!({
        "ok": true,
        "deviceCode": json.get("device_code").and_then(|v| v.as_str()).unwrap_or(""),
        "userCode": json.get("user_code").and_then(|v| v.as_str()).unwrap_or(""),
        "verificationUri": json.get("verification_uri").and_then(|v| v.as_str()).unwrap_or("https://microsoft.com/devicelogin"),
        "message": json.get("message").and_then(|v| v.as_str()).unwrap_or(""),
        "expiresIn": json.get("expires_in").and_then(|v| v.as_u64()).unwrap_or(900),
        "interval": interval,
    })
}

/// 微软设备码第二步轮询
pub fn oauth_poll(input: &Value) -> Value {
    let client_id = input.get("clientId").and_then(|v| v.as_str()).unwrap_or("").trim();
    let device_code = input.get("deviceCode").and_then(|v| v.as_str()).unwrap_or("");
    if device_code.is_empty() { return json!({ "status": "pending", "message": "缺少设备码，请重新获取授权码。" }); }
    let tenant = input.get("tenant").and_then(|v| v.as_str()).unwrap_or("consumers");
    let url = format!("{}/{}/oauth2/v2.0/token", AUTHORITY, tenant);
    let (ok, json) = match post_form(&url, &[
        ("client_id", client_id),
        ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ("device_code", device_code),
    ]) { Ok(v) => v, Err(e) => return json!({ "status": "pending", "message": e }) };
    if ok {
        return match token_set(&json, "microsoft") {
            Ok(tok) => json!({ "status": "ok", "accessToken": tok["accessToken"], "refreshToken": tok["refreshToken"], "expiresAt": tok["expiresAt"], "message": "授权成功" }),
            Err(e) => json!({ "status": "pending", "message": e }),
        };
    }
    let code = json.get("error").and_then(|v| v.as_str()).unwrap_or("");
    let detail = json.get("error_description").and_then(|v| v.as_str()).unwrap_or("");
    if code == "authorization_pending" || code == "slow_down" {
        return json!({ "status": "pending", "slowDown": code == "slow_down", "message": "等待你在浏览器里完成授权…" });
    }
    json!({ "status": "error", "message": describe_ms_error(code, detail) })
}

/// 用刷新令牌换新的访问令牌（微软或 Google）
pub fn refresh_token(secret: &Value) -> Result<Value, String> {
    let vendor = secret.get("vendor").and_then(|v| v.as_str()).unwrap_or("");
    let refresh = secret.get("refreshToken").and_then(|v| v.as_str()).unwrap_or("");
    let client_id = secret.get("clientId").and_then(|v| v.as_str()).unwrap_or("");
    if refresh.is_empty() { return Err("刷新令牌缺失，请重新授权账号。".into()); }
    let (url, params): (String, Vec<(String,String)>) = if vendor == "google" {
        let cid = if client_id.is_empty() { GOOGLE_CLIENT_ID } else { client_id };
        let sec = secret.get("clientSecret").and_then(|v| v.as_str()).unwrap_or(GOOGLE_CLIENT_SECRET);
        (GOOGLE_TOKEN_URL.into(), vec![
            ("grant_type".into(), "refresh_token".into()),
            ("refresh_token".into(), refresh.into()),
            ("client_id".into(), cid.into()),
            ("client_secret".into(), sec.into()),
        ])
    } else {
        let tenant = secret.get("tenant").and_then(|v| v.as_str()).unwrap_or("consumers");
        (format!("{}/{}/oauth2/v2.0/token", AUTHORITY, tenant), vec![
            ("client_id".into(), client_id.into()),
            ("grant_type".into(), "refresh_token".into()),
            ("refresh_token".into(), refresh.into()),
            ("scope".into(), MS_SCOPES.into()),
        ])
    };
    let refs: Vec<(&str,&str)> = params.iter().map(|(k,v)| (k.as_str(), v.as_str())).collect();
    let (ok, json) = post_form(&url, &refs)?;
    if !ok {
        let code = json.get("error").and_then(|v| v.as_str()).unwrap_or("");
        let detail = json.get("error_description").and_then(|v| v.as_str()).unwrap_or("");
        let msg = if vendor == "google" { detail.lines().next().unwrap_or("Google 授权失败").to_string() } else { describe_ms_error(code, detail) };
        return Err(if msg.contains("失效") || msg.contains("重新授权") { format!("{} 请移除该账号后重新添加并授权。", msg) } else { msg });
    }
    let mut tok = token_set(&json, vendor)?;
    if tok.get("refreshToken").and_then(|v| v.as_str()).unwrap_or("").is_empty() {
        tok["refreshToken"] = json!(refresh);
    }
    Ok(tok)
}

/// Google 桌面应用授权：回环服务 + PKCE
pub fn oauth_google_start(input: &Value) -> Value {
    let client_id = input.get("clientId").and_then(|v| v.as_str()).unwrap_or("").trim();
    let client_id = if client_id.is_empty() { GOOGLE_CLIENT_ID } else { client_id };
    let client_secret = input.get("clientSecret").and_then(|v| v.as_str()).unwrap_or("").trim();
    let secret = if client_secret.is_empty() {
        if client_id == GOOGLE_CLIENT_ID { GOOGLE_CLIENT_SECRET } else { "" }
    } else { client_secret };

    let verifier = b64url(&rand::random::<[u8;32]>());
    let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
    let state = b64url(&rand::random::<[u8;16]>());

    let listener = match TcpListener::bind("127.0.0.1:0") {
        Ok(l) => l, Err(e) => return json!({ "ok": false, "message": format!("无法启动本地授权服务: {}", e) }),
    };
    let port = match listener.local_addr() { Ok(a) => a.port(), Err(e) => return json!({ "ok": false, "message": e.to_string() }) };
    let redirect = format!("http://127.0.0.1:{}", port);
    let auth_url = format!("{}?client_id={}&redirect_uri={}&response_type=code&scope={}&access_type=offline&prompt=consent&include_granted_scopes=true&code_challenge={}&code_challenge_method=S256&state={}",
        GOOGLE_AUTH_URL,
        urlencode(client_id), urlencode(&redirect), urlencode(GOOGLE_SCOPES),
        urlencode(&challenge), urlencode(&state));

    if let Err(e) = open::that(&auth_url) {
        return json!({ "ok": false, "message": format!("无法打开浏览器，请手动访问: {} ({})", auth_url, e) });
    }
    let _ = listener.set_nonblocking(false);
    let code = match wait_callback(&listener, &state) {
        Ok(c) => c, Err(e) => return json!({ "ok": false, "message": e }),
    };
    let mut params = vec![
        ("code", code.as_str()), ("client_id", client_id), ("code_verifier", verifier.as_str()),
        ("grant_type", "authorization_code"), ("redirect_uri", redirect.as_str()),
    ];
    if !secret.is_empty() { params.push(("client_secret", secret)); }
    let (ok, json) = match post_form(GOOGLE_TOKEN_URL, &params) {
        Ok(v) => v, Err(e) => return json!({ "ok": false, "message": e }),
    };
    if !ok {
        let detail = json.get("error_description").and_then(|v| v.as_str()).unwrap_or("Google 授权失败");
        return json!({ "ok": false, "message": detail.lines().next().unwrap_or("Google 授权失败").to_string() });
    }
    match token_set(&json, "google") {
        Ok(tok) => json!({ "ok": true, "accessToken": tok["accessToken"], "refreshToken": tok["refreshToken"], "expiresAt": tok["expiresAt"] }),
        Err(e) => json!({ "ok": false, "message": e }),
    }
}

fn wait_callback(listener: &TcpListener, expected_state: &str) -> Result<String, String> {
    let (mut stream, _) = listener.accept().map_err(|e| format!("等待回调失败: {}", e))?;
    let mut buf = [0u8; 8192];
    let n = stream.read(&mut buf).unwrap_or(0);
    let req = String::from_utf8_lossy(&buf[..n]);
    let first = req.lines().next().unwrap_or("");
    let path = first.split_whitespace().nth(1).unwrap_or("/");
    let (code, state, error) = parse_query(path);
    let page = if !error.is_empty() {
        format!("授权未完成：{}", error)
    } else if code.is_empty() {
        "没有收到授权码。".into()
    } else if state != expected_state {
        "授权状态校验失败，请回到 MailHub 重新发起授权。".into()
    } else {
        "授权成功，可以关闭此页面回到 MailHub。".into()
    };
    let html = format!("<html><body style='font-family:system-ui;padding:40px;color:#134E4A'><p>{}</p></body></html>", page);
    let resp = format!("HTTP/1.1 200 OK
Content-Type: text/html; charset=utf-8
Content-Length: {}
Connection: close

{}", html.len(), html);
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
    if !error.is_empty() { return Err(page); }
    if code.is_empty() { return Err("没有收到授权码。".into()); }
    if state != expected_state { return Err("授权状态校验失败，请重新发起授权。".into()); }
    Ok(code)
}

fn parse_query(path: &str) -> (String, String, String) {
    let q = path.split_once('?').map(|(_,q)| q).unwrap_or("");
    let mut code = String::new(); let mut state = String::new(); let mut error = String::new();
    for pair in q.split('&') {
        if let Some((k,v)) = pair.split_once('=') {
            match k {
                "code" => code = urldecode(v),
                "state" => state = urldecode(v),
                "error" => error = urldecode(v),
                _ => {}
            }
        }
    }
    (code, state, error)
}

fn urldecode(s: &str) -> String {
    let bytes = s.as_bytes(); let mut out = Vec::new(); let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i+2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i+1..i+3], 16) { out.push(v); i += 3; continue; }
        }
        out.push(bytes[i]); i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { out.push(b as char); }
        else if b == b' ' { out.push_str("%20"); }
        else { out.push_str(&format!("%{:02X}", b)); }
    }
    out
}
