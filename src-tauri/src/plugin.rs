use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::Duration;
use reqwest::blocking::Client;
use crate::store::AppState;
use crate::{mail, sender};

const SETTINGS_KEY: &str = "mail-agent.settings";
const HISTORY_KEY: &str = "mail-agent.history";
const SECRET_KEY: &str = "mail-agent.apiKey";
const DEFAULT_BASE_URL: &str = "https://api.openai.com/v1";
const MAX_STEPS: usize = 6;
const MAX_TOOL_RESULT: usize = 6000;

const SYSTEM_PROMPT: &str = r#"你是 MailHub 的邮件助手，用简体中文回答，语气直接、简洁。
你可以调用工具读取邮件或准备发送邮件。需要调用工具时，只输出一个 JSON 对象，不要输出其他文字：
{"action":"<工具名>","args":{...}}
可用工具：
- list_accounts {}：列出已添加的邮箱账号
- list_mailboxes {"accountId":"..."}：列出邮箱文件夹
- list_messages {"accountId":"...","mailbox":"INBOX","limit":10,"search":"可选关键字"}：列出邮件
- read_message {"accountId":"...","mailbox":"INBOX","uid":123}：读取一封邮件正文
- search {"accountId":"...","keyword":"关键字","mailboxes":["INBOX"]}：按关键字搜索邮件
- send {"accountId":"...","to":"someone@example.com","cc":"","bcc":"","subject":"...","text":"..."}：准备发送邮件（需要用户确认后才发出）
- mark {"accountId":"...","mailbox":"INBOX","uids":[123],"unread":true,"flagged":false}：修改邮件的未读/星标标记
- move {"accountId":"...","mailbox":"INBOX","uids":[123],"target":"Trash"}：移动邮件（需要用户确认）
- delete {"accountId":"...","mailbox":"INBOX","uids":[123]}：删除邮件（默认移入废纸篓，需要用户确认）
不需要工具时直接用自然语言回答，不要输出 JSON。不要编造没有读到的邮件内容；不确定时先调用工具。
一次只调用一个工具。收到工具结果后继续判断，直到能回答用户。"#;

#[derive(Clone)]
enum Pending {
  Send { account_id: String, to: String, cc: String, bcc: String, subject: String, text: String },
  Move { account_id: String, mailbox: String, uids: Vec<u64>, target: String },
  Delete { account_id: String, mailbox: String, uids: Vec<u64> },
}
static PENDING: Mutex<Option<Pending>> = Mutex::new(None);
static PLUGIN_ENABLED: Mutex<bool> = Mutex::new(true);

