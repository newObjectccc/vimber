//! Discovery never executes a release. A candidate must pass both the pinned
//! driver signature and the frontend's registry/shortcut checks before review.
use super::*;
use std::time::Duration;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
use url::Url;

pub(super) fn settings(db: &Connection, id: &str) -> Result<Value, String> {
    db.query_row("SELECT repo,automatic,pinned,substr(previous,1,?2),substr(queued,1,?2) FROM driver_updates WHERE id=?1",
        params![id,(LIMIT+1) as i64],|r| Ok(json!({
            "repo": r.get::<_,String>(0)?, "automatic":r.get::<_,bool>(1)?, "pinned": r.get::<_,bool>(2)?,
            "previous":r.get::<_,Option<String>>(3)?, "queued":r.get::<_,Option<String>>(4)?
        }))).optional().map(|v|v.unwrap_or_else(||json!({"repo":"","automatic":true,"pinned":false}))).map_err(sql)
}

pub(super) fn current(
    choice: &Choice,
    dir: &Path,
    id: &str,
    publisher: &Publisher,
) -> Option<String> {
    if choice.removed {
        return None;
    }
    match &choice.content {
        Some(raw) => verify(id, publisher, raw).ok().map(|_| raw.clone()),
        None => bundled(dir, id, publisher).ok().flatten(),
    }
}

fn valid_repo(repo: &str) -> bool {
    let Some((owner, name)) = repo.split_once('/') else {
        return false;
    };
    !owner.is_empty()
        && owner.len() <= 39
        && !name.is_empty()
        && name.len() <= 100
        && owner
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        && !matches!(name, "." | "..")
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.'))
}

#[allow(clippy::too_many_arguments)]
pub(super) fn configure(
    db: &mut Connection,
    dir: &Path,
    trust: &Publishers,
    id: &str,
    expected: Option<String>,
    repo: &str,
    automatic: bool,
    pinned: bool,
) -> Result<Value, String> {
    let publisher = trust.get(id).ok_or(crate::language::text("Unknown official plugin", "未知官方插件"))?;
    let repo = repo.trim().trim_end_matches('/').trim_end_matches(".git");
    let repo = repo.strip_prefix("https://github.com/").unwrap_or(repo);
    if !repo.is_empty() && !valid_repo(repo) {
        return Err(crate::language::text("Enter the GitHub owner/repository or leave blank for the local update folder", "请填写 GitHub 的 作者/仓库，或留空使用本机更新目录").into());
    }
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(sql)?;
    let old = choice(&tx, id)?;
    if old.revision != expected {
        return Err(msg_changed().into());
    }
    let raw = current(&old, dir, id, publisher).ok_or(msg_changed())?;
    let revision = Uuid::new_v4().to_string();
    // A pinned bundled release must survive a subsequent app upgrade.
    let content = if pinned { Some(raw) } else { old.content };
    tx.execute(
        "INSERT OR REPLACE INTO drivers(id,revision,removed,content) VALUES(?1,?2,0,?3)",
        params![id, revision, content],
    )
    .map_err(sql)?;
    tx.execute("INSERT INTO driver_updates(id,repo,automatic,pinned) VALUES(?1,?2,?3,?4)
        ON CONFLICT(id) DO UPDATE SET repo=excluded.repo,automatic=excluded.automatic,pinned=excluded.pinned,queued=NULL",
        params![id,repo,automatic,pinned]).map_err(sql)?;
    tx.commit().map_err(sql)?;
    Ok(json!({"revision":revision}))
}

type Version = [u32; 3];
fn version(text: &str) -> Option<Version> {
    let mut it = text.split('.');
    let mut result = [0; 3];
    for part in &mut result {
        let s = it.next()?;
        if s.len() > 6
            || s.len() > 1 && s.starts_with('0')
            || !s.bytes().all(|c| c.is_ascii_digit())
        {
            return None;
        }
        *part = s.parse().ok()?;
    }
    it.next().is_none().then_some(result)
}

