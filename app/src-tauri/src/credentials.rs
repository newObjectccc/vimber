//! Keep the same per-profile service/account boundaries on both desktops.
//! Never put secrets in process arguments, logs, the canvas DB or a fallback file.
#[derive(Debug, PartialEq)]
pub enum Error {
    Missing,
    Unavailable,
}

#[cfg(target_os = "macos")]
mod store {
    use super::Error;
    use security_framework::passwords;

    fn classify(error: security_framework::base::Error) -> Error {
        if error.code() == -25300 { Error::Missing } else { Error::Unavailable }
    }

    pub fn read(service: &str, account: &str) -> Result<Vec<u8>, Error> {
        passwords::get_generic_password(service, account).map_err(classify)
    }
    pub fn write(service: &str, account: &str, value: &[u8]) -> Result<(), Error> {
        passwords::set_generic_password(service, account, value).map_err(classify)
    }
    pub fn delete(service: &str, account: &str) -> Result<(), Error> {
        passwords::delete_generic_password(service, account).map_err(classify)
    }
}

#[cfg(target_os = "linux")]
mod store {
    use super::Error;
    use std::io::Write;
    use std::process::{Command, Stdio};

    fn run(verb: &str, service: &str, account: &str, value: Option<&[u8]>) -> Result<Vec<u8>, Error> {
        // Bound a locked/unresponsive desktop keyring. libsecret distinguishes
        // "no such item" (1, no diagnostic) from a failed D-Bus request.
        let mut cmd = Command::new("/usr/bin/timeout");
        cmd.args(["-k", "2s", "30s", "/usr/bin/secret-tool", verb]);
        if value.is_some() {
            cmd.arg("--label=Vimber");
        }
        let mut child = cmd.args(["service", service, "account", account])
            .stdin(if value.is_some() { Stdio::piped() } else { Stdio::null() })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn().map_err(|_| Error::Unavailable)?;
        let written = match value {
            Some(bytes) => child.stdin.take().unwrap().write_all(bytes),
            None => Ok(()),
        };
        let out = child.wait_with_output().map_err(|_| Error::Unavailable)?;
        written.map_err(|_| Error::Unavailable)?;
        if out.status.success() {
            Ok(out.stdout)
        } else if value.is_none() && out.status.code() == Some(1) && out.stderr.is_empty() {
            Err(Error::Missing)
        } else {
            Err(Error::Unavailable)
        }
    }

    pub fn read(service: &str, account: &str) -> Result<Vec<u8>, Error> {
        run("lookup", service, account, None)
    }
    pub fn write(service: &str, account: &str, value: &[u8]) -> Result<(), Error> {
        if value.contains(&0) { return Err(Error::Unavailable); }
        run("store", service, account, Some(value)).map(|_| ())
    }
    pub fn delete(service: &str, account: &str) -> Result<(), Error> {
        run("clear", service, account, None).map(|_| ())
    }
}

pub use store::{delete, read, write};

#[cfg(all(target_os = "linux", test))]
#[test]
#[ignore = "requires a disposable Secret Service session"]
fn linux_keyring_roundtrip() {
    assert_eq!(std::env::var("VC_ISOLATED_KEYRING").as_deref(), Ok("1"));
    let service = format!("dev.vimber.test.{}", uuid::Uuid::new_v4());
    assert_eq!(read(&service, "demo"), Err(Error::Missing));
    write(&service, "demo", "临时\ncredential".as_bytes()).unwrap();
    assert_eq!(read(&service, "demo").unwrap(), "临时\ncredential".as_bytes());
    assert_eq!(read(&service, "other"), Err(Error::Missing));
    write(&service, "demo", b"updated").unwrap();
    assert_eq!(read(&service, "demo").unwrap(), b"updated");
    delete(&service, "demo").unwrap();
    assert_eq!(read(&service, "demo"), Err(Error::Missing));
}

#[cfg(target_os = "linux")]
pub fn locked() -> &'static str {
    crate::language::text(
        "Unlock your desktop keyring and check that Secret Service and secret-tool are available.",
        "请解锁桌面密钥环，并检查 Secret Service 和 secret-tool 是否可用。",
    )
}
