use base64::Engine;
use lettre::message::header::ContentType;
use lettre::message::{Attachment, Mailbox, Message, MultiPart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::transport::smtp::SmtpTransport;
use lettre::Transport;
use serde_json::{json, Value};
use std::time::Duration;
use crate::store::AppState;

fn parse_addr(raw: &str) -> Option<Mailbox> {
    let raw = raw.trim();
    if raw.is_empty() { return None; }
    let (name, email) = if let Some(i) = raw.find('<') {
        let n = raw[..i].trim().trim_matches('"').to_string();
        let e = raw[i + 1..].trim_end_matches('>').trim().to_string();
        (if n.is_empty() { None } else { Some(n) }, e)
    } else {
        (None, raw.to_string())
    };
    let (user, domain) = email.split_once('@')?;
    let addr = lettre::address::Address::new(user, domain).ok()?;
    Some(Mailbox::new(name, addr))
}

fn parse_list(raw: &str) -> Vec<Mailbox> {
    raw.split([',', ';']).filter_map(|s| parse_addr(s)).collect()
}

fn describe_error(err: &str, oauth_vendor: Option<&str>) -> String {
    let low = err.to_lowercase();
    if low.contains("535") || low.contains("authentication failed") || low.contains("auth") {
        return match oauth_vendor {
            Some(v) => format!("SMTP 认证失败：{}授权可能已失效，请移除账号后重新添加并授权", if v == "google" { "Google" } else { "微软" }),
            None => "SMTP 认证失败，请确认已开启 SMTP 服务并使用授权码".into(),
        };
    }
    if low.contains("econnrefused") || low.contains("etimedout") || low.contains("enotfound") {
        return "无法连接 SMTP 服务器，请检查网络或服务器配置".into();
    }
    err.to_string()
}

pub fn send_message(state: &AppState, input: &Value) -> Value {
    let account_id = input.get("accountId").and_then(|v| v.as_str()).unwrap_or("");
    let account = match state.get_account(account_id) {
        Some(a) => a,
        None => return json!({ "ok": false, "message": "账号不存在或已删除" }),
    };
    let email = account.get("email").and_then(|v| v.as_str()).unwrap_or("");
    let name = account.get("name").and_then(|v| v.as_str()).unwrap_or("");
    let smtp_empty = json!({});
    let smtp = account.get("smtp").unwrap_or(&smtp_empty);
    let host = smtp.get("host").and_then(|v| v.as_str()).unwrap_or("");
    let port = smtp.get("port").and_then(|v| v.as_u64()).unwrap_or(465) as u16;
    let secure = smtp.get("secure").and_then(|v| v.as_bool()).unwrap_or(true);
    let oauth = account.get("authType").and_then(|v| v.as_str()) == Some("oauth2");
    let vendor = account.get("oauthVendor").and_then(|v| v.as_str());

    let from = match parse_addr(&if name.is_empty() { email.to_string() } else { format!("{} <{}>", name, email) }) {
        Some(m) => m,
        None => return json!({ "ok": false, "message": "发件人地址无效" }),
    };

    let to = parse_list(input.get("to").and_then(|v| v.as_str()).unwrap_or(""));
    if to.is_empty() { return json!({ "ok": false, "message": "收件人不能为空" }); }
    let cc = parse_list(input.get("cc").and_then(|v| v.as_str()).unwrap_or(""));
    let bcc = parse_list(input.get("bcc").and_then(|v| v.as_str()).unwrap_or(""));
    let subject = input.get("subject").and_then(|v| v.as_str()).unwrap_or("(无主题)");
    let text = input.get("text").and_then(|v| v.as_str()).unwrap_or("");
    let html = input.get("html").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
    let in_reply_to = input.get("inReplyTo").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
    let references = input.get("references").and_then(|v| v.as_str()).filter(|s| !s.is_empty());

    let secret = if oauth {
        match state.get_oauth(account_id).ok().and_then(|t| t.get("accessToken").and_then(|v| v.as_str()).map(|s| s.to_string())) {
            Some(tok) => tok,
            None => return json!({ "ok": false, "message": "OAuth 访问令牌缺失，请重新授权账号" }),
        }
    } else {
        match state.get_password(account_id) {
            Ok(p) => p,
            Err(e) => return json!({ "ok": false, "message": e }),
        }
    };

    let mut builder = Message::builder().from(from);
    for m in to { builder = builder.to(m); }
    for m in cc { builder = builder.cc(m); }
    for m in bcc { builder = builder.bcc(m); }
    builder = builder.subject(subject);
    if let Some(v) = in_reply_to { builder = builder.in_reply_to(v.to_string()); }
    if let Some(v) = references { builder = builder.references(v.to_string()); }

    let attachments: Vec<(String, Vec<u8>, String)> = input.get("attachments")
        .and_then(|v| v.as_array()).map(|arr| arr.iter().filter_map(|a| {
            let filename = a.get("filename").and_then(|x| x.as_str())?;
            let content = a.get("content").and_then(|x| x.as_str())?;
            let bytes = base64::engine::general_purpose::STANDARD.decode(content).ok()?;
            let ctype = a.get("contentType").and_then(|x| x.as_str()).unwrap_or("application/octet-stream");
            Some((filename.to_string(), bytes, ctype.to_string()))
        }).collect()).unwrap_or_default();

    let message = (|| -> Result<Message, String> {
        let base = MultiPart::alternative_plain_html(text.to_string(), html.unwrap_or("").to_string());
        if attachments.is_empty() {
            builder.multipart(base).map_err(|e| e.to_string())
        } else {
            let mut mixed = MultiPart::mixed().multipart(base);
            for (filename, bytes, ctype) in attachments {
                let ct = ContentType::parse(&ctype).unwrap_or_else(|_| ContentType::parse("application/octet-stream").unwrap());
                mixed = mixed.singlepart(Attachment::new(filename).body(bytes, ct));
            }
            builder.multipart(mixed).map_err(|e| e.to_string())
        }
    })();
    let message = match message { Ok(m) => m, Err(e) => return json!({ "ok": false, "message": format!("构建邮件失败: {}", e) }) };

    let transport = (|| -> Result<SmtpTransport, String> {
        let params = TlsParameters::new(host.to_string()).map_err(|e| e.to_string())?;
        let tls = if secure { Tls::Wrapper(params) } else { Tls::Required(params) };
        let creds = Credentials::new(email.to_string(), secret.clone());
        let mut b = SmtpTransport::builder_dangerous(host)
            .port(port)
            .tls(tls)
            .timeout(Some(Duration::from_secs(60)))
            .credentials(creds);
        if oauth { b = b.authentication(vec![lettre::transport::smtp::authentication::Mechanism::Xoauth2]); }
        Ok(b.build())
    })();
    let transport = match transport { Ok(t) => t, Err(e) => return json!({ "ok": false, "message": format!("SMTP 初始化失败: {}", e) }) };

    match transport.send(&message) {
        Ok(_) => json!({ "ok": true, "message": "已发送" }),
        Err(e) => json!({ "ok": false, "message": describe_error(&e.to_string(), vendor) }),
    }
}