pub(super) fn package_version(raw: &str) -> Result<Version, String> {
    let env: Envelope = serde_json::from_str(raw).map_err(|_| msg_bad_signature())?;
    let pack: Value = serde_json::from_str(&env.payload).map_err(|_| msg_bad_signature())?;
    pack["version"]
        .as_str()
        .and_then(version)
        .ok_or_else(|| crate::language::text("Invalid update package version", "升级包版本无效").into())
}

pub(super) fn queue(
    db: &mut Connection,
    dir: &Path,
    trust: &Publishers,
    id: &str,
    expected: Option<String>,
    content: Option<String>,
) -> Result<Value, String> {
    let publisher = trust.get(id).ok_or(crate::language::text("Unknown official plugin", "未知官方插件"))?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(sql)?;
    let old = choice(&tx, id)?;
    if old.revision != expected || settings(&tx, id)?["pinned"] == true {
        return Err(msg_changed().into());
    }
    if let Some(raw) = &content {
        verify(id, publisher, raw)?;
        let installed = current(&old, dir, id, publisher).ok_or(msg_changed())?;
        if package_version(raw)? <= package_version(&installed)? {
            return Err(crate::language::text("Only newer versions can be queued", "只能延后安装更高的版本").into());
        }
    }
    tx.execute(
        "INSERT INTO driver_updates(id,queued) VALUES(?1,?2)
                ON CONFLICT(id) DO UPDATE SET queued=excluded.queued",
        params![id, content],
    )
    .map_err(sql)?;
    tx.commit().map_err(sql)?;
    Ok(Value::Null)
}

fn safe_asset(url: &str) -> bool {
    Url::parse(url).is_ok_and(|u| {
        u.scheme() == "https"
            && u.port().is_none()
            && u.username().is_empty()
            && u.password().is_none()
            && matches!(
                u.host_str(),
                Some(
                    "release-assets.githubusercontent.com"
                        | "objects.githubusercontent.com"
                        | "github-releases.githubusercontent.com"
                )
            )
    })
}

pub(super) fn get(url: &str, asset: bool) -> Result<String, String> {
    let client = ureq::config::Config::builder()
        .max_redirects(0)
        .https_only(true)
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(18)))
        .tls_config(
            TlsConfig::builder()
                .provider(TlsProvider::NativeTls)
                .root_certs(RootCerts::PlatformVerifier)
                .build(),
        )
        .build()
        .new_agent();
    let call = |target: &str| {
        client
            .get(target)
            .header("User-Agent", "Vimber-Release-Checker")
            .header(
                "Accept",
                if asset {
                    "application/octet-stream"
                } else {
                    "application/vnd.github+json"
                },
            )
            .call()
            .map_err(|_| crate::language::text("Can’t connect to GitHub. Check your network and retry.", "无法连接 GitHub，请检查网络后重试"))
    };
    let mut response = call(url)?;
    if asset && response.status().as_u16() == 302 {
        let location = response
            .headers()
            .get("Location")
            .and_then(|h| h.to_str().ok())
            .filter(|s| safe_asset(s))
            .ok_or(crate::language::text("Unknown download URL blocked", "已拦截未知的下载地址"))?;
        response = call(location)?;
    }
    match response.status().as_u16() {
        200 => response
            .body_mut()
            .with_config()
            .limit(LIMIT as u64)
            .read_to_string()
            .map_err(|_| crate::language::text("Download failed or file too large", "下载失败或文件过大").into()),
        403 | 429 => Err(crate::language::text("GitHub rate limit or access denied. Try again later.", "GitHub 限流或拒绝访问，请稍后再试").into()),
        404 => Err(crate::language::text("No public stable release found. Check the update source.", "未找到公开的稳定发行版。请检查更新源。").into()),
        _ => Err(crate::language::text("Unexpected GitHub response. Current version kept.", "GitHub 返回异常，当前版本保持不变").into()),
    }
}

