use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, RunEvent, Url};
use tauri_plugin_dialog::DialogExt;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

struct SidecarState {
    child: Arc<Mutex<Option<Child>>>,
}

impl SidecarState {
    fn terminate(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

#[tauri::command]
fn open_path_in_explorer(path: String) -> Result<(), String> {
    let target = PathBuf::from(path.trim());
    if !target.exists() {
        std::fs::create_dir_all(&target).map_err(|e| format!("无法创建目录: {e}"))?;
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("无法打开资源管理器: {e}"))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
        Command::new(opener)
            .arg(&target)
            .spawn()
            .map_err(|e| format!("无法打开目录: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn pick_directory(app: AppHandle, title: Option<String>) -> Result<Option<String>, String> {
    let mut builder = app.dialog().file();
    if let Some(t) = title {
        builder = builder.set_title(t);
    }
    let picked = builder.blocking_pick_folder();
    Ok(picked.map(|p| p.to_string()))
}

fn resolve_payload_root(app: &AppHandle) -> (PathBuf, bool) {
    // 1. Packaged installer payload under Tauri resource_dir/payload
    if let Ok(res_dir) = app.path().resource_dir() {
        let payload = res_dir.join("payload");
        if payload.join("backend").join("desktop_server.py").is_file() {
            return (payload, true);
        }
    }
    // 2. Repo root fallback for `tauri dev`
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    if let Some(repo_root) = manifest_dir.parent().and_then(|p| p.parent()).and_then(|p| p.parent()) {
        if repo_root.join("backend").join("desktop_server.py").is_file() {
            return (repo_root.to_path_buf(), false);
        }
    }
    (std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")), false)
}

fn resolve_python_executable(payload_root: &Path) -> PathBuf {
    let candidates = [
        payload_root.join("runtime").join("py-core").join("python.exe"),
        payload_root.join(".venv").join("Scripts").join("python.exe"),
        payload_root.join("backend").join(".venv").join("Scripts").join("python.exe"),
    ];
    for c in candidates {
        if c.is_file() {
            return c;
        }
    }
    PathBuf::from("python")
}

fn resolve_static_dir(payload_root: &Path) -> PathBuf {
    let packaged_ui = payload_root.join("frontend");
    if packaged_ui.join("index.html").is_file() {
        return packaged_ui;
    }
    payload_root.join("frontend").join("dist")
}

fn spawn_backend_and_navigate(app: AppHandle, child_holder: Arc<Mutex<Option<Child>>>) {
    std::thread::spawn(move || {
        let (payload_root, is_packaged) = resolve_payload_root(&app);
        let python_exe = resolve_python_executable(&payload_root);
        let server_script = payload_root.join("backend").join("desktop_server.py");
        let static_dir = resolve_static_dir(&payload_root);
        let self_pid = std::process::id().to_string();

        let mut cmd = Command::new(&python_exe);
        cmd.arg(&server_script)
            .arg("--host")
            .arg("127.0.0.1")
            .arg("--port")
            .arg("0")
            .arg("--static-dir")
            .arg(&static_dir)
            .arg("--resource-root")
            .arg(&payload_root)
            .arg("--parent-pid")
            .arg(&self_pid)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        if is_packaged {
            cmd.arg("--packaged");
        }

        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(err) => {
                show_splash_error(&app, &format!("启动 Python 后端失败（{}）：{}", python_exe.display(), err));
                return;
            }
        };

        let stdout = child.stdout.take();
        if let Ok(mut guard) = child_holder.lock() {
            *guard = Some(child);
        }

        let mut ready_url: Option<String> = None;
        let deadline = Instant::now() + Duration::from_secs(45);

        if let Some(out) = stdout {
            let reader = BufReader::new(out);
            for line in reader.lines().map_while(Result::ok) {
                if let Some(url) = line.strip_prefix("READY_URL=") {
                    ready_url = Some(url.trim().to_string());
                    break;
                }
                if Instant::now() > deadline {
                    break;
                }
            }
        }

        match ready_url {
            Some(url_str) => {
                if let (Some(win), Ok(parsed)) = (app.get_webview_window("main"), Url::parse(&url_str)) {
                    let _ = win.navigate(parsed);
                } else {
                    show_splash_error(&app, &format!("后端返回的本地地址无效：{url_str}"));
                }
            }
            None => {
                show_splash_error(
                    &app,
                    "本地推理引擎在 45 秒内未就绪，请检查日志目录 %LOCALAPPDATA%\\SongVoiceStudio\\logs\\backend.log。",
                );
            }
        }
    });
}

fn show_splash_error(app: &AppHandle, message: &str) {
    if let Some(win) = app.get_webview_window("main") {
        let escaped = serde_json::to_string(message).unwrap_or_else(|_| "\"启动失败\"".to_string());
        let _ = win.eval(&format!("window.__svsSplashError && window.__svsSplashError({escaped});"));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let sidecar_child: Arc<Mutex<Option<Child>>> = Arc::new(Mutex::new(None));
    let sidecar_state = SidecarState {
        child: Arc::clone(&sidecar_child),
    };

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
        }))
        .manage(sidecar_state)
        .invoke_handler(tauri::generate_handler![open_path_in_explorer, pick_directory])
        .setup(move |app| {
            spawn_backend_and_navigate(app.handle().clone(), Arc::clone(&sidecar_child));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Song Voice Studio desktop shell");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<SidecarState>() {
                state.terminate();
            }
        }
    });
}
