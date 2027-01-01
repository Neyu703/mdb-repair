/** Offers content as a file download without a server: Blob, object URL, click on a temporary link. */
export function download(name: string, content: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Revoking right away can cancel the download in some browsers
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function downloadText(name: string, content: string, type: string): void {
  download(name, content, `${type};charset=utf-8`);
}