// Ignore URLs from manifests and release descriptions. Build the endpoint
// ourselves from a validated repository and GitHub's numeric asset id.
fn github(
    repo: &str,
    id: &str,
    installed: Version,
    fetch: impl Fn(&str, bool) -> Result<String, String>,
) -> Result<Option<String>, String> {
    if !valid_repo(repo) {
        return Err(crate::language::text("Invalid update source", "更新源无效").into());
    }
    let base = format!("https://api.github.com/repos/{repo}/releases");
    let meta: Value = serde_json::from_str(&fetch(&format!("{base}/latest"), false)?)
        .map_err(|_| crate::language::text("Invalid release details", "发行信息无效"))?;
    let tag = meta["tag_name"].as_str().ok_or(crate::language::text("Missing release version", "缺少发行版本"))?;
    let label = tag.strip_prefix('v').unwrap_or(tag);
    let release = version(label).ok_or(crate::language::text("Use a release tag such as v1.2.3", "发行标签应使用 v1.2.3 格式"))?;
    if meta["draft"] != false || meta["prerelease"] != false {
        return Err(crate::language::text("Only stable releases are supported", "仅支持正式发行版").into());
    }
    if release <= installed {
        return Ok(None);
    }
    let asset = meta["assets"]
        .as_array()
        .and_then(|a| {
            a.iter().find(|v| {
                v["name"] == format!("{id}-{label}.vimber") || v["name"] == format!("{id}.vimber")
            })
        })
        .ok_or(crate::language::text("No matching .vimber file in the release", "发行版中没有匹配的 .vimber 文件"))?;
    let key = asset["id"].as_u64().ok_or(crate::language::text("Incomplete release file details", "发行文件信息不完整"))?;
    if !asset["size"]
        .as_u64()
        .is_some_and(|n| n > 0 && n <= LIMIT as u64)
    {
        return Err(crate::language::text("Release package empty or too large", "发行包过大或为空").into());
    }
    let raw = fetch(&format!("{base}/assets/{key}"), true)?;
    if package_version(&raw)? != release {
        return Err(crate::language::text("Plugin version doesn’t match the release tag", "插件版本与发行标签不一致").into());
    }
    Ok(Some(raw))
}

// An explicit, one-time fetch from a pinned publisher. Returning verified
// bytes for review does not install code or enable network checks.
pub(super) fn fetch_official(
    trust: &Publishers,
    id: &str,
    fetch: impl Fn(&str, bool) -> Result<String, String>,
) -> Result<Value, String> {
    let publisher = trust.get(id).ok_or(crate::language::text("Unknown official plugin", "未知官方插件"))?;
    let raw = github(&publisher.repository, id, [0; 3], fetch)?
        .ok_or(crate::language::text("No stable version available", "暂时没有可用的正式版本"))?;
    verify(id, publisher, &raw)?;
    Ok(Value::String(raw))
}

fn local(home: &Path, id: &str) -> Result<Option<String>, String> {
    let dir = home.join("plugin-updates");
    if !dir.try_exists().map_err(|_| crate::language::text("Can’t check local update folder", "无法检查本机更新目录"))? {
        return Ok(None);
    }
    if !dir.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        return Err(crate::language::text("Invalid local update folder", "本机更新目录无效").into());
    }
    let prefix = format!("{id}-");
    let files = std::fs::read_dir(&dir).map_err(|_| crate::language::text("Can’t read local update folder", "无法读取本机更新目录"))?;
    let latest = files
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let v = version(name.strip_prefix(&prefix)?.strip_suffix(".vimber")?)?;
            Some((v, entry.path()))
        })
        .max_by_key(|(v, _)| *v);
    let path = dir.join(format!("{id}.vimber"));
    let mut best = if path.try_exists().map_err(|_| crate::language::text("Can’t check local update package", "无法检查本机更新包"))? {
        Some(read(&path, LIMIT as u64)?)
    } else {
        None
    };
    if let Some((v, file)) = latest {
        if best
            .as_ref()
            .map(|s| package_version(s))
            .transpose()?
            .is_none_or(|prior| v > prior)
        {
            let raw = read(&file, LIMIT as u64)?;
            if package_version(&raw)? != v {
                return Err(crate::language::text("Local package version doesn’t match the filename", "本机更新包版本与文件名不一致").into());
            }
            best = Some(raw)
        }
    }
    Ok(best)
}

