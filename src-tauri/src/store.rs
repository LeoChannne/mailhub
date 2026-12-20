use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use base64::Engine;
use windows::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB};
extern "system" {
    fn LocalFree(hmem: *mut core::ffi::c_void) -> *mut core::ffi::c_void;
}

#[derive(serde::Serialize, serde::Deserialize, Default)]
struct PersistedFile {
    #[serde(default = "default_version")]
    version: u8,
    #[serde(default)]
    accounts: Vec<Value>,
    #[serde(default)]
    secrets: HashMap<String, String>,
    #[serde(default)]
    tokens: HashMap<String, String>,
}
fn default_version() -> u8 { 1 }

/// 应用共享状态：账户与加密凭据内存缓存，落盘为 accounts.json。
pub struct AppState {
    pub accounts: Mutex<Vec<Value>>,
    secrets: Mutex<HashMap<String, String>>,
    tokens: Mutex<HashMap<String, String>>,
    file: PathBuf,
}

fn dpapi_encrypt(plain: &str) -> Result<String, String> {
    let mut input = CRYPT_INTEGER_BLOB { cbData: plain.len() as u32, pbData: plain.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    unsafe {
        CryptProtectData(&input, windows::core::PCWSTR::null(), None, None, None, 0, &mut output)
            .map_err(|e| format!("DPAPI 加密失败: {}", e))?;
        if output.pbData.is_null() { return Err("DPAPI 加密返回空数据".into()); }
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData as *mut core::ffi::c_void);
        Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
    }
}

fn dpapi_decrypt(cipher: &str) -> Result<String, String> {
    let raw = base64::engine::general_purpose::STANDARD.decode(cipher)
        .map_err(|e| format!("凭据格式错误: {}", e))?;
    let mut input = CRYPT_INTEGER_BLOB { cbData: raw.len() as u32, pbData: raw.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    unsafe {
        CryptUnprotectData(&input, None, None, None, None, 0, &mut output)
            .map_err(|e| format!("DPAPI 解密失败: {}", e))?;
        if output.pbData.is_null() { return Err("DPAPI 解密返回空数据".into()); }
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData as *mut core::ffi::c_void);
        String::from_utf8(bytes).map_err(|e| format!("凭据内容无效: {}", e))
    }
}

impl AppState {
    pub fn new() -> Self {
        let dir = dirs::data_dir().unwrap_or_else(|| PathBuf::from(".")).join("MailHub");
        let file = dir.join("accounts-rust.json");
        let persisted: PersistedFile = match fs::read_to_string(&file) {
            Ok(text) => serde_json::from_str(&text).unwrap_or_else(|_| {
                let backup = file.with_extension(format!("corrupt-{}", chrono::Local::now().format("%Y%m%d%H%M%S")));
                let _ = fs::copy(&file, &backup);
                PersistedFile::default()
            }),
            Err(_) => PersistedFile::default(),
        };
        Self {
            accounts: Mutex::new(persisted.accounts),
            secrets: Mutex::new(persisted.secrets),
            tokens: Mutex::new(persisted.tokens),
            file,
        }
    }

    fn persist(&self) -> Result<(), String> {
        let data = PersistedFile {
            version: 1,
            accounts: self.accounts.lock().unwrap().clone(),
            secrets: self.secrets.lock().unwrap().clone(),
            tokens: self.tokens.lock().unwrap().clone(),
        };
        if let Some(parent) = self.file.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
        let tmp = self.file.with_extension("tmp");
        fs::write(&tmp, serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &self.file).map_err(|e| e.to_string())
    }

    pub fn get_account(&self, id: &str) -> Option<Value> {
        self.accounts.lock().unwrap().iter().find(|a| a.get("id").and_then(|v| v.as_str()) == Some(id)).cloned()
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        self.accounts.lock().unwrap().retain(|a| a.get("id").and_then(|v| v.as_str()) != Some(id));
        self.secrets.lock().unwrap().remove(id);
        self.tokens.lock().unwrap().remove(id);
        self.persist()
    }

