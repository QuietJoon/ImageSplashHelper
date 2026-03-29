use image::{RgbaImage, Rgba};
use serde::{Deserialize, Serialize};
use base64::Engine;

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct DiffResult {
    pub file_path: String,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub diff_image_base64: String,
}

// Check if two pixels are different, allowing a tolerance
fn pixels_differ(p1: &Rgba<u8>, p2: &Rgba<u8>, tolerance: u8) -> bool {
    let diff_r = (p1[0] as i16 - p2[0] as i16).abs() as u8;
    let diff_g = (p1[1] as i16 - p2[1] as i16).abs() as u8;
    let diff_b = (p1[2] as i16 - p2[2] as i16).abs() as u8;
    let diff_a = (p1[3] as i16 - p2[3] as i16).abs() as u8;

    diff_r > tolerance || diff_g > tolerance || diff_b > tolerance || diff_a > tolerance
}

pub fn calculate_best_base_image(image_paths: Vec<String>) -> Result<String, String> {
    if image_paths.is_empty() {
        return Err("No images provided".to_string());
    }

    // For small sets of images, pick the one with the smallest sum of differences
    // compared to all other images.
    let mut min_diff = u64::MAX;
    let mut best_path = image_paths[0].clone();

    // Load all images first
    let mut loaded_images = Vec::new();
    for path in &image_paths {
        if let Ok(img) = image::open(path) {
            loaded_images.push((path.clone(), img.into_rgba8()));
        } else {
            return Err(format!("Failed to load image: {}", path));
        }
    }

    if loaded_images.len() <= 1 {
        return Ok(best_path);
    }

    // To speed up, we can subsample the pixels for comparison
    let step = 4;

    for i in 0..loaded_images.len() {
        let mut total_diff_score: u64 = 0;
        let (_, img_i) = &loaded_images[i];

        for j in 0..loaded_images.len() {
            if i == j { continue; }
            let (_, img_j) = &loaded_images[j];

            // Check dimensions
            if img_i.dimensions() != img_j.dimensions() {
                continue; // Skip dimension mismatch, or maybe we shouldn't allow this?
            }

            let (w, h) = img_i.dimensions();

            for y in (0..h).step_by(step) {
                for x in (0..w).step_by(step) {
                    let p1 = img_i.get_pixel(x, y);
                    let p2 = img_j.get_pixel(x, y);
                    if pixels_differ(p1, p2, 5) {
                        total_diff_score += 1;
                    }
                }
            }
        }

        if total_diff_score < min_diff {
            min_diff = total_diff_score;
            best_path = loaded_images[i].0.clone();
        }
    }

    Ok(best_path)
}

pub fn extract_differentials(
    base_image_path: String,
    target_image_paths: Vec<String>,
    tolerance: u8
) -> Result<Vec<DiffResult>, String> {
    let base_img = image::open(&base_image_path)
        .map_err(|e| format!("Failed to open base image: {}", e))?
        .into_rgba8();

    let (w, h) = base_img.dimensions();
    let mut results = Vec::new();

    for target_path in target_image_paths {
        if target_path == base_image_path {
            continue; // Skip self
        }

        let target_img = image::open(&target_path)
            .map_err(|e| format!("Failed to open target image {}: {}", target_path, e))?
            .into_rgba8();

        if target_img.dimensions() != (w, h) {
            return Err(format!("Image {} has different dimensions than base image", target_path));
        }

        // Find bounding box of differences
        let mut min_x = w;
        let mut min_y = h;
        let mut max_x = 0;
        let mut max_y = 0;
        let mut has_diff = false;

        for y in 0..h {
            for x in 0..w {
                let p1 = base_img.get_pixel(x, y);
                let p2 = target_img.get_pixel(x, y);

                if pixels_differ(p1, p2, tolerance) {
                    if !has_diff {
                        min_x = x;
                        max_x = x;
                        min_y = y;
                        max_y = y;
                        has_diff = true;
                    } else {
                        if x < min_x { min_x = x; }
                        if x > max_x { max_x = x; }
                        if y < min_y { min_y = y; }
                        if y > max_y { max_y = y; }
                    }
                }
            }
        }

        if has_diff {
            let diff_w = max_x - min_x + 1;
            let diff_h = max_y - min_y + 1;

            let mut diff_cropped = RgbaImage::new(diff_w, diff_h);

            for y in min_y..=max_y {
                for x in min_x..=max_x {
                    let p1 = base_img.get_pixel(x, y);
                    let p2 = target_img.get_pixel(x, y);

                    if pixels_differ(p1, p2, tolerance) {
                        diff_cropped.put_pixel(x - min_x, y - min_y, *p2);
                    } else {
                        // Transparent pixel for unchanged parts within bounding box
                        diff_cropped.put_pixel(x - min_x, y - min_y, Rgba([0, 0, 0, 0]));
                    }
                }
            }

            // Encode to base64
            let mut cursor = std::io::Cursor::new(Vec::new());
            diff_cropped.write_to(&mut cursor, image::ImageFormat::Png)
                .map_err(|e| format!("Failed to encode diff image: {}", e))?;

            let base64_str = base64::engine::general_purpose::STANDARD.encode(cursor.into_inner());

            results.push(DiffResult {
                file_path: target_path.clone(),
                x: min_x,
                y: min_y,
                width: diff_w,
                height: diff_h,
                diff_image_base64: format!("data:image/png;base64,{}", base64_str),
            });
        }
    }

    Ok(results)
}
