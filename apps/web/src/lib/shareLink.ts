/** Opens the phone's share sheet, or copies the link where there is none. */
export async function shareLink(title: string, url: string): Promise<"shared" | "copied" | "closed"> {
  if (!navigator.share) {
    await navigator.clipboard.writeText(url);
    return "copied";
  }
  try {
    await navigator.share({ title, url });
    return "shared";
  } catch (error) {
    if ((error as Error).name === "AbortError") return "closed";
    throw error;
  }
}
