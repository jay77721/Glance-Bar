import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ClipboardStatusTemplate } from "./ClipboardStatusTemplate";
import { mockClipboardState } from "../../../shared/test-util/fixtures";

describe("ClipboardStatusTemplate", () => {
  it("shows the brief copy notice with no content action", () => {
    render(<ClipboardStatusTemplate state={mockClipboardState()} />);
    expect(screen.getByText("Copied")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows source health indicator with app-owned quality", () => {
    const state = mockClipboardState();
    render(<ClipboardStatusTemplate state={state} />);

    expect(screen.getByRole("img", { name: "App" })).toBeInTheDocument();
  });

  it("renders the clipboard icon with the shared 20/2.2 sizing", () => {
    const { container } = render(<ClipboardStatusTemplate state={mockClipboardState()} />);
    const icon = container.querySelector(".product-status-icon svg");
    expect(icon).toBeInTheDocument();
    expect(icon?.getAttribute("width")).toBe("20");
    expect(icon?.getAttribute("height")).toBe("20");
    expect(icon?.getAttribute("stroke-width")).toBe("2.2");
  });
});
