import { Toaster as Sonner, type ToasterProps } from "sonner";

/**
 * Token-adapted Sonner Toaster wired to lohff-ui-kit semantic CSS variables.
 * Mount once near your app root (e.g. App.tsx) and call `toast()` anywhere.
 * Pass `theme="light" | "dark" | "system"` to keep dark mode in sync.
 */
export function Toaster({ theme = "system", ...props }: ToasterProps) {
  return (
    <Sonner
      theme={theme}
      className="toaster group"
      toastOptions={{
        style: {
          background: "var(--ui-surface)",
          color: "var(--ui-text)",
          border: "1px solid var(--ui-border)",
          borderRadius: "var(--ui-radius-card, 12px)",
          fontFamily: "var(--ui-font-sans)",
        },
        ...props.toastOptions,
      }}
      {...props}
    />
  );
}

export { toast } from "sonner";
