/** The edit toolbar's buttons: an icon alone, or words (with an icon). */
import { renderButton } from "@/components/button";
import { icon, type IconName } from "@/lib/icons";

export function iconButton(opts: { iconStyle?: string; icon: IconName; title: string; label?: string; disabled?: boolean; active?: boolean; danger?: boolean; className?: string; onclick: () => void }) {
  return renderButton({
    variant: "ghost",
    iconOnly: true,
    className: `${opts.className ?? ""} ${opts.danger ? "danger" : ""}`.trim(),
    icon: icon(opts.icon, { ...(opts.iconStyle ? { style: opts.iconStyle } : {}) }),
    title: opts.title,
    label: opts.label,
    active: opts.active,
    disabled: opts.disabled,
    onclick: () => {
      if (!opts.disabled) opts.onclick();
    },
  });
}

export function textButton(opts: { icon?: IconName; text: string; title?: string; primary?: boolean; active?: boolean; disabled?: boolean; className?: string; onclick: () => void }) {
  return renderButton({
    variant: opts.primary ? "primary" : "ghost",
    className: opts.className,
    icon: opts.icon,
    text: opts.text,
    ...(opts.title ? { title: opts.title } : {}),
    active: opts.active,
    disabled: opts.disabled,
    onclick: () => {
      if (!opts.disabled) opts.onclick();
    },
  });
}
