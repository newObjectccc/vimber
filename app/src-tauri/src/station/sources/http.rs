use serde_json::Value;
use std::time::Duration;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
use url::Url;

use super::{FEISHU, LINEAR, OUTLOOK};

/// Every page, including opaque Graph continuation URLs, must have exactly
/// the configured origin. Redirects and arbitrary endpoints aren't supported.
pub(super) struct Client {
    base: Url,
    auth: String,
    http: ureq::Agent,
    graph: bool,
}

pub(super) fn agent(https: bool) -> ureq::Agent {
    ureq::config::Config::builder()
        .max_redirects(0)
        .http_status_as_error(false)
        .https_only(!cfg!(any(test, feature = "e2e")) || https)
        .timeout_global(Some(Duration::from_secs(18)))
        .tls_config(
            TlsConfig::builder()
                .provider(TlsProvider::NativeTls)
                .root_certs(RootCerts::PlatformVerifier)
                .build(),
        )
        .build()
        .new_agent()
}

impl Client {
    pub fn new(source: &str, token: &str) -> Result<Self, String> {
        let base = match source {
            LINEAR => "https://api.linear.app/",
            OUTLOOK => "https://graph.microsoft.com/v1.0/",
            FEISHU => "https://open.feishu.cn/open-apis/",
            _ => return Err(crate::language::text("This source doesn’t support network access", "来源不支持网络访问").into()),
        };
        Self::build(source, token, Url::parse(base).unwrap())
    }

    fn build(source: &str, token: &str, base: Url) -> Result<Self, String> {
        let token = token.trim();
        if token.is_empty() || token.len() > 32768 || token.bytes().any(|b| !b.is_ascii_graphic() && b != b' ') {
            return Err(crate::language::text("Check the access token format", "请检查访问令牌格式").into());
        }
        let auth = if token.starts_with("Bearer ") || (source == LINEAR && token.starts_with("lin_api_")) {
            token.to_string()
        } else {
            format!("Bearer {token}")
        };
        let http = agent(base.scheme() == "https");
        Ok(Self {
            base,
            auth,
            http,
            graph: source == OUTLOOK,
        })
    }

    #[cfg(any(test, feature = "e2e"))]
    pub fn local(source: &str, base: &str) -> Self {
        let u = Url::parse(base).unwrap();
        assert_eq!(u.host_str(), Some("127.0.0.1"));
        Self::build(source, if source == LINEAR { "lin_api_test" } else { "test-token" }, u).unwrap()
    }

    pub fn endpoint(&self, path: &str, params: &[(&str, &str)]) -> Result<String, String> {
        let mut url = self.base.join(path).map_err(|_| crate::language::text("Invalid data source address", "数据源地址无效"))?;
        if url.origin() != self.base.origin()
            || !url.username().is_empty()
            || url.password().is_some()
            || !url.path().starts_with(self.base.path())
            || url.fragment().is_some()
        {
            return Err(crate::language::text("Redirect refused. Previous sync kept.", "拒绝跳转到其他地址，保留上次同步结果").into());
        }
        if !params.is_empty() {
            url.query_pairs_mut().extend_pairs(params);
        }
        Ok(url.to_string())
    }

    fn response(&self, result: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> Result<Value, String> {
        let mut response = result.map_err(|_| crate::language::text("Connection failed or timed out. Check your network and retry.", "连接失败或超时，请检查网络后重试"))?;
        match response.status().as_u16() {
            200..=299 => (),
            401 | 403 => return Err(crate::language::text("Authorization expired or read access missing. Reconnect the data source.", "授权失效或缺少只读权限，请重新连接数据源").into()),
            404 => return Err(crate::language::text("Original task or folder removed or inaccessible", "原任务或文件夹已移除或无权访问").into()),
            410 => return Err(crate::language::text("Sync cursor expired. Choose a full sync.", "同步游标已过期，请选择全量同步").into()),
            429 => return Err(crate::language::text("Source rate limit reached. Try again later.", "来源暂时限流，请稍后重试").into()),
            300..=399 => return Err(crate::language::text("Source redirect blocked", "已阻止数据源重定向").into()),
            code => return Err(crate::tr_format!("Source request failed (HTTP {code}). Previous results kept.", "来源请求失败（HTTP {code}），已保留上次结果")),
        }
        response
            .body_mut()
            .with_config()
            .limit(8 * 1024 * 1024)
            .read_json()
            .map_err(|_| crate::language::text("Source response too large or invalid", "来源响应过大或格式无效").into())
    }

    pub fn get(&self, path: &str, params: &[(&str, &str)]) -> Result<Value, String> {
        let mut req = self
            .http
            .get(self.endpoint(path, params)?)
            .header("Authorization", &self.auth)
            .header("Accept", "application/json");
        if self.graph {
            req = req.header("Prefer", "IdType=\"ImmutableId\", odata.maxpagesize=100");
        }
        self.response(req.call())
    }

    pub fn graphql(&self, query: &str, variables: Value) -> Result<Value, String> {
        let value = self.response(
            self.http
                .post(self.endpoint("graphql", &[])?)
                .header("Authorization", &self.auth)
                .send_json(serde_json::json!({"query":query,"variables":variables})),
        )?;
        if value["errors"].as_array().is_some_and(|v| !v.is_empty()) || !value["data"].is_object() {
            return Err(crate::language::text("Linear returned an error. Check authorization scope and organization access.", "Linear 返回了错误，请检查授权范围和组织访问权限").into());
        }
        Ok(value["data"].clone())
    }

    pub fn feishu(&self, path: &str, params: &[(&str, &str)]) -> Result<Value, String> {
        let v = self.get(path, params)?;
        if v["code"] != 0 || !v["data"].is_object() {
            let code = v["code"].as_i64().unwrap_or(-1);
            return Err(crate::tr_format!("Feishu returned error {code}. Check the user token and task read permissions.", "飞书返回错误 {code}，请检查用户令牌与任务读取权限"));
        }
        Ok(v["data"].clone())
    }
}
