//! Read-only HTML. Discover relative images on the Mac, then stream them in
//! document order. The device cannot name, add or change a resource.
use super::Source;
use super::{changed, text, unavailable};
use dom_query::Document as Html;
use imagesize::ImageType;
use regex::Regex;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

const MIB: usize = 1024 * 1024;
const MAX_IMAGES: usize = 64;
pub(super) const MAX_PICTURE: usize = 48 * MIB;
const IMAGE_BUDGET: usize = 64 * MIB;
const MAX_DOCUMENT: usize = 36 * MIB; // allow for added markup and CSS

pub(super) struct Document {
    pub bytes: Vec<u8>,
    pub mime: &'static str,
    pub assets: Vec<(PathBuf, &'static str)>,
    pub partial: bool,
    pub original_size: Option<usize>,
    remaining: usize,
    source: Source,
}

fn image(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    }
}

fn valid_picture(mime: &str, data: &[u8]) -> bool {
    if mime == "image/svg+xml" {
        return data.len() <= 2 * MIB
            && std::str::from_utf8(data).is_ok_and(|s| s.contains("<svg"));
    }
    matches!(
        (imagesize::image_type(data), mime),
        (Ok(ImageType::Png), "image/png")
            | (Ok(ImageType::Jpeg), "image/jpeg")
            | (Ok(ImageType::Gif), "image/gif")
            | (Ok(ImageType::Webp), "image/webp")
    ) && imagesize::blob_size(data).is_ok_and(|s| {
        (1..=16384).contains(&s.width)
            && (1..=16384).contains(&s.height)
            && s.width * s.height <= 50_000_000
    })
}

impl Document {
    // A standalone image uses the same ordered stream, with a single binary
    // part. It must never be interpreted as HTML or as an active SVG document.
    pub(super) fn picture(bytes: Vec<u8>, mime: &'static str) -> Option<Self> {
        if bytes.len() > MAX_PICTURE || mime == "image/svg+xml" || !valid_picture(mime, &bytes) {
            return None;
        }
        Some(Self {
            bytes,
            mime,
            assets: Vec::new(),
            partial: false,
            original_size: None,
            remaining: 0,
            source: Source::File,
        })
    }

    fn register(&mut self, base: &Path, name: &str) -> Option<usize> {
        let path = self.source.resource(base, name)?;
        let mime = image(&path)?;
        if let Some(i) = self.assets.iter().position(|(p, _)| p == &path) {
            return Some(i + 1);
        }
        if self.assets.len() >= MAX_IMAGES {
            self.partial = true;
            return None;
        }
        self.assets.push((path, mime));
        Some(self.assets.len())
    }

    pub fn load(&mut self, i: usize) -> Result<(), &'static str> {
        let (path, mime) = self.assets.get(i).ok_or_else(changed)?;
        self.mime = mime;
        let data = (self.remaining > 0)
            .then(|| {
                self.source
                    .read(path, mime, self.remaining.min(MAX_PICTURE) as u64)
            })
            .flatten()
            .unwrap_or_default();
        self.remaining -= data.len();
        // A missing, changed or oversized image need not hide the report.
        self.bytes = if valid_picture(mime, &data) {
            data
        } else {
            Vec::new()
        };
        self.partial |= self.bytes.is_empty();
        Ok(())
    }

    fn css(&mut self, base: &Path, css: &str) -> String {
        static URL: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r#"(?i)url\(\s*["']?([^"'()\r\n]+?)["']?\s*\)"#).unwrap());
        URL.replace_all(css, |c: &regex::Captures<'_>| {
            if c[1].starts_with('#') || c[1].starts_with("data:image/") {
                return c[0].to_string();
            }
            match self.register(base, &c[1]) {
                Some(i) => format!("var(--vimber-image-{i}, none)"),
                None => "none".into(),
            }
        })
        .into_owned()
    }
}

fn too_large() -> &'static str {
    text(
        "HTML is too large for Pocket. Open it on your Mac.",
        "HTML 超过手机预览大小限制，请在 Mac 上查看。",
    )
}

