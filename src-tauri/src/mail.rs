use imap::types::{Fetch, NameAttribute};
use imap::{Authenticator, Session};
use imap_proto::types::Address;
use mail_parser::{MessageParser, MimeHeaders};
use native_tls::{TlsConnector, TlsStream};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::net::TcpStream;
use crate::store::AppState;

struct XOAuth2 { user: String, token: String }
impl Authenticator for XOAuth2 {
    type Response = String;
    fn process(&self, _: &[u8]) -> String {
        format!("user={}\x01auth=Bearer {}\x01\x01", self.user, self.token)
    }
}

fn s(v: Option<&[u8]>) -> String {
    v.map(|b| String::from_utf8_lossy(b).into_owned()).unwrap_or_default()
}

fn addr_list(v: Option<&Vec<Address<'_>>>) -> Value {
    let out: Vec<Value> = match v {
        Some(list) => list.iter().map(|a| {
            let name = s(a.name);
            let mailbox = s(a.mailbox);
            let host = s(a.host);
            let addr = if host.is_empty() { mailbox.clone() } else { format!("{}@{}", mailbox, host) };
            json!({ "name": name, "address": addr })
        }).collect(),
        None => vec![],
    };
    json!(out)
}

fn has_flag(f: &Fetch, flag: imap::types::Flag<'_>) -> bool { f.flags().contains(&flag) }

fn special_use(attrs: &[NameAttribute<'_>], path: &str) -> String {
    for a in attrs {
        let t = format!("{:?}", a).to_lowercase();
        for (k, v) in [("inbox","inbox"),("sent","sent"),("drafts","drafts"),("trash","trash"),("junk","junk"),("archive","archive"),("flagged","flagged")] {
            if t.contains(k) { return v.to_string(); }
        }
    }
    let n = path.to_lowercase();
    if n == "inbox" { "inbox".into() }
    else if n.contains("sent") || n.contains("已发送") { "sent".into() }
    else if n.contains("draft") || n.contains("草稿") { "drafts".into() }
    else if n.contains("trash") || n.contains("deleted") || n.contains("已删除") { "trash".into() }
    else if n.contains("junk") || n.contains("spam") { "junk".into() }
    else if n.contains("archive") || n.contains("归档") { "archive".into() }
    else { "".into() }
}

fn connect_tls(host: &str, port: u16, user: &str, password: Option<&str>, token: Option<&str>) -> Result<Session<TlsStream<TcpStream>>, String> {
    let tls = TlsConnector::builder().build().map_err(|e| format!("TLS 初始化失败: {}", e))?;
    let client = imap::connect((host, port), host, &tls).map_err(|e| format!("IMAP 连接失败: {}", e))?;
    if let Some(tok) = token {
        let auth = XOAuth2 { user: user.into(), token: tok.into() };
        client.authenticate("XOAUTH2", &auth).map_err(|e| format!("IMAP OAuth 登录失败: {}", e.0))
    } else {
        client.login(user, password.unwrap_or("")).map_err(|e| format!("IMAP 登录失败: {}", e.0))
    }
}

fn session(state: &AppState, account_id: &str) -> Result<Session<TlsStream<TcpStream>>, String> {
    let a = state.get_account(account_id).ok_or_else(|| "账号不存在或已删除".to_string())?;
    let host = a.get("imap").and_then(|v| v.get("host")).and_then(|v| v.as_str()).unwrap_or("");
    let port = a.get("imap").and_then(|v| v.get("port")).and_then(|v| v.as_u64()).unwrap_or(993) as u16;
    let secure = a.get("imap").and_then(|v| v.get("secure")).and_then(|v| v.as_bool()).unwrap_or(true);
    if !secure { return Err("当前 Rust 版仅支持 SSL/TLS(993) 的 IMAP；请把服务器改为 993/SSL".into()); }
    let email = a.get("email").and_then(|v| v.as_str()).unwrap_or("");
    let oauth = a.get("authType").and_then(|v| v.as_str()) == Some("oauth2");
    if oauth {
        let tok = state.get_oauth(account_id)?;
        let access = tok.get("accessToken").and_then(|v| v.as_str()).unwrap_or("");
        if access.is_empty() { return Err("OAuth 访问令牌缺失，请重新授权账号".into()); }
        connect_tls(host, port, email, None, Some(access))
    } else {
        let pass = state.get_password(account_id)?;
        connect_tls(host, port, email, Some(&pass), None)
    }
}

fn envelope_parts(f: &Fetch) -> (String, Value, Value, Option<String>, Value) {
    let e = f.envelope();
    let subject = e.and_then(|x| x.subject).map(|b| String::from_utf8_lossy(b).into_owned()).unwrap_or_default();
    let from = addr_list(e.and_then(|x| x.from.as_ref()));
    let to = addr_list(e.and_then(|x| x.to.as_ref()));
    let cc = addr_list(e.and_then(|x| x.cc.as_ref()));
    let date = e.and_then(|x| x.date).map(|b| String::from_utf8_lossy(b).into_owned())
        .or_else(|| f.internal_date().map(|d| d.to_rfc3339()));
    (subject, from, to, date, cc)
}

fn snippet(raw: &[u8]) -> String {
    let msg = match MessageParser::default().parse(raw) { Some(m) => m, None => return String::new() };
    msg.body_preview(120).map(|s| s.into_owned()).unwrap_or_default()
}

fn summary(f: &Fetch, account_id: &str, mailbox: &str, with_snippet: bool) -> Value {
    let uid = f.uid.unwrap_or(0);
    let (subject, from, to, date, cc) = envelope_parts(f);
    let raw = if with_snippet { f.body().unwrap_or(&[]) } else { &[] };
    let snip = if with_snippet { snippet(raw) } else { String::new() };
    json!({
        "accountId": account_id,
        "mailbox": mailbox,
        "uid": uid,
        "seq": f.message,
        "subject": subject,
        "from": from,
        "to": to,
        "cc": cc,
        "date": date,
        "unread": !has_flag(f, imap::types::Flag::Seen),
        "flagged": has_flag(f, imap::types::Flag::Flagged),
        "answered": has_flag(f, imap::types::Flag::Answered),
        "hasAttachment": false,
        "size": f.size.unwrap_or(0),
        "snippet": snip,
    })
}

pub fn list_mailboxes(state: &AppState, account_id: &str) -> Result<Value, String> {
    let mut s = session(state, account_id)?;
    let names = s.list(None, Some("*")).map_err(|e| format!("列邮箱失败: {}", e))?;
    let mut out = Vec::new();
    for name in names.iter() {
        let path = name.name().to_string();
        let attrs = name.attributes();
        if attrs.iter().any(|a| matches!(a, NameAttribute::NoSelect)) { continue; }
        let su = special_use(attrs, &path);
        let order = match su.as_str() { "inbox"=>0,"flagged"=>1,"sent"=>2,"drafts"=>3,"archive"=>4,"junk"=>5,"trash"=>6,_=>10 };
        out.push(json!({ "accountId": account_id, "path": path, "name": path, "specialUse": su, "total": 0, "unread": 0, "order": order }));
    }
    out.sort_by(|a,b| a["order"].as_i64().unwrap_or(10).cmp(&b["order"].as_i64().unwrap_or(10)).then(a["name"].as_str().unwrap_or("").cmp(b["name"].as_str().unwrap_or(""))));
    Ok(json!(out))
}

pub fn sync_mailboxes(state: &AppState, account_id: &str) -> Value {
    match list_mailboxes(state, account_id) {
        Ok(mailboxes) => json!({ "accountId": account_id, "mailboxes": mailboxes }),
        Err(e) => json!({ "accountId": account_id, "mailboxes": [], "error": e }),
    }
}

pub fn list_messages(state: &AppState, query: &Value) -> Result<Value, String> {
    let account_id = query.get("accountId").and_then(|v| v.as_str()).unwrap_or("");
    let mailbox = query.get("mailbox").and_then(|v| v.as_str()).unwrap_or("INBOX");
    let limit = query.get("limit").and_then(|v| v.as_u64()).unwrap_or(50).min(200) as usize;
    let before_uid = query.get("beforeUid").and_then(|v| v.as_u64());
    let search = query.get("search").and_then(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let mut s = session(state, account_id)?;
    s.select(mailbox).map_err(|e| format!("打开邮箱失败: {}", e))?;
    let q = if let Some(k) = &search { format!("OR OR OR SUBJECT \"{}\" FROM \"{}\" TO \"{}\" TEXT \"{}\"", k, k, k, k) } else { "ALL".into() };
    let all: HashSet<u32> = s.uid_search(&q).map_err(|e| format!("搜索失败: {}", e))?;
    let mut uids: Vec<u32> = all.into_iter().filter(|u| before_uid.map(|b| *u < b as u32).unwrap_or(true)).collect();
    uids.sort_by(|a,b| b.cmp(a));
    let total = uids.len();
    let page: Vec<u32> = uids.into_iter().take(limit).collect();
    if page.is_empty() { return Ok(json!({ "messages": [], "total": total, "hasMore": false })); }
    let set = page.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(",");
    let fetches = s.uid_fetch(&set, "UID FLAGS ENVELOPE RFC822.SIZE INTERNALDATE BODY.PEEK[]").map_err(|e| format!("读取邮件失败: {}", e))?;
    let mut msgs: Vec<Value> = fetches.iter().map(|f| summary(f, account_id, mailbox, true)).collect();
    msgs.sort_by(|a,b| b["uid"].as_u64().unwrap_or(0).cmp(&a["uid"].as_u64().unwrap_or(0)));
    Ok(json!({ "messages": msgs, "total": total, "hasMore": total > page.len() }))
}

pub fn get_message(state: &AppState, account_id: &str, mailbox: &str, uid: u64) -> Result<Value, String> {
    let mut s = session(state, account_id)?;
    s.select(mailbox).map_err(|e| format!("打开邮箱失败: {}", e))?;
    let f = s.uid_fetch(&uid.to_string(), "UID FLAGS ENVELOPE RFC822.SIZE INTERNALDATE BODY.PEEK[]").map_err(|e| format!("读取邮件失败: {}", e))?;
    let f = f.iter().next().ok_or_else(|| "邮件不存在或已被删除".to_string())?;
    let raw = f.body().unwrap_or(&[]);
    let mut d = summary(f, account_id, mailbox, false);
    let m = MessageParser::default().parse(raw).ok_or_else(|| "邮件解析失败".to_string())?;
    let hdr = |name: &str| -> String { m.header(name).and_then(|h| h.as_text()).unwrap_or_default().to_string() };
    d["bcc"] = json!([]);
    d["replyTo"] = json!([]);
    d["messageId"] = json!(hdr("Message-ID"));
    d["inReplyTo"] = json!(hdr("In-Reply-To"));
    d["references"] = json!(hdr("References"));
    d["text"] = json!(m.body_text(0).map(|s| s.into_owned()).unwrap_or_default());
    d["html"] = json!(m.body_html(0).map(|s| s.into_owned()).unwrap_or_default());
    let atts: Vec<Value> = m.attachments().map(|p| {
        let name = p.content_disposition().and_then(|c| c.attribute("filename"))
            .or_else(|| p.content_type().and_then(|c| c.attribute("name")))
            .unwrap_or("attachment").to_string();
        let ctype = p.content_type().map(|c| format!("{}/{}", c.ctype(), c.subtype().unwrap_or(""))).unwrap_or_else(|| "application/octet-stream".into());
        json!({ "filename": name, "contentType": ctype, "size": p.len() })
    }).collect();
    d["attachments"] = json!(atts);
    Ok(d)
}

pub fn set_flags(state: &AppState, account_id: &str, mailbox: &str, uids: &[u64], patch: &Value) -> Result<(), String> {
    if uids.is_empty() { return Ok(()); }
    let set = uids.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(",");
    let mut s = session(state, account_id)?;
    s.select(mailbox).map_err(|e| format!("打开邮箱失败: {}", e))?;
    let mut add = Vec::new(); let mut remove = Vec::new();
    if let Some(u) = patch.get("unread").and_then(|v| v.as_bool()) { if u { remove.push("\\Seen") } else { add.push("\\Seen") } }
    if let Some(v) = patch.get("flagged").and_then(|x| x.as_bool()) { if v { add.push("\\Flagged") } else { remove.push("\\Flagged") } }
    if let Some(v) = patch.get("answered").and_then(|x| x.as_bool()) { if v { add.push("\\Answered") } else { remove.push("\\Answered") } }
    if !add.is_empty() { s.uid_store(&set, &format!("+FLAGS ({})", add.join(" "))).map_err(|e| format!("标记失败: {}", e))?; }
    if !remove.is_empty() { s.uid_store(&set, &format!("-FLAGS ({})", remove.join(" "))).map_err(|e| format!("标记失败: {}", e))?; }
    Ok(())
}

pub fn move_messages(state: &AppState, account_id: &str, mailbox: &str, uids: &[u64], target: &str) -> Result<(), String> {
    if uids.is_empty() { return Ok(()); }
    let set = uids.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(",");
    let mut s = session(state, account_id)?;
    s.select(mailbox).map_err(|e| format!("打开邮箱失败: {}", e))?;
    s.uid_mv(&set, target).map_err(|e| format!("移动邮件失败: {}", e))?;
    Ok(())
}

pub fn delete_messages(state: &AppState, account_id: &str, mailbox: &str, uids: &[u64]) -> Result<(), String> {
    if uids.is_empty() { return Ok(()); }
    let boxes = list_mailboxes(state, account_id)?;
    let trash = boxes.as_array().and_then(|a| a.iter().find(|b| b["specialUse"] == "trash")).and_then(|b| b["path"].as_str()).map(|s| s.to_string());
    let set = uids.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(",");
    let mut s = session(state, account_id)?;
    s.select(mailbox).map_err(|e| format!("打开邮箱失败: {}", e))?;
    if let Some(t) = trash { if t != mailbox { return s.uid_mv(&set, &t).map_err(|e| format!("移入废纸篓失败: {}", e)).map(|_| ()); } }
    s.uid_store(&set, "+FLAGS (\\Deleted)").map_err(|e| format!("删除标记失败: {}", e))?;
    s.uid_expunge(&set).map_err(|e| format!("清除邮件失败: {}", e))?;
    Ok(())
}

pub fn search_messages(state: &AppState, account_id: &str, keyword: &str, mailboxes: &[String]) -> Result<Value, String> {
    let keyword = keyword.trim();
    if keyword.is_empty() { return Ok(json!([])); }
    let targets: Vec<String> = if mailboxes.is_empty() { vec!["INBOX".into()] } else { mailboxes.to_vec() };
    let mut out = Vec::new();
    for mb in targets {
        let q = json!({ "accountId": account_id, "mailbox": mb, "limit": 200, "search": keyword });
        if let Ok(r) = list_messages(state, &q) {
            if let Some(arr) = r.get("messages").and_then(|v| v.as_array()) { out.extend(arr.iter().cloned()); }
        }
    }
    Ok(json!(out))
}

pub fn download_attachment(state: &AppState, account_id: &str, mailbox: &str, uid: u64, index: u64) -> Result<String, String> {
    let mut s = session(state, account_id)?;
    s.select(mailbox).map_err(|e| format!("打开邮箱失败: {}", e))?;
    let f = s.uid_fetch(&uid.to_string(), "UID BODY.PEEK[]").map_err(|e| format!("读取邮件失败: {}", e))?;
    let f = f.iter().next().ok_or_else(|| "邮件不存在".to_string())?;
    let raw = f.body().ok_or_else(|| "邮件原文为空".to_string())?;
    let m = MessageParser::default().parse(raw).ok_or_else(|| "邮件解析失败".to_string())?;
    let part = m.attachment(index as usize).ok_or_else(|| "附件不存在".to_string())?;
    let bytes: &[u8] = part.contents();
    if bytes.is_empty() { return Err("附件内容为空".into()); }
    let dir = dirs::download_dir().unwrap_or_else(|| std::path::PathBuf::from(".")).join("MailHub");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let fname = part.content_disposition().and_then(|c| c.attribute("filename"))
        .or_else(|| part.content_type().and_then(|c| c.attribute("name")))
        .unwrap_or("attachment").to_string();
    let safe: String = fname.chars().map(|c| if "\\/:*?\"<>|".contains(c) { '_' } else { c }).collect();
    let mut target = dir.join(&safe);
    let mut n = 1;
    while target.exists() {
        let stem = safe.rsplit_once('.').map(|x| x.0).unwrap_or(&safe);
        let ext = safe.rsplit_once('.').map(|x| format!(".{}", x.1)).unwrap_or_default();
        target = dir.join(format!("{} ({}){}", stem, n, ext)); n += 1;
    }
    let mut file = fs::File::create(&target).map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().into_owned())
}

pub fn test_account(input: &Value) -> Value {
    let host = input.get("imap").and_then(|v| v.get("host")).and_then(|v| v.as_str()).unwrap_or("");
    let port = input.get("imap").and_then(|v| v.get("port")).and_then(|v| v.as_u64()).unwrap_or(993) as u16;
    let email = input.get("email").and_then(|v| v.as_str()).unwrap_or("");
    let oauth = input.get("authType").and_then(|v| v.as_str()) == Some("oauth2");
    let token = input.get("accessToken").and_then(|v| v.as_str());
    let pass = input.get("password").and_then(|v| v.as_str());
    if oauth && token.is_none() { return json!({ "ok": false, "message": "请先完成 OAuth 授权" }); }
    match connect_tls(host, port, email, pass, token) {
        Ok(mut s) => { let _ = s.logout(); json!({ "ok": true, "message": "IMAP 连接正常（SMTP 验证请在发送时确认）" }) },
        Err(e) => json!({ "ok": false, "message": e }),
    }
}
