import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";

export interface ModalOptions {
  title?: string | HTMLElement;
  body: string | HTMLElement | (string | HTMLElement)[];
  actions?: HTMLElement[];
  onClose?: () => void;
  disableBackdropClick?: boolean;
}

export function createModal(options: ModalOptions): { close: () => void } {
  let isClosed = false;

  const overlay = el("div", {
    class: "modal-overlay",
    onclick: (e: Event) => {
      if (options.disableBackdropClick) return;
      if (e.target === overlay) {
        close();
      }
    },
  });

  const content = el("div", { class: "modal-content" });

  if (options.title) {
    content.appendChild(
      typeof options.title === "string" ? el("h2", {}, [options.title]) : options.title
    );
  }

  const bodyContent = Array.isArray(options.body) ? options.body : [options.body];
  bodyContent.forEach(item => {
    content.appendChild(
      typeof item === "string" ? el("p", {}, [item]) : item
    );
  });

  if (options.actions && options.actions.length > 0) {
    const actionsDiv = el("div", { class: "modal-actions" }, options.actions);
    content.appendChild(actionsDiv);
  }

  overlay.appendChild(content);
  document.body.appendChild(overlay);

  function close() {
    if (isClosed) return;
    isClosed = true;
    overlay.remove();
    if (options.onClose) {
      options.onClose();
    }
  }

  return { close };
}

export async function alert(message: string, title?: string): Promise<void> {
  return new Promise((resolve) => {
    const { close } = createModal({
      title,
      body: message,
      actions: [
        el("button", {
          class: "btn-primary",
          onclick: () => {
            close();
            resolve();
          }
        }, [t("Core.gotIt") || "Got it"])
      ],
      onClose: () => resolve()
    });
  });
}

export interface ConfirmOptions {
  /** The confirm button's text (default "Confirm"), e.g. "Delete". */
  confirmLabel?: string;
  /** A destructive action: the confirm button is red. */
  danger?: boolean;
}

export async function confirm(message: string, title?: string, options: ConfirmOptions = {}): Promise<boolean> {
  return new Promise((resolve) => {
    let result = false;
    const { close } = createModal({
      title,
      body: message,
      actions: [
        el("button", {
          class: "btn-ghost",
          onclick: () => {
            close();
          }
        }, [t("Core.cancel") || "Cancel"]),
        el("button", {
          class: options.danger ? "btn-primary btn-danger" : "btn-primary",
          onclick: () => {
            result = true;
            close();
          }
        }, [options.confirmLabel || t("Core.confirm") || "Confirm"])
      ],
      onClose: () => resolve(result)
    });
  });
}

export async function prompt(message: string, defaultValue: string = "", title?: string): Promise<string | null> {
  return new Promise((resolve) => {
    let result: string | null = null;
    
    const input = el("input", {
      type: "text",
      class: "technical-input",
      value: defaultValue,
      style: "width: 100%;",
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === "Enter") {
          result = (input as HTMLInputElement).value;
          close();
        } else if (e.key === "Escape") {
          close();
        }
      }
    });

    const { close } = createModal({
      title,
      body: [
        el("p", {}, [message]),
        input
      ],
      actions: [
        el("button", {
          class: "btn-ghost",
          onclick: () => {
            close();
          }
        }, [t("Core.cancel") || "Cancel"]),
        el("button", {
          class: "btn-primary",
          onclick: () => {
            result = (input as HTMLInputElement).value;
            close();
          }
        }, [t("Core.confirm") || "Confirm"])
      ],
      onClose: () => resolve(result)
    });

    // Auto-focus input after modal is in DOM
    setTimeout(() => input.focus(), 0);
  });
}