pub(super) fn build(origin: Source, root: &Path, bytes: &[u8]) -> Result<Document, &'static str> {
    let source = std::str::from_utf8(bytes).map_err(|_| unavailable())?;
    if source.trim().is_empty() {
        return Err(unavailable());
    }
    // A multi-megabyte report often contains a few large data URLs. Bound
    // dense markup separately before constructing the much larger DOM.
    if source.bytes().filter(|b| *b == b'<').take(300_001).count() > 300_000 {
        return Err(too_large());
    }
    let dom = Html::from(source);
    let mut page = Document {
        bytes: vec![],
        mime: "text/html",
        assets: vec![],
        partial: false,
        original_size: None,
        remaining: IMAGE_BUDGET,
        source: origin,
    };
    // Remove active elements and navigation before serialization. Pocket also
    // enforces a scriptless sandbox and an independent deny-by-default CSP.
    dom.select("script,iframe,object,embed,applet,base,meta,frame,frameset,portal,template,noscript,audio,video,source,track,animate,set,animateMotion,animateTransform,foreignObject,textarea,select,input").remove();
    dom.select("form").rename("div");
    // Buttons in reports often contain labels or counts worth keeping.
    dom.select("button").set_attr("disabled", "");
    let mut css_left = MIB;
    let mut sheets = 0;
    let started = std::time::Instant::now();
    for node in dom.select("*").nodes() {
        let tag = node.node_name().unwrap_or_default();
        for attr in node.attrs() {
            let name: &str = attr.name.local.as_ref();
            if name.starts_with("on")
                || name.starts_with("data-vimber-")
                || matches!(
                    name,
                    "srcdoc"
                        | "srcset"
                        | "action"
                        | "formaction"
                        | "ping"
                        | "target"
                        | "download"
                        | "background"
                        | "autofocus"
                        | "contenteditable"
                        | "poster"
                        | "nonce"
                )
            {
                node.remove_attr(name);
            }
        }
        if tag.as_ref() == "link" {
            let sheet = node
                .attr("rel")
                .is_some_and(|s| s.eq_ignore_ascii_case("stylesheet"));
            let file = node
                .attr("href")
                .and_then(|link| page.source.resource(root, &link))
                .filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("css")));
            if let (true, Some(file)) = (sheet, file) {
                sheets += 1;
                if let Some(css) = (sheets <= 16 && started.elapsed().as_secs() < 6)
                    .then(|| page.source.read(&file, "text/css", css_left as u64))
                    .flatten()
                    .and_then(|v| String::from_utf8(v).ok())
                {
                    css_left -= css.len();
                    node.rename("style");
                    node.remove_all_attrs();
                    // An external file can contain literal closing style tags.
                    node.set_text(
                        page.css(file.parent().unwrap_or(root), &css)
                            .replace('<', "\\3c "),
                    );
                    continue;
                }
            }
            page.partial |= sheet;
            node.remove_from_parent();
            continue;
        }
        if tag.as_ref() == "style" {
            node.set_text(page.css(root, &node.text()).replace('<', "\\3c "));
        }
        if let Some(style) = node.attr("style") {
            node.set_attr("style", &page.css(root, &style));
        }
        if let Some(src) = node.attr("src") {
            if tag.as_ref() == "img" && src.starts_with("data:image/") {
                continue;
            }
            node.remove_attr("src");
            if tag.as_ref() == "img" {
                if let Some(i) = page.register(root, &src) {
                    node.set_attr("data-vimber-image", &i.to_string());
                } else {
                    page.partial = true;
                }
            }
        }
        if let Some(href) = node.attr("href") {
            if tag.as_ref() == "a" && href.starts_with('#') {
                node.set_attr("data-vimber-anchor", &href);
            } else if tag.as_ref() == "a" {
                if let Some(i) = page.register(root, &href) {
                    node.set_attr("data-vimber-photo", &i.to_string());
                }
            }
            if tag.as_ref() == "a" || !href.starts_with('#') {
                node.remove_attr("href");
            }
        }
    }
    let html = dom.html();
    if html.len() > MAX_DOCUMENT {
        return Err(too_large());
    }
    page.bytes = html.as_bytes().to_vec();
    Ok(page)
}
