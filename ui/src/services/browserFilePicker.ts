// Some embedded hosts restore focus before they deliver the selected File.
// Only change/cancel indicates the user's choice. An older host may omit
// cancel, so retire its input on the next request or when the page goes away.
let dismissPending: (() => void) | undefined;

export function pickBrowserFile(accept: string): Promise<File | null> {
  dismissPending?.();
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.hidden = true;
    document.body.appendChild(input);

    const cleanup = () => {
      input.removeEventListener("change", onChange);
      input.removeEventListener("cancel", cancel);
      window.removeEventListener("pagehide", cancel);
      input.remove();
      dismissPending = undefined;
    };
    const onChange = () => {
      const file = input.files?.[0] ?? null;
      cleanup();
      resolve(file);
    };
    const cancel = () => {
      cleanup();
      resolve(null);
    };
    dismissPending = cancel;
    input.addEventListener("change", onChange);
    input.addEventListener("cancel", cancel);
    window.addEventListener("pagehide", cancel);
    try {
      input.click();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
