import { Bell, MonitorDown, Power, ShieldCheck } from "lucide-react";
import type React from "react";
import type { AppSettings } from "../../types";
import { Checkbox } from "../ui/checkbox";
import { Label } from "../ui/label";

interface TrayTabProps {
  settings: AppSettings;
  onChange: React.Dispatch<React.SetStateAction<AppSettings>>;
}

export const TrayTab: React.FC<TrayTabProps> = ({ settings, onChange }) => {
  const trayOn = settings.tray_enabled;

  const handleToggleTray = (checked: boolean) => {
    onChange((prev) => ({
      ...prev,
      tray_enabled: checked,
      launch_at_login: checked ? prev.launch_at_login : false,
    }));
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-[var(--ui-radius-card)] border border-border bg-muted/50 p-3.5">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-positive" strokeWidth={1.75} />
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          System Tray Mode is strictly <span className="font-semibold text-foreground">opt-in</span>{" "}
          and <span className="font-semibold text-foreground">nudge-only</span>. Even when enabled,
          Lightroom Catalog Manager never modifies catalogs, leases, or RAW files in the background.
        </p>
      </div>

      <div className="rounded-[var(--ui-radius-card)] border border-border bg-muted/30 p-3.5">
        <div className="flex items-start gap-3">
          <Checkbox
            id="tray-enabled"
            checked={trayOn}
            onCheckedChange={(checked) => handleToggleTray(Boolean(checked))}
            className="mt-0.5"
          />
          <div className="space-y-1">
            <Label
              htmlFor="tray-enabled"
              className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-foreground"
            >
              <MonitorDown className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
              Enable System Tray Mode
            </Label>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Keep a tray icon in the Windows notification area. Closing the window hides it to the
              tray instead of exiting; use <span className="font-medium text-foreground">Quit</span>{" "}
              in the tray menu to exit completely.
            </p>
          </div>
        </div>
      </div>

      <div
        className={`rounded-[var(--ui-radius-card)] border border-border bg-muted/30 p-3.5 transition-opacity ${
          trayOn ? "" : "opacity-55"
        }`}
      >
        <div className="flex items-start gap-3">
          <Checkbox
            id="tray-launch-at-login"
            checked={trayOn && settings.launch_at_login}
            disabled={!trayOn}
            onCheckedChange={(checked) =>
              onChange((prev) => ({ ...prev, launch_at_login: Boolean(checked) }))
            }
            className="mt-0.5"
          />
          <div className="space-y-1">
            <Label
              htmlFor="tray-launch-at-login"
              className={`flex items-center gap-1.5 text-xs font-medium text-foreground ${
                trayOn ? "cursor-pointer" : "cursor-not-allowed"
              }`}
            >
              <Power className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
              Start with Windows (minimized to tray)
            </Label>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Launch silently in the notification area when you sign in to Windows. Requires System
              Tray Mode.
            </p>
          </div>
        </div>
      </div>

      <div
        className={`space-y-3 rounded-[var(--ui-radius-card)] border border-border bg-muted/30 p-3.5 transition-opacity ${
          trayOn ? "" : "opacity-55"
        }`}
      >
        <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <Bell className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
          Background Notifications
        </div>

        <div className="flex items-start gap-3">
          <Checkbox
            id="tray-notify-lr-exit"
            checked={settings.notify_on_lightroom_exit}
            disabled={!trayOn}
            onCheckedChange={(checked) =>
              onChange((prev) => ({ ...prev, notify_on_lightroom_exit: Boolean(checked) }))
            }
            className="mt-0.5"
          />
          <div className="space-y-0.5">
            <Label
              htmlFor="tray-notify-lr-exit"
              className={`text-xs font-medium text-foreground ${
                trayOn ? "cursor-pointer" : "cursor-not-allowed"
              }`}
            >
              Notify when Lightroom Classic closes
            </Label>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Send a reminder to snapshot or check in after Lightroom exits with an updated or
              checked-out catalog.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3">
          <Checkbox
            id="tray-notify-nas-reconnect"
            checked={settings.notify_on_nas_reconnect}
            disabled={!trayOn}
            onCheckedChange={(checked) =>
              onChange((prev) => ({ ...prev, notify_on_nas_reconnect: Boolean(checked) }))
            }
            className="mt-0.5"
          />
          <div className="space-y-0.5">
            <Label
              htmlFor="tray-notify-nas-reconnect"
              className={`text-xs font-medium text-foreground ${
                trayOn ? "cursor-pointer" : "cursor-not-allowed"
              }`}
            >
              Notify when NAS reconnects with pending work
            </Label>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Send a reminder when your NAS comes back online and local backups or checked-out
              catalogs are waiting to sync.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