fn err(msg: &str) -> Value { json!({ "ok": false, "message": msg }) }
fn ok(msg: &str) -> Value { json!({ "ok": true, "message": msg }) }
fn truncate(text: &str, max: usize) -> String {
  let v: Vec<char> = text.chars().collect();
  if v.len() <= max { return text.to_string(); }
  let mut s: String = v[..max.saturating_sub(1)].iter().collect();
  s.push('…'); s
}
fn clip(value: &Value) -> String {
  let text = match value { Value::String(s) => s.clone(), _ => value.to_string() };
  truncate(&text, MAX_TOOL_RESULT)
}
fn need_str(args: &Value, name: &str) -> Result<String, String> {
  args.get(name).and_then(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).ok_or_else(|| format!("缺少参数 {}", name))
}
fn parse_uids(args: &Value) -> Result<Vec<u64>, String> {
  let v = args.get("uids").ok_or_else(|| "缺少参数 uids（正整数数组）".to_string())?;
  let mut out = Vec::new();
  match v {
    Value::Array(a) => for x in a { if let Some(n) = x.as_u64() { if n > 0 { out.push(n); } } },
    _ => if let Some(n) = v.as_u64() { if n > 0 { out.push(n); } },
  }
  if out.is_empty() { Err("缺少参数 uids（正整数数组）".into()) } else { Ok(out) }
}
fn normalize_base_url(input: &str) -> Result<String, String> {
  let raw = input.trim();
  if raw.is_empty() { return Err("请填写 AI 接口地址（Base URL），例如 https://api.openai.com/v1".into()); }
  if !raw.starts_with("http://") && !raw.starts_with("https://") { return Err("AI 接口地址只支持 http:// 或 https://".into()); }
  let mut u = raw.trim_end_matches('/').to_string();
  if u.to_lowercase().ends_with("/chat/completions") { u.truncate(u.len() - "/chat/completions".len()); }
  Ok(u.trim_end_matches('/').to_string())
}
fn sanitize_key(key: &str) -> Result<String, String> {
  let v = key.trim();
  if v.is_empty() { return Err("AI 令牌不能为空".into()); }
  if v.chars().any(|c| c.is_whitespace()) { return Err("AI 令牌中不能包含空格或换行，请检查是否复制完整".into()); }
  Ok(v.to_string())
}
fn describe_http_error(status: u16, body: &str) -> String {
  let detail = truncate(&body.split_whitespace().collect::<Vec<_>>().join(" "), 200);
  if status == 401 || status == 403 { return format!("AI 接口认证失败（HTTP {}）：令牌无效、已过期或无权限，请重新配置 AI 令牌。", status); }
  if status == 404 { return "AI 接口地址或模型不存在（HTTP 404），请检查 Base URL 是否以 /v1 结尾，以及模型名是否正确。".into(); }
  if status == 429 { return "AI 接口限流或额度不足（HTTP 429），请稍后重试或检查账户余额。".into(); }
  if status == 400 || status == 422 { return format!("AI 接口拒绝了请求（HTTP {}）：{}", status, detail); }
  if status >= 500 { return format!("AI 服务暂时不可用（HTTP {}），请稍后重试。", status); }
  format!("AI 接口请求失败（HTTP {}）：{}", status, detail)
}
#[derive(Clone)]
struct Settings { base_url: String, model: String }
fn get_settings(state: &AppState) -> Settings {
  let v = state.get_secret(SETTINGS_KEY).and_then(|s| serde_json::from_str::<Value>(&s).ok());
  let base = v.as_ref().and_then(|x| x.get("baseUrl").and_then(|y| y.as_str())).filter(|s| !s.is_empty()).unwrap_or(DEFAULT_BASE_URL).to_string();
  let model = v.as_ref().and_then(|x| x.get("model").and_then(|y| y.as_str())).filter(|s| !s.is_empty()).unwrap_or("gpt-4o-mini").to_string();
  Settings { base_url: base, model: model }
}
fn get_history(state: &AppState) -> Vec<Value> {
  state.get_secret(HISTORY_KEY)
    .and_then(|s| serde_json::from_str::<Value>(&s).ok())
    .and_then(|v| v.as_array().cloned())
    .map(|mut a| { if a.len() > 20 { let n = a.len() - 20; a.drain(0..n); } a })
    .unwrap_or_default()
}
fn save_history(state: &AppState, h: &[Value]) -> Result<(), String> {
  let mut v = h.to_vec();
  if v.len() > 20 { let n = v.len() - 20; v.drain(0..n); }
  state.set_secret(HISTORY_KEY, &serde_json::to_string(&v).map_err(|e| e.to_string())?)
}
fn chat(state: &AppState, messages: &[Value]) -> Result<String, String> {
  let settings = get_settings(state);
  let key = state.get_secret(SECRET_KEY).ok_or_else(|| "还没有配置 AI 令牌。请先运行「配置 AI」，填写令牌、接口地址和模型名。".to_string())?;
  let url = format!("{}/chat/completions", normalize_base_url(&settings.base_url)?);
  let client = Client::builder().timeout(Duration::from_secs(60)).build().map_err(|e| e.to_string())?;
  let body = json!({ "model": settings.model, "messages": messages, "temperature": 0.2 });
  let resp = client.post(&url).header("Authorization", format!("Bearer {}", key)).json(&body).send()
    .map_err(|e| format!("无法连接 AI 接口：{}", e))?;
  let status = resp.status().as_u16();
  let text = resp.text().unwrap_or_default();
  if !(200..300).contains(&status) { return Err(describe_http_error(status, &text)); }
  let data: Value = serde_json::from_str(&text).map_err(|_| "AI 接口返回的不是 JSON，请检查接口地址是否正确。".to_string())?;
  let content = data.get("choices").and_then(|v| v.get(0)).and_then(|v| v.get("message")).and_then(|v| v.get("content")).and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
  if content.is_empty() { return Err("AI 没有返回内容，请检查模型名是否正确。".into()); }
  Ok(content)
}
fn parse_json_loose(text: &str) -> Option<Value> {
  let f3 = "```";
  let fj = "```json";
  let mut c = text.trim().to_string();
  if c.starts_with(f3) {
    c = c.trim_start_matches(fj).trim_start_matches(f3).trim_end_matches(f3).trim().to_string();
  }
  if let Ok(v) = serde_json::from_str(&c) { return Some(v); }
  if let (Some(s), Some(e)) = (c.find('{'), c.rfind('}')) {
    if e > s { if let Ok(v) = serde_json::from_str(&c[s..=e]) { return Some(v); } }
  }
  None
}
fn parse_action(text: &str) -> Option<(String, Value)> {
  let obj = parse_json_loose(text)?;
  let action = obj.get("action")?.as_str()?.trim().to_string();
  if action.is_empty() { return None; }
  let mut map = match obj.get("args") { Some(v) if v.is_object() => v.as_object().unwrap().clone(), _ => serde_json::Map::new() };
  for (k, v) in obj.as_object().unwrap() {
    if k != "action" && k != "args" { map.entry(k.clone()).or_insert(v.clone()); }
  }
  Some((action, Value::Object(map)))
}
fn format_addresses(v: &Value) -> String {
  match v.as_array() {
    Some(a) => a.iter().filter_map(|x| {
      let addr = x.get("address").and_then(|y| y.as_str()).unwrap_or("");
      if addr.is_empty() { return None; }
      let name = x.get("name").and_then(|y| y.as_str()).unwrap_or("");
      Some(if name.is_empty() { addr.to_string() } else { format!("{} <{}>", name, addr) })
    }).collect::<Vec<_>>().join(", "),
    None => String::new(),
  }
}
fn strip_html(html: &str) -> String {
  let mut out = String::new();
  let mut inside = false;
  for c in html.chars() {
    if c == '<' { inside = true; continue; }
    if c == '>' { inside = false; continue; }
    if !inside { out.push(c); }
  }
  out.split_whitespace().collect::<Vec<_>>().join(" ").replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
}
fn format_summary(m: &Value) -> String {
  let from = format_addresses(&m["from"]);
  let from = if from.is_empty() { "未知发件人" } else { from.as_str() };
  let subject = m.get("subject").and_then(|v| v.as_str()).unwrap_or("");
  let subject = if subject.is_empty() { "（无主题）" } else { subject };
  let unread = if m.get("unread").and_then(|v| v.as_bool()).unwrap_or(false) { "未读" } else { "已读" };
  format!("[uid={}] {} | 发件人：{} | 时间：{} | 主题：{} | 预览：{}",
    m.get("uid").and_then(|v| v.as_u64()).unwrap_or(0), unread, from,
    m.get("date").and_then(|v| v.as_str()).unwrap_or("未知"), subject,
    truncate(m.get("snippet").and_then(|v| v.as_str()).unwrap_or(""), 120))
}
fn run_tool(state: &AppState, action: &str, args: &Value) -> Result<String, String> {
  match action {
    "list_accounts" => {
      let list = state.accounts.lock().unwrap().clone();
      let s = list.iter().map(|a| format!("{} | {} | {}",
        a.get("id").and_then(|v| v.as_str()).unwrap_or(""),
        a.get("name").and_then(|v| v.as_str()).unwrap_or(""),
        a.get("email").and_then(|v| v.as_str()).unwrap_or(""))).collect::<Vec<_>>().join("
");
      Ok(clip(&json!(if s.is_empty() { "还没有添加邮箱账号".to_string() } else { s })))
    }
    "list_mailboxes" => {
      let aid = need_str(args, "accountId")?;
      let boxes = mail::list_mailboxes(state, &aid)?;
      let s = boxes.as_array().unwrap().iter().map(|b| format!("{} | {} | 未读 {} | 共 {}",
        b.get("path").and_then(|v| v.as_str()).unwrap_or(""),
        b.get("name").and_then(|v| v.as_str()).unwrap_or(""),
        b.get("unread").and_then(|v| v.as_u64()).unwrap_or(0),
        b.get("total").and_then(|v| v.as_u64()).unwrap_or(0))).collect::<Vec<_>>().join("
");
      Ok(clip(&json!(if s.is_empty() { "没有可选邮箱".to_string() } else { s })))
    }
    "list_messages" => {
      let aid = need_str(args, "accountId")?;
      let mailbox = args.get("mailbox").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or("INBOX").to_string();
      let limit = args.get("limit").and_then(|v| v.as_u64()).unwrap_or(10).min(30);
      let search = args.get("search").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()).map(|s| s.trim().to_string());
      let mut q = json!({ "accountId": aid, "mailbox": mailbox, "limit": limit });
      if let Some(k) = search { q["search"] = json!(k); }
      let result = mail::list_messages(state, &q)?;
      let arr = result.get("messages").and_then(|v| v.as_array()).unwrap();
      let lines = arr.iter().map(format_summary).collect::<Vec<_>>().join("
");
      let total = result.get("total").and_then(|v| v.as_u64()).unwrap_or(0);
      Ok(clip(&json!(format!("邮箱：{}，共 {} 封，显示 {} 封
{}", mailbox, total, arr.len(), if lines.is_empty() { "没有邮件".to_string() } else { lines }))))
    }
    "read_message" => {
      let aid = need_str(args, "accountId")?;
      let mailbox = args.get("mailbox").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or("INBOX").to_string();
      let uid = args.get("uid").and_then(|v| v.as_u64()).ok_or_else(|| "缺少参数 uid".to_string())?;
      let d = mail::get_message(state, &aid, &mailbox, uid)?;
      let text = d.get("text").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
      let text = if text.is_empty() { strip_html(d.get("html").and_then(|v| v.as_str()).unwrap_or("")) } else { text };
      let atts = d.get("attachments").and_then(|v| v.as_array()).map(|a| a.iter().map(|x| format!("{}（{} 字节）",
        x.get("filename").and_then(|v| v.as_str()).unwrap_or("attachment"),
        x.get("size").and_then(|v| v.as_u64()).unwrap_or(0))).collect::<Vec<_>>().join("、")).unwrap_or_default();
      let mut parts = vec![
        format!("主题：{}", d.get("subject").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or("（无主题）")),
        format!("发件人：{}", format_addresses(&d["from"])),
        format!("收件人：{}", format_addresses(&d["to"])),
        format!("时间：{}", d.get("date").and_then(|v| v.as_str()).unwrap_or("未知")),
        format!("正文：
{}", if text.is_empty() { "（无正文）".to_string() } else { text }),
      ];
      if !atts.is_empty() { parts.push(format!("附件：{}", atts)); }
      Ok(clip(&json!(parts.join("
"))))
    }
    "search" => {
      let aid = need_str(args, "accountId")?;
      let kw = need_str(args, "keyword")?;
      let mailboxes = args.get("mailboxes").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect::<Vec<_>>()).filter(|v| !v.is_empty()).unwrap_or_else(|| vec!["INBOX".into()]);
      let found = mail::search_messages(state, &aid, &kw, &mailboxes)?;
      let arr = found.as_array().unwrap();
      let lines = arr.iter().take(30).map(format_summary).collect::<Vec<_>>().join("
");
      Ok(clip(&json!(format!("找到 {} 封
{}", arr.len(), if lines.is_empty() { "没有匹配邮件".to_string() } else { lines }))))
    }
    "send" => {
      let aid = need_str(args, "accountId")?;
      let to = need_str(args, "to")?;
      if PENDING.lock().unwrap().is_some() { return Ok("已经有一项待确认的操作，请先在界面上确认或取消。".into()); }
      let subject = args.get("subject").and_then(|v| v.as_str()).unwrap_or("").to_string();
      let text = args.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string();
      *PENDING.lock().unwrap() = Some(Pending::Send {
        account_id: aid, to: to.clone(),
        cc: args.get("cc").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        bcc: args.get("bcc").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        subject: subject.clone(), text,
      });
      Ok(format!("邮件已准备好：收件人 {}，主题 {}。还没有发送，需要用户在界面上点击「确认发送」。", to, if subject.is_empty() { "（无主题）".to_string() } else { subject }))
    }
    "mark" => {
      let aid = need_str(args, "accountId")?;
      let mb = need_str(args, "mailbox")?;
      let uids = parse_uids(args)?;
      let mut patch = json!({});
      if let Some(v) = args.get("unread").and_then(|v| v.as_bool()) { patch["unread"] = json!(v); }
      if let Some(v) = args.get("flagged").and_then(|v| v.as_bool()) { patch["flagged"] = json!(v); }
      if patch.as_object().unwrap().is_empty() { return Err("mark 需要 unread 或 flagged 布尔值".into()); }
      mail::set_flags(state, &aid, &mb, &uids, &patch)?;
      Ok(format!("已更新 {} 封邮件的标记", uids.len()))
    }
    "move" => {
      let aid = need_str(args, "accountId")?;
      let mb = need_str(args, "mailbox")?;
      let target = need_str(args, "target")?;
      let uids = parse_uids(args)?;
      if PENDING.lock().unwrap().is_some() { return Ok("已经有一项待确认的操作，请先在界面上确认或取消。".into()); }
      *PENDING.lock().unwrap() = Some(Pending::Move { account_id: aid, mailbox: mb.clone(), uids: uids.clone(), target: target.clone() });
      Ok(format!("准备把 {} 封邮件从 {} 移动到 {}。需要用户在界面上点击「确认移动」。", uids.len(), mb, target))
    }
    "delete" => {
      let aid = need_str(args, "accountId")?;
      let mb = need_str(args, "mailbox")?;
      let uids = parse_uids(args)?;
      if PENDING.lock().unwrap().is_some() { return Ok("已经有一项待确认的操作，请先在界面上确认或取消。".into()); }
      *PENDING.lock().unwrap() = Some(Pending::Delete { account_id: aid, mailbox: mb, uids: uids.clone() });
      Ok(format!("准备删除 {} 封邮件（默认移入废纸篓）。需要用户在界面上点击「确认删除」。", uids.len()))
    }
    _ => Err(format!("未知工具：{}", action)),
  }
}
fn pending_labels() -> Vec<Value> {
  let p = PENDING.lock().unwrap();
  match &*p {
    None => vec![],
    Some(Pending::Send { .. }) => vec![json!({ "id": "confirm", "label": "确认发送" }), json!({ "id": "cancel", "label": "取消发送" })],
    Some(Pending::Move { .. }) => vec![json!({ "id": "confirm", "label": "确认移动" }), json!({ "id": "cancel", "label": "取消移动" })],
    Some(Pending::Delete { .. }) => vec![json!({ "id": "confirm", "label": "确认删除", "danger": true }), json!({ "id": "cancel", "label": "取消删除" })],
  }
}
fn confirm_pending(state: &AppState) -> Value {
  let p = PENDING.lock().unwrap().take();
  match p {
    None => err("没有待确认的操作，可能已经执行或取消。"),
    Some(Pending::Send { account_id, to, cc, bcc, subject, text }) => {
      let input = json!({ "accountId": account_id, "to": to, "cc": cc, "bcc": bcc, "subject": subject, "text": text });
      let r = sender::send_message(state, &input);
      if r.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        return err(&format!("发送失败：{}", r.get("message").and_then(|v| v.as_str()).unwrap_or("未知错误")));
      }
      ok("已发送邮件")
    }
    Some(Pending::Move { account_id, mailbox, uids, target }) => {
      match mail::move_messages(state, &account_id, &mailbox, &uids, &target) {
        Ok(_) => ok(&format!("已把 {} 封邮件移动到 {}", uids.len(), target)),
        Err(e) => err(&e),
      }
    }
    Some(Pending::Delete { account_id, mailbox, uids }) => {
      match mail::delete_messages(state, &account_id, &mailbox, &uids) {
        Ok(_) => ok(&format!("已删除 {} 封邮件", uids.len())),
        Err(e) => err(&e),
      }
    }
  }
}
fn ask(state: &AppState, question: &str, history: &[Value]) -> Value {
  let mut messages = vec![json!({ "role": "system", "content": SYSTEM_PROMPT })];
  messages.extend(history.to_vec());
  messages.push(json!({ "role": "user", "content": question }));
  let mut transcript: Vec<String> = Vec::new();
  for _ in 0..MAX_STEPS {
    let reply = match chat(state, &messages) { Ok(c) => c, Err(e) => return json!({ "ok": false, "message": e, "transcript": transcript }) };
    match parse_action(&reply) {
      None => {
        messages.push(json!({ "role": "assistant", "content": reply }));
        return json!({ "ok": true, "message": reply, "messages": messages, "transcript": transcript });
      }
      Some((action, args)) => {
        transcript.push(format!("调用工具 {}", action));
        let result = match run_tool(state, &action, &args) { Ok(s) => s, Err(e) => format!("工具执行失败：{}", e) };
        transcript.push(result.clone());
        messages.push(json!({ "role": "assistant", "content": reply }));
        messages.push(json!({ "role": "user", "content": format!("工具 {} 的结果：
{}", action, result) }));
      }
    }
  }
  json!({ "ok": false, "message": "AI 连续调用工具次数过多，已停止。请把问题拆小一点再试。", "transcript": transcript })
}
pub fn plugin_info() -> Value {
  let dir = dirs::data_dir().unwrap_or_default().join("MailHub").join("plugins");
  json!({
    "plugins": [{
      "id": "mail-agent", "name": "Mail Agent", "version": "0.2.0",
      "description": "用自然语言查邮件、总结邮件或准备发信（Rust 原生实现）",
      "author": "MailHub", "enabled": *PLUGIN_ENABLED.lock().unwrap(), "loaded": true,
      "commands": [
        { "id": "configure", "name": "配置 AI", "description": "填写 OpenAI 兼容接口地址、令牌和模型名，令牌用系统凭据加密保存。",
          "fields": [
            { "key": "baseUrl", "label": "接口地址（Base URL，OpenAI 兼容）", "type": "url", "placeholder": DEFAULT_BASE_URL, "required": true },
            { "key": "apiKey", "label": "AI 令牌（sk-...）", "type": "password", "placeholder": "留空表示保持原令牌不变" },
            { "key": "model", "label": "模型名", "type": "text", "placeholder": "gpt-4o-mini", "required": true },
          ] },
        { "id": "ask", "name": "问 Mail Agent", "description": "用自然语言查邮件、总结邮件或让 AI 准备一封邮件；发送前会请你确认。",
          "interactive": true, "fields": [{ "key": "message", "label": "想做什么", "placeholder": "例如：看看今天有哪些未读邮件", "required": true }] },
        { "id": "clear", "name": "清空对话", "description": "清空 Mail Agent 的多轮对话记录（不会删除 AI 配置）。", "fields": [] },
        { "id": "status", "name": "查看 AI 配置", "description": "显示当前接口地址、模型名与令牌是否已保存（不显示令牌内容）。", "fields": [] },
      ],
    }],
    "dir": dir.to_string_lossy().to_string(),
  })
}
pub fn invoke_plugin_command(state: &AppState, command_id: &str, input: Option<Value>) -> Value {
  let form = input.unwrap_or(json!({}));
  match command_id {
    "configure" => {
      let fallback = get_settings(state).base_url;
      let raw = form.get("baseUrl").and_then(|v| v.as_str()).unwrap_or("").trim();
      if raw.is_empty() && state.get_secret(SECRET_KEY).is_none() {
        return err("请填写 AI 接口地址（Base URL），例如 https://api.openai.com/v1");
      }
      let base = match normalize_base_url(if raw.is_empty() { &fallback } else { raw }) { Ok(v) => v, Err(e) => return err(&e) };
      let model = form.get("model").and_then(|v| v.as_str()).unwrap_or("").trim();
      if model.is_empty() { return err("请填写模型名，例如 gpt-4o-mini"); }
      let raw_key = form.get("apiKey").and_then(|v| v.as_str()).unwrap_or("").trim();
      let mut key_changed = false;
      if !raw_key.is_empty() {
        match sanitize_key(raw_key) {
          Ok(k) => { if let Err(e) = state.set_secret(SECRET_KEY, &k) { return err(&e); } key_changed = true; },
          Err(e) => return err(&e),
        }
      }
      if let Err(e) = state.set_secret(SETTINGS_KEY, &json!({ "baseUrl": base, "model": model }).to_string()) { return err(&e); }
      let has_key = state.get_secret(SECRET_KEY).is_some();
      ok(&format!("已保存配置：{} · {}{}", base, model,
        if has_key { if key_changed { "，令牌已加密保存" } else { "，令牌未改动" } } else { "（尚未填写令牌）" }))
    }
    "ask" => {
      let action = form.get("action").and_then(|v| v.as_str()).unwrap_or("");
      let question = form.get("message").and_then(|v| v.as_str()).unwrap_or("").trim();
      if action == "clear" { let _ = save_history(state, &[]); return ok("已清空对话记录。"); }
      if action == "confirm" { return confirm_pending(state); }
      if action == "cancel" { *PENDING.lock().unwrap() = None; return ok("已取消，未执行任何操作。"); }
      if question.is_empty() { return err("请先输入要让 AI 做的事。"); }
      let history = get_history(state);
      let result = ask(state, question, &history);
      if result.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        return json!({ "ok": false, "message": result["message"].clone(), "actions": [json!({ "id": "clear", "label": "清空对话" })] });
      }
      let answer = result.get("message").and_then(|v| v.as_str()).unwrap_or("").to_string();
      let mut h = history;
      h.push(json!({ "role": "user", "content": question }));
      h.push(json!({ "role": "assistant", "content": answer }));
      let _ = save_history(state, &h);
      let mut actions = pending_labels();
      actions.push(json!({ "id": "clear", "label": "清空对话" }));
      json!({ "ok": true, "message": answer, "actions": actions })
    }
    "clear" => { let _ = save_history(state, &[]); ok("已清空对话记录") }
    "status" => {
      let s = get_settings(state);
      let has = state.get_secret(SECRET_KEY).is_some();
      ok(&format!("接口：{}
模型：{}
令牌：{}", s.base_url, s.model, if has { "已加密保存" } else { "未配置" }))
    }
    _ => err(&format!("未知插件命令: {}", command_id)),
  }
}

pub fn set_plugin_enabled(enabled: bool) {
  *PLUGIN_ENABLED.lock().unwrap() = enabled;
}
