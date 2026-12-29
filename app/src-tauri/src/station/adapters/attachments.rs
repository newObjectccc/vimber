//! Attachment URLs can contain expiring private references. Store them
//! separately. Only names and destination hosts reach the desktop picker.
use super::*;
use url::Url;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Link {
    name: String,
    url: String,
}

fn destination(link: &Link) -> Result<Url, String> {
    let u = Url::parse(&link.url).map_err(|_| msg_invalid())?;
    if !valid(&link.name, 512)
        || !valid(&link.url, 4096)
        || u.scheme() != "https"
        || u.host_str().is_none()
        || !u.username().is_empty()
        || u.password().is_some()
    {
        return Err(crate::language::text("Attachments require filenames and HTTPS links without credentials", "附件需要文件名和无登录信息的 HTTPS 链接").into());
    }
    Ok(u)
}

pub(super) fn prepare(
    source: &Active,
    item: &mut Item,
    links: Vec<Link>,
) -> Result<Option<String>, String> {
    if !source.capabilities.iter().any(|s| s == "attachments")
        || links.len() > 64
        || !matches!(source.input.as_str(), "embedded" | "snapshot")
    {
        return Err(msg_invalid().into());
    }
    if links.is_empty() {
        return Ok(None);
    }
    for link in &links {
        destination(link)?;
    }
    let data = serde_json::to_string(&links).map_err(|_| msg_invalid())?;
    item.attachment_count = Some(links.len() as u8);
    item.attachment_version = digest(&data);
    Ok(Some(data))
}

pub(in crate::station) fn handle(
    core: &Core,
    conn: &Connection,
    b: &Binding,
    id: &str,
    version: &str,
    index: Option<usize>,
) -> Result<Value, String> {
    let home = &core.home;
    let source = extensions::require(home, b)?;
    core.drivers.require_source(home, source.minimum)?;
    require_connected(conn, &source)?;
    let item = db::original(conn, id, Some(version))?;
    if item.source != source.source || !source.capabilities.iter().any(|s| s == "attachments") {
        return Err(msg_mismatch().into());
    }
    let data: String = conn
        .query_row(
            "SELECT data FROM source_links WHERE item=?1 AND version=?2",
            [id, version],
            |r| r.get(0),
        )
        .map_err(|_| crate::language::text("Attachment changed. Refresh to continue.", "附件已变化，请刷新"))?;
    if digest(&data) != item.attachment_version {
        return Err(msg_invalid().into());
    }
    let links: Vec<Link> = serde_json::from_str(&data).map_err(|_| msg_invalid())?;
    source.check(home)?;
    if let Some(i) = index {
        let url = destination(links.get(i).ok_or(msg_invalid())?)?;
        // The dialog submits an index in this exact native revision. The
        // client cannot choose a URL or open anything from a stale dialog.
        source.commit(home, || {
            db::original(conn, id, Some(version))?;
            crate::station::open(url.as_str())?;
            Ok(Value::Null)
        })
    } else {
        let rows = links
            .into_iter()
            .map(|link| {
                let url = destination(&link)?;
                Ok(json!({"name":link.name,"host":url.origin().ascii_serialization()}))
            })
            .collect::<Result<Vec<_>, String>>()?;
        Ok(Value::Array(rows))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_named_https_references_are_allowed() {
        let link = |s: &str| Link {
            name: "说明".into(),
            url: s.into(),
        };
        assert!(destination(&link("https://files.example/demo?q=signed")).is_ok());
        for s in [
            "file:///tmp/doc",
            "javascript:alert(1)",
            "http://files.example",
            "https://user:pass@files.example",
            "/tmp/doc",
            "https://files.example/\nbad",
        ] {
            assert!(destination(&link(s)).is_err());
        }
    }
}
