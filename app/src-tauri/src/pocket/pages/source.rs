//! Two disjoint sources. The HTTP reader is only for a specific static
//! preview server explicitly enabled on this Mac. Never follow redirects,
//! consult proxy settings, forward credentials or resolve a supplied host.
use crate::preview::{html::plain, local_path, read_local};
use std::path::{Path, PathBuf};
use std::time::Duration;
use url::Url;

#[derive(Debug)]
pub(super) struct Loopback {
    pub port: u16,
    host: &'static str,
    path: PathBuf,
    directory: bool,
}

fn site_path(path: &Path) -> bool {
    // A static server started at the project root can serve the same
    // .report/<task>/… as a file link. Keep other hidden paths private.
    plain(path)
        || path
            .strip_prefix(".report")
            .is_ok_and(|p| p.components().next().is_some() && plain(p))
}

pub(super) fn loopback(link: &str) -> Option<Loopback> {
    let target = link.strip_prefix("http://")?.split('#').next()?;
    let (authority, path) = target.split_once('/').unwrap_or((target, ""));
    let (name, number) = authority.rsplit_once(':')?;
    let host = match name {
        "localhost" => "localhost",
        "127.0.0.1" => "127.0.0.1",
        "[::1]" => "[::1]",
        _ => return None,
    };
    let port = number.parse::<u16>().ok()?;
    if port < 1024 || port.to_string() != number || path.contains(['?', '\\']) {
        return None;
    }
    let directory = path.is_empty() || path.ends_with('/');
    let path = local_path(path)?;
    if !site_path(&path)
        || (!directory
            && !path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("htm") || e.eq_ignore_ascii_case("html")))
    {
        return None;
    }
    Some(Loopback {
        host,
        port,
        path,
        directory,
    })
}

pub(super) enum Source {
    File,
    Server { base: Url, agent: ureq::Agent },
}

impl Loopback {
    pub(super) fn open(self, limit: u64) -> Option<(Source, PathBuf, Vec<u8>)> {
        let agent = ureq::config::Config::builder()
            .proxy(None)
            .max_redirects(0)
            .timeout_global(Some(Duration::from_secs(4)))
            .build()
            .new_agent();
        let base = if self.directory {
            self.path.as_path()
        } else {
            self.path.parent()?
        };
        let targets: &[&str] = if self.host == "localhost" {
            &["127.0.0.1", "[::1]"]
        } else {
            std::slice::from_ref(&self.host)
        };
        for host in targets {
            let source = Source::Server {
                base: Url::parse(&format!("http://{host}:{}/", self.port)).ok()?,
                agent: agent.clone(),
            };
            if let Some(bytes) = source.fetch(&self.path, self.directory, "text/html", limit) {
                return Some((source, base.to_owned(), bytes));
            }
        }
        None
    }
}

impl Source {
    fn fetch(&self, path: &Path, directory: bool, mime: &str, limit: u64) -> Option<Vec<u8>> {
        let Self::Server { base, agent } = self else {
            return None;
        };
        let mut url = base.clone();
        if !site_path(path) {
            return None;
        }
        {
            let mut parts = url.path_segments_mut().ok()?;
            for part in path {
                parts.push(part.to_str()?);
            }
            if directory && !path.as_os_str().is_empty() {
                parts.push("");
            }
        }
        let mut response = agent.get(url.as_str()).header("Accept", mime).call().ok()?;
        if response.status() != 200 || !response.body().mime_type()?.eq_ignore_ascii_case(mime) {
            return None;
        }
        response
            .body_mut()
            .with_config()
            .limit(limit)
            .read_to_vec()
            .ok()
    }

    pub(super) fn read(&self, path: &Path, mime: &str, limit: u64) -> Option<Vec<u8>> {
        match self {
            Self::File => read_local(path, limit),
            Self::Server { .. } => self.fetch(path, false, mime, limit),
        }
    }

    pub(super) fn resource(&self, base: &Path, name: &str) -> Option<PathBuf> {
        let name = name.trim().split(['?', '#']).next()?;
        let name = name.strip_prefix("./").unwrap_or(name);
        if name.is_empty() || name.starts_with("//") {
            return None;
        }
        let relative = local_path(name)?;
        if plain(&relative) {
            return Some(base.join(relative));
        }
        if matches!(self, Self::Server { .. }) {
            // Site-relative static assets on the exact same loopback server.
            let relative = relative.strip_prefix("/").ok()?;
            return site_path(relative).then(|| relative.to_owned());
        }
        None
    }
}
