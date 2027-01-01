//! The desktop app: the built page from site/ in a window, plus the updater the page drives.

// No console window behind the app
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Url, Wry};
use tauri_plugin_opener::OpenerExt;

/// Whether a link leads out of the app and belongs into the browser.
fn external(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https") && url.host_str() != Some("tauri.localhost")
}

/// The window has no way back, so it must never leave the page.
fn external_links() -> TauriPlugin<Wry> {
    Builder::new("external-links")
        .on_navigation(|webview, url| {
            if !external(url) {
                return true;
            }
            if let Err(error) = webview.opener().open_url(url.as_str(), None::<&str>) {
                eprintln!("cannot open {url}: {error}");
            }
            false
        })
        .build()
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(external_links())
        .run(tauri::generate_context!())
        .expect("the app cannot start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_own_page_and_sends_links_out() {
        let parse = |text: &str| Url::parse(text).expect("url");
        assert!(!external(&parse("http://tauri.localhost/index.html")));
        assert!(!external(&parse("blob:http://tauri.localhost/1")));
        assert!(external(&parse("https://github.com/Neyu703/mdb-repair")));
    }
}