    pub fn add(&self, input: Value) -> Result<Value, String> {
        let email = input.get("email").and_then(|v| v.as_str()).unwrap_or("").trim().to_lowercase();
        if email.is_empty() { return Err("邮箱地址不能为空".into()); }
        let mut list = self.accounts.lock().unwrap();
        if list.iter().any(|a| a.get("email").and_then(|v| v.as_str()) == Some(email.as_str())) {
            return Err(format!("账号 {} 已经添加过了", email));
        }
        let oauth = input.get("authType").and_then(|v| v.as_str()) == Some("oauth2");
        let created = chrono::Utc::now().timestamp_millis();
        let mut acc = input.clone();
        acc["id"] = json!(format!("{}-{:x}", created, created ^ (list.len() as i64)));
        acc["email"] = json!(email);
        if oauth {
            let refresh = input.get("refreshToken").and_then(|v| v.as_str()).unwrap_or("");
            if refresh.is_empty() { return Err("OAuth 账号需要先完成授权".into()); }
        } else {
            let password = input.get("password").and_then(|v| v.as_str()).unwrap_or("");
            if password.is_empty() { return Err("请填写授权码或应用密码".into()); }
        }
        let id = acc.get("id").and_then(|v| v.as_str()).unwrap().to_string();
        let cipher = if oauth {
            let mut tok = json!({
                "clientId": input.get("clientId").and_then(|v| v.as_str()).unwrap_or(""),
                "refreshToken": input.get("refreshToken").and_then(|v| v.as_str()).unwrap_or(""),
                "vendor": input.get("oauthVendor").and_then(|v| v.as_str()).unwrap_or("microsoft"),
            });
            if let Some(s) = input.get("clientSecret").and_then(|v| v.as_str()) { tok["clientSecret"] = json!(s); }
            dpapi_encrypt(&tok.to_string())?
        } else {
            dpapi_encrypt(input.get("password").and_then(|v| v.as_str()).unwrap_or(""))?
        };
        let cloned = acc.clone();
        list.push(acc);
        drop(list);
        if oauth { self.tokens.lock().unwrap().insert(id, cipher); }
        else { self.secrets.lock().unwrap().insert(id, cipher); }
        self.persist()?;
        Ok(cloned)
    }

    pub fn get_secret(&self, key: &str) -> Option<String> {
        let cipher = self.secrets.lock().unwrap().get(key).cloned()?;
        dpapi_decrypt(&cipher).ok()
    }

    pub fn set_secret(&self, key: &str, value: &str) -> Result<(), String> {
        let cipher = dpapi_encrypt(value)?;
        self.secrets.lock().unwrap().insert(key.to_string(), cipher);
        self.persist()
    }

    pub fn get_password(&self, id: &str) -> Result<String, String> {
        let a = self.get_account(id).ok_or_else(|| "账号不存在".to_string())?;
        if a.get("authType").and_then(|v| v.as_str()) == Some("oauth2") {
            return Err("该账号使用 OAuth 授权，不需要密码".into());
        }
        let cipher = self.secrets.lock().unwrap().get(id).cloned().ok_or_else(|| "缺少已保存的密码".to_string())?;
        dpapi_decrypt(&cipher)
    }

    pub fn get_oauth(&self, id: &str) -> Result<Value, String> {
        let cipher = self.tokens.lock().unwrap().get(id).cloned().ok_or_else(|| "缺少已保存的 OAuth 凭据".to_string())?;
        let text = dpapi_decrypt(&cipher)?;
        serde_json::from_str(&text).map_err(|e| format!("OAuth 凭据格式错误: {}", e))
    }

    pub fn save_oauth(&self, id: &str, token: &Value) -> Result<(), String> {
        let cipher = dpapi_encrypt(&token.to_string())?;
        self.tokens.lock().unwrap().insert(id.to_string(), cipher);
        self.persist()
    }
}

impl Default for AppState { fn default() -> Self { Self::new() } }
