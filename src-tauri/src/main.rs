#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::Cursor;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{WebviewUrl, WebviewWindowBuilder};

const REPO: &str = "https://github.com/alejandrodeveloper7/MapForge";

/// Decode an image file to raw RGBA. Response layout: [width u32 LE][height u32 LE][rgba...]
#[tauri::command]
fn load_image(path: String) -> Result<Response, String> {
    let img = image::open(&path).map_err(|e| format!("{}: {}", path, e))?.to_rgba8();
    let (w, h) = img.dimensions();
    let mut out = Vec::with_capacity(8 + img.as_raw().len());
    out.extend_from_slice(&w.to_le_bytes());
    out.extend_from_slice(&h.to_le_bytes());
    out.extend_from_slice(img.as_raw());
    Ok(Response::new(out))
}

/// Encode raw pixels as PNG. Body: [width u32 LE][height u32 LE][pixels...].
/// Headers: "x-path" (URI-encoded), optional "x-format": "rgba8" (default) or "gray16" (u16 LE per pixel).
#[tauri::command]
fn save_png(request: Request<'_>) -> Result<(), String> {
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok());
    let path = percent_decode(header("x-path").ok_or("missing path")?);
    let format = header("x-format").unwrap_or("rgba8");
    let InvokeBody::Raw(data) = request.body() else { return Err("expected raw body".into()) };
    if data.len() < 8 { return Err("bad body".into()); }
    let w = u32::from_le_bytes(data[0..4].try_into().unwrap());
    let h = u32::from_le_bytes(data[4..8].try_into().unwrap());
    let px = &data[8..];
    let mut buf = Cursor::new(Vec::new());
    match format {
        "rgba8" => {
            let img = image::RgbaImage::from_raw(w, h, px.to_vec()).ok_or("size mismatch")?;
            img.write_to(&mut buf, image::ImageFormat::Png).map_err(|e| e.to_string())?;
        }
        "gray16" => {
            let v: Vec<u16> = px.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
            let img = image::ImageBuffer::<image::Luma<u16>, _>::from_raw(w, h, v).ok_or("size mismatch")?;
            img.write_to(&mut buf, image::ImageFormat::Png).map_err(|e| e.to_string())?;
        }
        other => return Err(format!("unknown format {}", other)),
    }
    if let Some(dir) = std::path::Path::new(&path).parent() { let _ = std::fs::create_dir_all(dir); }
    std::fs::write(&path, buf.into_inner()).map_err(|e| format!("{}: {}", path, e))
}

/// Raw file bytes (binary models such as FBX).
#[tauri::command]
fn read_bytes(path: String) -> Result<Response, String> { std::fs::read(&path).map(|b| Response::new(b)).map_err(|e| format!("{}: {}", path, e)) }

#[tauri::command]
fn read_text(path: String) -> Result<String, String> { std::fs::read_to_string(&path).map_err(|e| format!("{}: {}", path, e)) }

#[tauri::command]
fn write_text(path: String, text: String) -> Result<(), String> { std::fs::write(&path, text).map_err(|e| e.to_string()) }

#[tauri::command]
fn file_exists(path: String) -> bool { std::path::Path::new(&path).exists() }

/// Open a page of the repository of this app in the browser. Nothing else can be opened.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let page = url.strip_prefix(REPO).ok_or("address not allowed")?;
    if !page.starts_with('/') || !page.bytes().all(|c| c.is_ascii_alphanumeric() || b"/-_.".contains(&c)) || page.contains("..") { return Err("address not allowed".into()); }
    open_in_browser(&url)
}

#[cfg(windows)]
fn open_in_browser(url: &str) -> Result<(), String> {
    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(hwnd: *mut std::ffi::c_void, verb: *const u16, file: *const u16, args: *const u16, dir: *const u16, show: i32) -> isize;
    }
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (verb, file) = (wide("open"), wide(url));
    // SAFETY: both strings end in 0 and live until the call returns; the other pointers may be null.
    let r = unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), 1) };
    if r > 32 { Ok(()) } else { Err(format!("ShellExecute: {r}")) }
}
#[cfg(not(windows))]
fn open_in_browser(_: &str) -> Result<(), String> { Err("only on Windows".into()) }

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 3 <= b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) { out.push(v); i += 3; continue; }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Portable mode: keep WebView data next to the exe when that folder is writable.
fn portable_data_dir() -> Option<std::path::PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?.join("MapForge_data");
    std::fs::create_dir_all(&dir).ok()?;
    let probe = dir.join(".write_test");
    std::fs::write(&probe, b"ok").ok()?;
    let _ = std::fs::remove_file(probe);
    Some(dir)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![load_image, save_png, read_bytes, read_text, write_text, file_exists, open_url])
        .setup(|app| {
            let mut b = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("MapForge")
                .inner_size(1440.0, 880.0)
                .min_inner_size(1100.0, 640.0)
                .drag_and_drop(true);
            if let Some(dir) = portable_data_dir() { b = b.data_directory(dir); }
            b.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running MapForge");
}
