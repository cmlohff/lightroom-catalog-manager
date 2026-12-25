import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TopBar } from "../components/TopBar";
import { TooltipProvider } from "../components/ui/tooltip";
import type { EnvironmentStatus } from "../types";

const mockEnv: EnvironmentStatus = {
  lightroom_running: false,
  photoshop_running: false,
  nas_reachable: true,
  nas_resolved_path: "\\\\nas\\photos\\backups",
  local_free_space_bytes: 250 * 1024 * 1024 * 1024,
  nas_free_space_bytes: 2 * 1024 * 1024 * 1024 * 1024,
};

describe("TopBar", () => {
  it("displays the dynamic drive letter derived from scanRoot", () => {
    render(
      <TooltipProvider>
        <TopBar
          env={mockEnv}
          scanRoot="D:\\Lightroom\\Catalogs"
          scanning={false}
          onRefresh={vi.fn()}
          onOpenSettings={vi.fn()}
          darkMode={true}
          onToggleTheme={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(screen.getByText("Local D:")).toBeInTheDocument();
    expect(screen.queryByText("Local C:")).not.toBeInTheDocument();
  });

  it("displays generic Local: label for UNC or empty scanRoot", () => {
    render(
      <TooltipProvider>
        <TopBar
          env={mockEnv}
          scanRoot="\\\\server\\share\\catalogs"
          scanning={false}
          onRefresh={vi.fn()}
          onOpenSettings={vi.fn()}
          darkMode={false}
          onToggleTheme={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(screen.getByText("Local:")).toBeInTheDocument();
    expect(screen.queryByText("Local C:")).not.toBeInTheDocument();
  });
});
