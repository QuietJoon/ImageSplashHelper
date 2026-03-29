import { useState, useEffect } from "react";
import { invoke, isTauri, convertFileSrc } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Image, X, Download, Save, FolderOpen, Loader2 } from "lucide-react";
import "./index.css";

interface DiffResult {
  file_path: string;
  x: number;
  y: number;
  width: number;
  height: number;
  diff_image_base64: string;
}

interface ProjectData {
  images: string[];
  base_image: string;
  tolerance: number;
}

function App() {
  const [images, setImages] = useState<string[]>([]);
  const [baseImage, setBaseImage] = useState<string | null>(null);
  const [tolerance, setTolerance] = useState<number>(5);
  const [diffs, setDiffs] = useState<DiffResult[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;

    const setupDragDrop = async () => {
      const appWindow = getCurrentWindow();

      const unlistenDrop = await appWindow.listen("tauri://drag-drop", (event: any) => {
        setIsDragOver(false);
        const paths = Array.isArray(event.payload) ? event.payload : event.payload?.paths;

        if (!paths || paths.length === 0) return;

        // Filter for images
        const imagePaths = paths.filter((p: string) => {
          const ext = p.split('.').pop()?.toLowerCase() || '';
          return ['png', 'jpg', 'jpeg', 'webp'].includes(ext);
        });

        if (imagePaths.length > 0) {
          addImages(imagePaths);
        }
      });

      const unlistenOver = await appWindow.listen("tauri://drag-over", () => setIsDragOver(true));
      const unlistenLeave = await appWindow.listen("tauri://drag-leave", () => setIsDragOver(false));

      return () => {
        unlistenDrop();
        unlistenOver();
        unlistenLeave();
      };
    };

    let cleanupFn: (() => void) | undefined;
    setupDragDrop().then(cleanup => cleanupFn = cleanup);

    return () => {
      if (cleanupFn) cleanupFn();
    };
  }, [images]); // Re-bind when images change so we can append

  // Handle auto-selecting base image when new images are added
  const addImages = async (newPaths: string[]) => {
    const updatedImages = Array.from(new Set([...images, ...newPaths]));
    setImages(updatedImages);

    if (updatedImages.length > 0 && !baseImage) {
      setIsProcessing(true);
      try {
        const result: { best_base: string } = await invoke("auto_select_base", { imagePaths: updatedImages });
        setBaseImage(result.best_base);
      } catch (err) {
        console.error("Failed to auto-select base:", err);
        // Fallback to first
        setBaseImage(updatedImages[0]);
      } finally {
        setIsProcessing(false);
      }
    }
  };

  const handleSelectFiles = async () => {
    try {
      const selected = await open({
        multiple: true,
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
      });
      if (selected && Array.isArray(selected)) {
        addImages(selected);
      } else if (selected && typeof selected === 'string') {
        addImages([selected]);
      }
    } catch (err) {
      console.error("Failed to open dialog:", err);
    }
  };

  const extractDiffs = async () => {
    if (!baseImage || images.length <= 1) return;
    setIsProcessing(true);
    try {
      const results: DiffResult[] = await invoke("extract_diffs", {
        baseImagePath: baseImage,
        targetImagePaths: images,
        tolerance: tolerance
      });
      setDiffs(results);
    } catch (err) {
      console.error("Failed to extract diffs:", err);
      alert("Error extracting diffs: " + err);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleExport = async () => {
    if (!baseImage || diffs.length === 0) return;
    try {
      const selectedDir = await open({ directory: true });
      if (!selectedDir) return;

      setIsProcessing(true);
      await invoke("export_images", {
        outputDir: selectedDir,
        baseImagePath: baseImage,
        diffs: diffs
      });
      alert("Export complete!");
    } catch (err) {
      console.error("Failed to export:", err);
      alert("Error exporting: " + err);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSaveProject = async () => {
    if (images.length === 0) return;
    try {
      const savePath = await save({
        filters: [{ name: 'Project', extensions: ['json'] }]
      });
      if (!savePath) return;

      const projectData: ProjectData = {
        images,
        base_image: baseImage || images[0],
        tolerance
      };

      await invoke("save_project", {
        path: savePath,
        data: projectData
      });
      alert("Project saved!");
    } catch (err) {
      console.error("Failed to save project:", err);
      alert("Error saving project: " + err);
    }
  };

  const handleLoadProject = async () => {
    try {
      const loadPath = await open({
        filters: [{ name: 'Project', extensions: ['json'] }]
      });
      if (!loadPath || Array.isArray(loadPath)) return;

      setIsProcessing(true);
      const data: ProjectData = await invoke("load_project", { path: loadPath });
      setImages(data.images);
      setBaseImage(data.base_image);
      setTolerance(data.tolerance);
      setDiffs([]); // Clear old diffs
    } catch (err) {
      console.error("Failed to load project:", err);
      alert("Error loading project: " + err);
    } finally {
      setIsProcessing(false);
    }
  };

  const removeImage = (pathToRemove: string) => {
    const updated = images.filter(p => p !== pathToRemove);
    setImages(updated);
    if (baseImage === pathToRemove) {
      setBaseImage(updated.length > 0 ? updated[0] : null);
    }
    setDiffs(diffs.filter(d => d.file_path !== pathToRemove));
  };

  return (
    <div className="min-h-screen bg-gray-100 flex flex-col font-sans">
      {/* Header / Toolbar */}
      <header className="bg-white border-b px-6 py-4 flex justify-between items-center shadow-sm">
        <h1 className="text-xl font-bold flex items-center gap-2">
          <Image className="w-6 h-6 text-blue-600" />
          VN Diff Extractor
        </h1>
        <div className="flex items-center gap-3">
          <button onClick={handleLoadProject} className="btn-secondary flex items-center gap-2 px-3 py-1.5 rounded-md border hover:bg-gray-50">
            <FolderOpen className="w-4 h-4" /> Load
          </button>
          <button onClick={handleSaveProject} disabled={images.length === 0} className="btn-secondary flex items-center gap-2 px-3 py-1.5 rounded-md border hover:bg-gray-50 disabled:opacity-50">
            <Save className="w-4 h-4" /> Save
          </button>
          <button onClick={handleExport} disabled={diffs.length === 0} className="bg-green-600 hover:bg-green-700 text-white flex items-center gap-2 px-4 py-1.5 rounded-md disabled:opacity-50">
            <Download className="w-4 h-4" /> Export
          </button>
        </div>
      </header>

      <main className="flex-1 flex overflow-hidden">
        {/* Left Sidebar - Settings & Input */}
        <aside className="w-80 bg-white border-r flex flex-col p-4 overflow-y-auto">

          <div className="mb-6">
            <h2 className="font-semibold mb-2">Tolerance Setting</h2>
            <div className="flex items-center gap-4">
              <input
                type="range"
                min="0" max="255"
                value={tolerance}
                onChange={(e) => setTolerance(parseInt(e.target.value))}
                className="flex-1"
              />
              <span className="text-sm w-8 text-center bg-gray-100 py-1 rounded">{tolerance}</span>
            </div>
            <p className="text-xs text-gray-500 mt-1">Higher values ignore minor compression artifacts.</p>
          </div>

          <div className="mb-4 flex justify-between items-center">
            <h2 className="font-semibold">Images ({images.length})</h2>
            <button onClick={handleSelectFiles} className="text-sm text-blue-600 hover:underline">
              + Add Files
            </button>
          </div>

          <div className={`
            border-2 border-dashed rounded-lg p-6 mb-4 text-center transition-colors
            ${isDragOver ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-gray-400 bg-gray-50'}
          `}>
            <p className="text-sm text-gray-500">Drag & drop image files here</p>
          </div>

          <div className="flex-1 overflow-y-auto pr-2 space-y-2">
            {images.map((img) => (
              <div
                key={img}
                className={`flex items-center gap-2 p-2 rounded border text-sm
                  ${baseImage === img ? 'border-blue-500 bg-blue-50' : 'border-gray-200 bg-white'}
                `}
              >
                <div
                  className="w-10 h-10 bg-gray-200 rounded shrink-0 overflow-hidden cursor-pointer"
                  onClick={() => setBaseImage(img)}
                  title="Click to set as base image"
                >
                  <img src={convertFileSrc(img)} className="w-full h-full object-cover" />
                </div>
                <div className="flex-1 truncate cursor-pointer" onClick={() => setBaseImage(img)}>
                  {img.split(/[/\\]/).pop()}
                  {baseImage === img && <span className="ml-2 text-xs text-blue-600 font-semibold">(Base)</span>}
                </div>
                <button onClick={() => removeImage(img)} className="text-gray-400 hover:text-red-500 shrink-0 p-1">
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <button
            onClick={extractDiffs}
            disabled={images.length < 2 || !baseImage || isProcessing}
            className="w-full bg-blue-600 hover:bg-blue-700 text-white py-2 rounded-md font-medium mt-4 disabled:opacity-50 flex justify-center items-center gap-2"
          >
            {isProcessing ? <><Loader2 className="w-4 h-4 animate-spin"/> Processing...</> : 'Extract Differentials'}
          </button>
        </aside>

        {/* Right Area - Preview */}
        <section className="flex-1 p-6 flex flex-col overflow-hidden bg-gray-50">
          <h2 className="text-lg font-semibold mb-4">Preview</h2>

          <div className="flex-1 bg-white border rounded-xl shadow-sm overflow-hidden flex flex-col">
            {!baseImage ? (
              <div className="flex-1 flex items-center justify-center text-gray-400">
                Add images to get started
              </div>
            ) : (
              <div className="flex-1 flex relative overflow-auto checkered-bg p-8 items-start justify-center">
                {/* Chessboard background for transparency visibility */}
                <style>{`
                  .checkered-bg {
                    background-image:
                      linear-gradient(45deg, #ccc 25%, transparent 25%),
                      linear-gradient(-45deg, #ccc 25%, transparent 25%),
                      linear-gradient(45deg, transparent 75%, #ccc 75%),
                      linear-gradient(-45deg, transparent 75%, #ccc 75%);
                    background-size: 20px 20px;
                    background-position: 0 0, 0 10px, 10px -10px, -10px 0px;
                  }
                `}</style>

                <div className="relative inline-block border border-gray-400 shadow-xl bg-white/50">
                  {/* Base Image */}
                  <img
                    src={convertFileSrc(baseImage)}
                    alt="Base"
                    className="max-w-full block"
                    style={{ opacity: 0.3 }}
                  />

                  {/* Overlay Diff Images */}
                  {diffs.map((diff, idx) => (
                    <div
                      key={idx}
                      className="absolute border border-blue-500 border-dashed"
                      style={{
                        left: diff.x,
                        top: diff.y,
                        width: diff.width,
                        height: diff.height,
                      }}
                      title={diff.file_path.split(/[/\\]/).pop()}
                    >
                      <img src={diff.diff_image_base64} className="w-full h-full block" />
                      <div className="absolute -top-5 left-0 bg-blue-500 text-white text-[10px] px-1 whitespace-nowrap z-10">
                        {diff.width}x{diff.height}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {diffs.length > 0 && (
              <div className="h-48 border-t bg-white p-4 overflow-x-auto flex gap-4 shrink-0">
                {diffs.map((diff, idx) => (
                  <div key={idx} className="flex flex-col items-center gap-2 shrink-0">
                    <div className="w-32 h-32 border rounded checkered-bg flex items-center justify-center p-2 relative overflow-hidden group">
                      <img src={diff.diff_image_base64} className="max-w-full max-h-full object-contain" />
                    </div>
                    <span className="text-xs truncate w-32 text-center" title={diff.file_path}>
                      {diff.file_path.split(/[/\\]/).pop()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

export default App;
