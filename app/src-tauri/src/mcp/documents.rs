//! Only the desktop's approval path calls these commands. A batch may create
//! new documents, but replaces existing text only as a separate, guarded edit.
use crate::{
    consensus::{self, Note},
    store,
    tmux::PaneState,
    App,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs::{self, OpenOptions},
    io::{Read, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
};
use tauri::State;

const MAX_TEXT: usize = 256 * 1024;

fn check(text: &str) -> Result<(), String> {
    if text.len() > MAX_TEXT {
        return Err("DOCUMENT_TOO_LARGE".into());
    }
    if text.contains('\0') {
        return Err("INVALID_MARKDOWN".into());
    }
    Ok(())
}

fn document(home: &Path, note: &Note) -> Result<Value, String> {
    let path = note.existing_file(home).map_err(|_| "DOCUMENT_UNAVAILABLE")?;
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)
        .map_err(|_| "DOCUMENT_UNAVAILABLE")?;
    let mut data = Vec::new();
    file.take((MAX_TEXT + 1) as u64)
        .read_to_end(&mut data)
        .map_err(|_| "DOCUMENT_UNAVAILABLE")?;
    if data.len() > MAX_TEXT {
        return Err("DOCUMENT_TOO_LARGE".into());
    }
    let text = String::from_utf8(data).map_err(|_| "INVALID_MARKDOWN")?;
    check(&text)?;
    Ok(json!({"revision":format!("md-{}",super::broker::digest(text.as_bytes())),"markdown":text}))
}

#[tauri::command(async)]
pub(crate) fn mcp_document(app: State<'_, App>, note: Note) -> Result<Value, String> {
    document(&app.core()?.home, &note)
}

fn write_new(path: &Path, content: &str) -> Result<(), String> {
    check(content)?;
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(path)
        .map_err(|_| "DOCUMENT_WRITE_FAILED")?;
    if file
        .write_all(content.as_bytes())
        .and_then(|_| file.sync_all())
        .is_err()
    {
        let _ = fs::remove_file(path);
        return Err("DOCUMENT_WRITE_FAILED".into());
    }
    Ok(())
}

fn replace(home: &Path, note: &Note, revision: &str, content: &str) -> Result<(), String> {
    let path = note.existing_file(home).map_err(|_| "DOCUMENT_UNAVAILABLE")?;
    let tmp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    write_new(&tmp, content)?;
    let outcome = (|| {
        if document(home, note)?["revision"] != revision {
            return Err("DOCUMENT_CHANGED".into());
        }
        fs::rename(&tmp, path).map_err(|_| "DOCUMENT_WRITE_FAILED".into())
    })();
    if outcome.is_err() {
        let _ = fs::remove_file(tmp);
    }
    outcome
}

#[tauri::command(async)]
pub(crate) fn mcp_replace(
    app: State<'_, App>,
    note: Note,
    revision: String,
    content: String,
) -> Result<consensus::Preview, String> {
    let core = app.core()?;
    let _guard = core.monitor.lock().map_err(|_| "DESKTOP_BUSY")?;
    if !matches!(
        core.tmux.state(&note.target()),
        Ok(PaneState::Missing | PaneState::Dead)
    ) {
        return Err("EDITOR_OPEN".into());
    }
    replace(&core.home, &note, &revision, &content)?;
    Ok(consensus::preview(&core.home, &note, false))
}

#[derive(Deserialize)]
pub(crate) struct NewDocument {
    note: Note,
    content: String,
}

fn commit(home: &Path, state: &Value, documents: &[NewDocument]) -> Result<(), String> {
    let mut created = Vec::<PathBuf>::new();
    let result = (|| {
        for NewDocument { note, content } in documents {
            let present = state["notes"]
                .as_array()
                .is_some_and(|all| all.iter().any(|n| n["id"] == note.id && n["ws"] == note.ws));
            if !present {
                return Err("DOCUMENT_UNAVAILABLE".into());
            }
            let path = note.file(home).map_err(|_| "DOCUMENT_UNAVAILABLE")?;
            fs::DirBuilder::new()
                .recursive(true)
                .mode(0o700)
                .create(path.parent().ok_or("DOCUMENT_UNAVAILABLE")?)
                .map_err(|_| "DOCUMENT_WRITE_FAILED")?;
            write_new(&path, content)?;
            created.push(path);
        }
        store::save(home, state).map_err(|_| "SAVE_FAILED".into())
    })();
    if result.is_err() {
        // Only remove files created by this attempt. Existing files, including
        // collisions and the original state.json, must stay untouched.
        for path in created {
            let _ = fs::remove_file(path);
        }
    }
    result
}

#[tauri::command(async)]
pub(crate) fn mcp_commit(
    app: State<'_, App>,
    state: Value,
    documents: Vec<NewDocument>,
) -> Result<Vec<consensus::Preview>, String> {
    let core = app.core()?;
    let _guard = core.monitor.lock().map_err(|_| "DESKTOP_BUSY")?;
    commit(&core.home, &state, &documents)?;
    Ok(documents
        .iter()
        .map(|d| consensus::preview(&core.home, &d.note, false))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejected_layout_rolls_back_new_files_and_stale_replacement_preserves_user_text() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(dir.join("state.json")).unwrap();
        let note = Note {
            ws: "/project".into(),
            id: format!("md-{}", uuid::Uuid::new_v4()),
        };
        let layout = json!({"notes":[{"id":note.id,"ws":note.ws}]});
        let files = [NewDocument {
            note,
            content: "# Release\n\n中文".into(),
        }];
        let note = &files[0].note;
        assert!(commit(&dir, &layout, &files).is_err());
        assert!(!note.file(&dir).unwrap().exists());
        fs::remove_dir(dir.join("state.json")).unwrap();
        commit(&dir, &layout, &files).unwrap();
        let old = document(&dir, note).unwrap();
        let rev = old["revision"].as_str().unwrap();
        replace(&dir, note, rev, "user edit").unwrap();
        assert_eq!(replace(&dir, note, rev, "stale").unwrap_err(), "DOCUMENT_CHANGED");
        assert!(commit(&dir, &layout, &files).is_err());
        assert_eq!(document(&dir, note).unwrap()["markdown"], "user edit");
        fs::remove_dir_all(dir).unwrap();
    }
}
