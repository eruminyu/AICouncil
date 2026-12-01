/**
 * Cross-origin / plain-HTTP safe clipboard copy helper.
 *
 * Browsers restrict `navigator.clipboard.writeText` to Secure Contexts (HTTPS or localhost).
 * When accessing AICouncil over Tailscale plain HTTP (e.g. `http://100.x.x.x:3847` or
 * `http://host.tail....ts.net:3847`), `navigator.clipboard` is undefined or blocked, so we
 * fall back synchronously to a temporary `<textarea>` + `document.execCommand('copy')`.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  if (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}
