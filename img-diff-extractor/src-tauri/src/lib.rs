mod image_processor;

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Serialize)]
pub struct InitResult {
    pub best_base: String,
}

#[tauri::command]
async fn auto_select_base(image_paths: Vec<String>) -> Result<InitResult, String> {
    let best_base = image_processor::calculate_best_base_image(image_paths)?;
    Ok(InitResult { best_base })
}

#[tauri::command]
async fn extract_diffs(
    base_image_path: String,
    target_image_paths: Vec<String>,
    tolerance: u8,
) -> Result<Vec<image_processor::DiffResult>, String> {
    image_processor::extract_differentials(base_image_path, target_image_paths, tolerance)
}

#[derive(Serialize, Deserialize)]
pub struct ProjectData {
    pub images: Vec<String>,
    pub base_image: String,
    pub tolerance: u8,
}

#[tauri::command]
async fn save_project(path: String, data: ProjectData) -> Result<(), String> {
    let json = serde_json::to_string_pretty(&data)
        .map_err(|e| format!("Failed to serialize project: {}", e))?;
    fs::write(path, json)
        .map_err(|e| format!("Failed to save project file: {}", e))?;
    Ok(())
}

#[tauri::command]
async fn load_project(path: String) -> Result<ProjectData, String> {
    let json = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read project file: {}", e))?;
    let data: ProjectData = serde_json::from_str(&json)
        .map_err(|e| format!("Failed to parse project file: {}", e))?;
    Ok(data)
}

#[tauri::command]
async fn export_images(
    output_dir: String,
    base_image_path: String,
    diffs: Vec<image_processor::DiffResult>,
) -> Result<(), String> {
    use base64::Engine;

    // Create directory if it doesn't exist
    let dir_path = Path::new(&output_dir);
    if !dir_path.exists() {
        fs::create_dir_all(dir_path).map_err(|e| format!("Failed to create output directory: {}", e))?;
    }

    // Copy base image
    let base_file_name = Path::new(&base_image_path)
        .file_name()
        .unwrap_or_default()
        .to_str()
        .unwrap_or("base.png");
    let dest_base = dir_path.join(base_file_name);
    fs::copy(&base_image_path, &dest_base)
        .map_err(|e| format!("Failed to copy base image: {}", e))?;

    // Create metadata JSON
    let mut metadata = Vec::new();

    // Decode and save diffs
    for diff in diffs {
        let original_name = Path::new(&diff.file_path)
            .file_name()
            .unwrap_or_default()
            .to_str()
            .unwrap_or("diff.png");

        let dest_diff = dir_path.join(format!("diff_{}", original_name));

        let base64_data = diff.diff_image_base64.replace("data:image/png;base64,", "");
        let decoded = base64::engine::general_purpose::STANDARD.decode(&base64_data)
            .map_err(|e| format!("Failed to decode diff image base64: {}", e))?;

        fs::write(&dest_diff, decoded)
            .map_err(|e| format!("Failed to write diff image: {}", e))?;

        metadata.push(serde_json::json!({
            "original_file": diff.file_path,
            "diff_file": dest_diff.file_name().unwrap_or_default().to_str().unwrap_or(""),
            "x": diff.x,
            "y": diff.y,
            "width": diff.width,
            "height": diff.height
        }));
    }

    // Save metadata
    let metadata_path = dir_path.join("metadata.json");
    let metadata_json = serde_json::to_string_pretty(&metadata)
        .map_err(|e| format!("Failed to serialize metadata: {}", e))?;
    fs::write(metadata_path, metadata_json)
        .map_err(|e| format!("Failed to save metadata file: {}", e))?;

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            auto_select_base,
            extract_diffs,
            save_project,
            load_project,
            export_images
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
