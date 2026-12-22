"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";

/**
 * One part of the console's frame (the bell, a strip over the page, the credit chip), kept to itself.
 *
 * The frame is drawn by a layout, and an error in a layout goes past the page's own `error.tsx` to
 * the root failure page: one list with a shape the web did not expect took the menu, the page and
 * the way back with it. Here it costs that one part. `fallback` stands in its place where its
 * silence would read as "nothing is waiting"; it is handed what draws the part again.
 *
 * Not for a part whose absence is dangerous: the band that says whose account an operator is in
 * must fail loudly.
 */
export class FrameGuard extends Component<
  { part: string; fallback?: (retry: () => void) => ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // For the operator: which part, and the error's own words. Never the data it was reading.
    console.error("[whyb] part of the frame stopped", {
      part: this.props.part,
      name: error.name,
      message: error.message,
      stack: info.componentStack?.split("\n").slice(0, 3).join("\n"),
    });
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return this.props.fallback?.(() => this.setState({ failed: false })) ?? null;
  }
}
