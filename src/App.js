import { ref } from "vue"
import { computed } from "vue";

export const url = ref("")
export const info = ref(null)
export const currentPage = ref(1)
export const pageSize = 100
export const loadingButton = ref(null)

// ============================
// LANGUAGE
// ============================
const lang = navigator.language.toLowerCase().startsWith("es") ? "es" : "en";

const translations = {
  en: {
    title: "YouTube Downloader",
    placeholder: "Paste here the YouTube URL",
    paste: "Paste from Clipboard",
    analyze: "Analyze",
    clear: "Clear",
    downloadVideo: "Download Video",
    downloadAudio: "Download Audio",
    playlist: "Playlist",
    downloadPlaylistVideo: "⬇️ Download Playlist Video",
    downloadPlaylistAudio: "⬇️ Download Playlist Audio",
    previous: "◀ Previous",
    next: "Next ▶",
  },

  es: {
    title: "Descargador de YouTube",
    placeholder: "Pega aquí la URL de YouTube",
    paste: "Pegar del Portapapeles",
    analyze: "Analizar",
    clear: "Limpiar",
    downloadVideo: "Descargar vídeo",
    downloadAudio: "Descargar audio",
    playlist: "Lista de reproducción",
    downloadPlaylistVideo: "⬇️ Descargar lista (vídeo)",
    downloadPlaylistAudio: "⬇️ Descargar lista (audio)",
    previous: "◀ Anterior",
    next: "Siguiente ▶",
  }
};

export const t = computed(() => translations[lang]);

// ============================
// CLIPBOARD
// ============================
export async function pasteFromClipboard() {
  try {
    const text = await navigator.clipboard.readText()
    url.value = text
  } catch {
    alert("No se pudo acceder al portapapeles")
  }
}

// ============================
// CLEAR
// ============================
export function clear() {
  url.value = ""
  info.value = null
  currentPage.value = 1
}

// ============================
// ANALYZE
// ============================
export async function analyze() {
  if (!url.value.trim()) {
    alert("Please enter a valid URL.");
    return;
  }

  loadingButton.value = "analyze";

  try {
    const res = await fetch(
      `/api/info?url=${encodeURIComponent(url.value)}`
    );

    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || "Error analyzing URL.");
    }

    info.value = data;
    currentPage.value = 1;

  } catch (err) {
    console.error("Analyze error:", err);
    info.value = null;
    alert(err.message);

  } finally {
    loadingButton.value = null;
  }
}

// ============================
// PAGINATION
// ============================
export function paginatedVideos() {
  if (!info.value?.videos) return []
  const start = (currentPage.value - 1) * pageSize
  return info.value.videos.slice(start, start + pageSize)
}

export function totalPages() {
  if (!info.value?.videos) return 0
  return Math.ceil(info.value.videos.length / pageSize)
}

// ============================
// SINGLE DOWNLOAD
// ============================
async function downloadSingle(extension, video) {
  const key = `${extension}-${video.url}`;
  loadingButton.value = key;

  video.status = "starting";
  video.progress = 0;
  video.speed = null;
  video.eta = null;

  try {
    const startRes = await fetch(
      `/api/download/start?url=${encodeURIComponent(video.url)}` +
      `&extension=${encodeURIComponent(extension)}` +
      `&title=${encodeURIComponent(video.title || "download")}`
    );

    const startData = await startRes.json();

    if (!startRes.ok) {
      throw new Error(startData.error || "Could not start download.");
    }

    const { jobId } = startData;

    if (!jobId) {
      throw new Error("The server did not return a download job ID.");
    }

    const startedAt = Date.now();
    const timeoutMs = 6 * 60 * 60 * 1000;

    while (true) {
      if (Date.now() - startedAt > timeoutMs) {
        throw new Error("Download timed out.");
      }

      const statusRes = await fetch(
        `/api/download/status?jobId=${encodeURIComponent(jobId)}`
      );

      const data = await statusRes.json();

      if (!statusRes.ok) {
        throw new Error(data.error || "Could not retrieve download status.");
      }

      video.status = data.status;
      video.progress = data.progress || 0;
      video.speed = data.speed || null;
      video.eta = data.eta || null;

      if (data.status === "completed") {
        const fileRes = await fetch(
          `/api/download/file?jobId=${encodeURIComponent(jobId)}`
        );

        if (!fileRes.ok) {
          throw new Error("The download finished, but the file could not be retrieved.");
        }

        const blob = await fileRes.blob();
        const objectUrl = URL.createObjectURL(blob);

        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = data.file || "download";
        document.body.appendChild(link);
        link.click();
        link.remove();

        setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);

        video.status = "completed";
        break;
      }

      if (data.status === "error") {
        throw new Error(data.error || "Download failed.");
      }

      await new Promise(resolve => setTimeout(resolve, 1000));
    }

  } catch (err) {
    console.error("Single download error:", err);
    video.status = "error";
    alert(`Download failed:\n\n${err.message}`);

  } finally {
    loadingButton.value = null;
  }
}

// ============================
// PLAYLIST DOWNLOAD 🔥
// ============================
async function downloadPlaylist(extension, videos) {
  const res = await fetch(
    "/api/playlist/start?videos=" +
      encodeURIComponent(JSON.stringify(videos)) +
      "&extension=" +
      extension
  );
  const { jobId } = await res.json();

  const downloadedSet = new Set();
  let finished = false;
  let finalData = null;

  while (!finished) {
    const statusRes = await fetch(`/api/playlist/status?jobId=${jobId}`);
    const data = await statusRes.json();
    finalData = data;

    data.videos.forEach((serverVideo, i) => {
      const localVideo = info.value.videos.find(v => v.url === serverVideo.url);
      if (localVideo) {
        localVideo.status = serverVideo.status;
        localVideo.progress = serverVideo.progress || 0;
        localVideo.file = serverVideo.file;
      }
    });

    data.videos.forEach(video => {
      if (video.status === "done" && !downloadedSet.has(video.file)) {
        downloadedSet.add(video.file);

        const link = document.createElement("a");
        link.href = `/api/file?file=${video.file}`;
        link.download = video.file;
        link.click();
      }
    });

    finished = data.videos.every(v => v.status === "done" || v.status === "error");

    await new Promise(r => setTimeout(r, 500));
  }

  const failedVideos = finalData.videos.filter(
    video => video.status === "error"
  );

  if (failedVideos.length > 0) {
    const failedList = failedVideos
      .map((video, index) => `${index + 1}. ${video.title}`)
      .join("\n");

    alert(
      `⚠️ Algunos videos no se pudieron descargar:\n\n` +
      `${failedList}\n\n` +
      `Por favor, intenta descargarlos individualmente.`
    );
  } else {
    alert("✅ Playlist descargada.");
  }
}

// ============================
// MAIN DOWNLOAD
// ============================
export async function download(extension, target) {
  if (!target) return

  if (target.type === "playlist") {
    await downloadPlaylist(extension, target.videos)
    return
  }

  await downloadSingle(extension, target)
}