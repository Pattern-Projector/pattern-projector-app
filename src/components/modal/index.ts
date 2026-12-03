import { el } from "@/lib/dom";
import { renderButton } from "@/components/button";
import { t } from "@/lib/i18n";
import "@/components/modal/index.css";

interface ModalOptions {
  title?: string | HTMLElement;
  body: string | HTMLElement | (string | HTMLElement)[];
  actions?: HTMLElement[];
  onClose?: () => void;
  disableBackdropClick?: boolean;
  /** Added to the dialog, for styling one kind of dialog. */
  className?: string;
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

  const content = el("div", { class: options.className ? `modal-content ${options.className}` : "modal-content" });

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
        renderButton({
          variant: "primary",
          text: t("Common.gotIt"),
          onclick: () => {
            close();
            resolve();
          },
        }),
      ],
      onClose: () => resolve()
    });
  });
}

interface ConfirmOptions {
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
        renderButton({
          variant: "ghost",
          text: t("Common.cancel"),
          onclick: () => {
            close();
          },
        }),
        renderButton({
          variant: options.danger ? "danger" : "primary",
          text: options.confirmLabel || t("Common.confirm"),
          onclick: () => {
            result = true;
            close();
          },
        }),
      ],
      onClose: () => resolve(result)
    });
  });
}

