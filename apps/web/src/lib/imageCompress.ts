export async function compressAndUploadImage(blob: Blob): Promise<string> {
  const bitmap = await createImageBitmap(blob);
  const maxDim = 1200;
  let width = bitmap.width;
  let height = bitmap.height;
  if (width > maxDim || height > maxDim) {
    const ratio = Math.min(maxDim / width, maxDim / height);
    width = Math.max(1, Math.round(width * ratio));
    height = Math.max(1, Math.round(height * ratio));
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable");
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  let encodedBlob: Blob | null = null;
  for (const quality of [0.82, 0.65, 0.5, 0.35]) {
    const candidate = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", quality),
    );
    if (candidate && candidate.size <= 400 * 1024) {
      encodedBlob = candidate;
      break;
    }
    encodedBlob = candidate;
  }

  if (!encodedBlob) {
    encodedBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.75),
    );
  }
  if (!encodedBlob || encodedBlob.size > 500 * 1024) {
    throw new Error("Compressed image still exceeds 500KB limit");
  }

  const form = new FormData();
  form.append("file", new File([encodedBlob], "question.webp", { type: encodedBlob.type }));

  const res = await fetch("/api/admin/media", {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(err.message || "Image upload failed");
  }
  const data = (await res.json()) as { url: string };
  return data.url;
}