pub(super) fn check(
    home: &Path,
    dir: &Path,
    trust: &Publishers,
    id: &str,
    expected: Option<String>,
) -> Result<Value, String> {
    let publisher = trust.get(id).ok_or(crate::language::text("Unknown official plugin", "未知官方插件"))?;
    let conn = open(home)?;
    let row = choice(&conn, id)?;
    if row.revision != expected {
        return Err(msg_changed().into());
    }
    let opts = settings(&conn, id)?;
    if opts["pinned"] == true || opts["queued"].is_string() {
        return Ok(Value::Null);
    }
    let installed = package_version(&current(&row, dir, id, publisher).ok_or(msg_changed())?)?;
    let mut max = installed;
    let mut result = Value::Null;
    let mut warnings = Vec::new();
    let mut offer = |candidate: Result<Option<String>, String>, source: &str| {
        let raw = match candidate {
            Ok(Some(raw)) => raw,
            Ok(None) => return,
            Err(e) => {
                warnings.push(e);
                return;
            }
        };
        if let Err(e) = verify(id, publisher, &raw) {
            warnings.push(e);
            return;
        }
        if let Ok(v) = package_version(&raw) {
            if v > max {
                max = v;
                result = json!({"content":raw,"source":source});
            }
        }
    };
    let repo = opts["repo"].as_str().unwrap_or_default();
    offer(bundled(dir, id, publisher), crate::language::text("Bundled with Vimber", "Vimber 随附版"));
    offer(local(home, id), crate::language::text("Local update folder", "本机更新目录"));
    if !repo.is_empty() {
        offer(github(repo, id, installed, get), repo);
    }
    if choice(&conn, id)?.revision != expected {
        return Err(msg_changed().into());
    }
    Ok(json!({"offer":result,"warnings":warnings}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restrict_sources_and_assets() {
        assert!(valid_repo("org/driver-release"));
        for bad in [
            "owner/../k",
            "../evil",
            "x/..",
            "foo/s/s",
            "https://github.com/org/repo",
            "x/y?ref=1",
            "x/%2f",
        ] {
            assert!(!valid_repo(bad))
        }
        assert!(safe_asset(
            "https://release-assets.githubusercontent.com/foo?sig=abc"
        ));
        for bad in [
            "https://github.com/x",
            "https://evil.test/",
            "http://objects.githubusercontent.com/x",
            "https://objects.githubusercontent.com.unsafe.test/",
            "https://u@objects.githubusercontent.com/",
        ] {
            assert!(!safe_asset(bad))
        }
    }
    #[test]
    fn stable_release_requires_matching_asset_and_tag() {
        let meta = json!({"tag_name":"v1.10.0","draft":false,"prerelease":false,"assets":[
            {"id":22,"size":456,"name":"work-station-1.10.0.vimber","url":"https://ignored.example"}]});
        let result=github("user/station","work-station",[1,2,1],|url,asset|{
            if !asset {assert!(url.ends_with("/releases/latest"));return Ok(meta.to_string())}
            assert_eq!(url,"https://api.github.com/repos/user/station/releases/assets/22");
            Ok(json!({"payload":json!({"version":"1.10.0"}).to_string(),"signature":"","format":"vimber-driver/1"}).to_string())
        }).unwrap();
        assert!(result.is_some());
        assert!(
            github("user/station", "work-station", [1, 10, 0], |_, asset| {
                assert!(!asset);
                Ok(meta.to_string())
            })
            .unwrap()
            .is_none()
        );
        assert!(
            github("user/station", "work-station", [1, 2, 0], |_, asset| Ok(
                if asset {
                    String::new()
                } else {
                    meta.to_string()
                }
            ))
            .is_err()
        );
    }
}
