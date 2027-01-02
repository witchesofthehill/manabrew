import { playSound } from "@/lib/soundRuntime";

/** Browsers only show the permission prompt from a click, so call this from one. */
export function requestMatchNotifications(): void {
  if (typeof Notification === "undefined" || Notification.permission !== "default") return;
  void Notification.requestPermission().catch(() => undefined);
}

export function notifyMatch(title: string, body: string, expires: number): void {
  playSound("matchFound");
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  if (!document.hidden) return;
  try {
    const notification = new Notification(title, { body, tag: "commander-match" });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
    setTimeout(() => notification.close(), expires * 1000);
  } catch {
    return;
  }
}
